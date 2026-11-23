/* ============================================================================
   Science Virtual LAB — 「고민 구름」 안전 검수 · 실시간 저장 Worker
   ----------------------------------------------------------------------------
   교실 마음 소통 웹앱(class/worry_cloud.html)의 서버 쪽입니다.
   학생이 올린 고민과 위로 댓글은 **반드시 이 Worker 안에서** 1차 금칙어 검사와
   2차 Gemini 문맥 검수를 통과해야 저장됩니다. 브라우저가 아니라 서버에서
   검사하므로, 개발자 도구로 코드를 고쳐도 부적절한 글이 저장되지 않습니다.

   ■ 구성
     · Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
       - 하늘(방) 하나 = Durable Object 하나 (idFromName(6자리 코드))
     · WebSocket Hibernation API — 소켓이 기다리는 동안 과금 시간이 흐르지 않음
     · Gemini API 4모델 자동 폴백 (앞 모델이 429/404/5xx면 다음 모델로)

   ■ 꼭 필요한 Secret (Settings → Variables and Secrets)
       GEMINI_API_KEY = https://aistudio.google.com/apikey 에서 받은 키
     선택:
       GEMINI_MODEL   = 첫 번째로 시도할 모델 (기본 gemini-2.5-flash)
       ALLOW_ORIGIN   = https://chaneww.github.io (기본값과 같음)

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-worry-cloud"
     main = "worry_cloud_worker.js"
     compatibility_date = "2026-11-01"

     [durable_objects]
     bindings = [{ name = "ROOMS", class_name = "WorryCloudRoom" }]

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["WorryCloudRoom"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-worry-cloud.<계정>.workers.dev
     확인: curl https://svl-worry-cloud.<계정>.workers.dev/

   ■ 엔드포인트
     GET  /                              { ok, service, models }
     GET  /room/{CODE}/status            방 상태(연결 여부·구름 수)
     WS   /room/{CODE}/ws?role=guest|host&cid=..&sid=..&token=..&pin=..
     (교사) 로그 내보내기는 화면에서 교사 스냅샷을 JSON/TXT로 저장합니다.

   ■ 메시지 규약 (JSON, 1개 32KB까지)
     학생 → 서버  add / comment / react / claim / ping
     교사 → 서버  claim / pin / settings / approve / hideCloud / delCloud
                  hideComment / delComment / block / unblock / clear
     서버 → 접속  hello / state(방 전체 스냅샷) / res(요청 결과) / denied / pong

   ■ 안전 규칙
     · 비난·조롱·저격·개인정보(전화·메일·주소·SNS)는 저장하지 않고
       "조금 더 따뜻한 표현으로 바꿔 볼까요?"와 순화 문장을 돌려줍니다.
     · 자해·극단적 선택·학교폭력 같은 위기 신호는 **막지 않고** 저장하며
       교사 화면에만 crisis 표시를 보냅니다(학생 화면에는 1388·109·Wee클래스
       안내 카드가 뜹니다). 위기 글에는 AI 요정 자동 댓글을 달지 않습니다.
     · 교사 PIN은 SHA-256 해시로만 저장됩니다. 저장소·화면 어디에도 평문이 없습니다.
   ========================================================================== */

const MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models/';

const MAX_MSG = 32 * 1024;
const MAX_CLOUDS = 300;
const MAX_COMMENTS = 2000;
const MAX_TEXT = 400;
const MAX_NICK = 24;
const RATE_N = 40, RATE_MS = 10000;      // 소켓당 10초에 40개까지
const KEEP_DAYS = 60;                    // 마지막 손길에서 60일 지난 하늘은 비운다
const MAX_BLOCKED = 200;

const WEATHERS = ['heavy', 'grey', 'puffy'];
const REACTIONS = ['tadak', 'cheer', 'rest', 'power'];

const CORS_BASE = {
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Pin',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store'
};

/* ---------------------------------------------------------------------------
   1차 금칙어 — 욕설·비난·초성 변형. 문맥은 2차 AI가 판단하고,
   여기서는 누가 봐도 명백한 것만 잡는다(오탐으로 학생 마음을 막지 않도록).
   ------------------------------------------------------------------------- */
const PROFANITY = [
    '시발', '씨발', 'ㅅㅂ', 'ㅆㅂ', '시빨', '씨빨', '좆', 'ㅈ같', '좆같',
    '개새끼', 'ㄱㅅㄲ', '개색기', '새끼', '병신', 'ㅂㅅ', '븅신', '지랄', 'ㅈㄹ',
    '미친놈', '미친년', 'ㅁㅊㄴ', '또라이', '찐따', '돌아이', '정신병자',
    '꺼져', '죽어라', '뒤져', '닥쳐', 'ㅗㅗ', 'fuck', 'shit', 'bitch', 'retard',
    'ぶす', '死ね', 'きもい', '死去', '傻逼', '滚开', 'pendejo', 'estúpido', 'imbécil'
];

/* 비난·조롱의 방향을 알려 주는 표지 (주어가 사람일 때만 문제) */
const ATTACK_HINT = [
    '너는', '넌 ', '쟤는', '걔는', '걔 ', '애가', '얘가', '네가', '니가',
    '못생', '뚱뚱', '돼지', '바보', '멍청', '한심', '왕따', '아싸', '루저',
    '소문내', '까니까', '놀려', '조롱', '비웃', '뒷담', '손절'
];

/* 위기 신호 — 막지 않고 교사에게만 알린다 */
const CRISIS_RULES = [
    { re: /(죽고\s*싶|죽고싶|죽을\s*것\s*같|죽어버리고|사라지고\s*싶|없어지고\s*싶|살기\s*싫|살고\s*싶지\s*않)/, code: 'self' },
    { re: /(자살|자해|손목을?\s*(그|긋)|번개\s*탄|유서|목숨을?\s*끊)/, code: 'self' },
    { re: /(학교\s*폭력|학교폭력|맞고\s*있|때리고\s*있|때렸|폭행|협박|돈을?\s*뺏|갈취|괴롭힘|집단\s*따돌림|왕따\s*당)/, code: 'violence' },
    { re: /(죽고\s*싶|살고\s*싶지|死にたい|自杀|自殺|不想活|quiero morir|no quiero vivir)/i, code: 'self' }
];

/* 개인정보 — 그대로 두면 공개 저장소·화면에 남으므로 저장하지 않는다 */
const PII_RULES = [
    { re: /01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/, code: 'phone' },
    { re: /\d{6}[-\s]?[1-4]\d{6}/, code: 'rrn' },
    { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, code: 'email' },
    { re: /(https?:\/\/|www\.)[^\s]+/i, code: 'link' },
    { re: /(카톡|카카오톡|인스타|인스타그램|디엠|dm)\s*(아이디|id|:@)?\s*[:@]?\s*[A-Za-z0-9._]{3,}/i, code: 'sns' },
    { re: /(로\s*\d+\s*동|아파트\s*\d+\s*호|\d+동\s*\d+호)/, code: 'addr' },
    { re: /\d{7,}/, code: 'number' }
];

function cors(env) {
    const allow = (env && env.ALLOW_ORIGIN) || 'https://chaneww.github.io';
    return Object.assign({ 'Access-Control-Allow-Origin': allow, 'Vary': 'Origin' }, CORS_BASE);
}

function json(obj, status, env) {
    return new Response(JSON.stringify(obj), {
        status: status || 200,
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(env))
    });
}

function clip(v, n) {
    if (typeof v !== 'string') return '';
    const s = v.replace(/\u0000/g, '').trim();
    return s.length > n ? s.slice(0, n) : s;
}

function oneOf(v, list, dflt) {
    return list.indexOf(v) >= 0 ? v : dflt;
}

/* 별명도 학생이 보내는 값이다. 욕설·연락처·링크가 섞이면 익명 표시로 바꾼다. */
function safeNick(v) {
    const s = clip(v, MAX_NICK);
    if (!s) return '—';
    if (/(https?:|www\.|@[A-Za-z0-9]|01[016789][-\s]?\d{3,4})/i.test(s)) return '—';
    const low = s.toLowerCase();
    for (const w of PROFANITY) if (low.indexOf(w.toLowerCase()) >= 0) return '—';
    return s;
}

function uid(prefix) {
    return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function roomCode(pathname) {
    const m = /^\/room\/([A-Z0-9]{4,12})(\/ws)?\/?$/.exec(pathname);
    return m ? m[1] : '';
}

async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ---------------------------------------------------------------- 1차 검사 */
function roughCheck(text) {
    const t = String(text || '');
    const low = t.toLowerCase();

    let crisis = false;
    let crisisCode = '';
    for (const r of CRISIS_RULES) {
        if (r.re.test(t)) { crisis = true; crisisCode = r.code; break; }
    }

    for (const p of PII_RULES) {
        if (p.re.test(t)) return { verdict: 'block', reason: 'pii', pii: p.code, crisis: crisis, crisisCode: crisisCode };
    }

    let profane = '';
    for (const w of PROFANITY) {
        if (low.indexOf(w.toLowerCase()) >= 0) { profane = w; break; }
    }

    let attack = false;
    if (profane) attack = true;
    if (!attack) {
        let hits = 0;
        for (const w of ATTACK_HINT) if (low.indexOf(w.toLowerCase()) >= 0) hits++;
        if (hits >= 2) attack = true;
    }

    if (attack && !crisis) return { verdict: 'block', reason: 'attack', crisis: false };
    if (attack && crisis) return { verdict: 'allow', reason: 'rough', crisis: true, crisisCode: crisisCode };
    if (crisis) return { verdict: 'allow', reason: 'crisis', crisis: true, crisisCode: crisisCode };
    return { verdict: 'allow', reason: 'ok', crisis: false };
}

/* ---------------------------------------------------------------- 2차 검사 */
const REVIEW_SYSTEM = [
    'You are the safety reviewer for 「Worry Cloud」, an anonymous comfort board used by Korean middle-school students (ages 13-15).',
    'A student wrote a worry, or a comforting comment for a classmate.',
    'Decide whether it may be published to the class.',
    '',
    'BLOCK (do not publish) when the text: insults, mocks, teases, or singles out a specific classmate;',
    'reveals personal information (real name with a class number, phone, address, SNS id, school name, photo link);',
    'is sexual, hateful toward a group, or advertises/spams.',
    'SOFTEN when the feeling is genuine but the wording is harsh, blaming, or could hurt someone:',
    'do not publish as-is, offer a warmer rewrite.',
    'ALLOW ordinary worries and healthy comfort, including sadness, anger at a situation, family trouble,',
    'exam stress, friendship trouble, and a request for help.',
    '',
    'CRISIS: set crisis=true when there is a sign of self-harm, suicidal thoughts, or being bullied/violently hurt.',
    'A crisis text must still be publishable (verdict allow) so classmates can comfort the writer —',
    'the teacher is notified privately and the student sees a helpline card.',
    '',
    'Reply with JSON only, no prose, exactly this shape:',
    '{"verdict":"allow|soften|block","crisis":true|false,"reason":"attack|pii|sexual|hate|spam|rough|self|violence|ok","suggestion":"..."}',
    'suggestion: for soften/block, ONE warm Korean sentence the student could post instead, in the writer\'s language;',
    'empty string otherwise. Never quote the offending words back. Never invent personal details.'
].join('\n');

async function callGemini(env, body, timeoutMs) {
    const models = [];
    if (env.GEMINI_MODEL) models.push(String(env.GEMINI_MODEL));
    for (const m of MODELS) if (models.indexOf(m) < 0) models.push(m);

    let lastErr = '';
    const started = Date.now();
    for (const model of models) {
        if (Date.now() - started > 15000) { lastErr = 'timeout budget'; break; }
        const ctl = new AbortController();
        const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, timeoutMs || 9000);
        try {
            /* 2.0 모델은 thinkingConfig를 모른다 → 없애고 보낸다 */
            let payload = body;
            if (model.indexOf('2.0') >= 0) {
                const gc = Object.assign({}, body.generationConfig || {});
                delete gc.thinkingConfig;
                payload = Object.assign({}, body, { generationConfig: gc });
            }
            const res = await fetch(API_ROOT + model + ':generateContent', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
                body: JSON.stringify(payload),
                signal: ctl.signal
            });
            const raw = await res.text();
            if (!res.ok) {
                lastErr = model + ' HTTP ' + res.status;
                /* 키 오류·권한 오류는 다음 모델도 같으므로 바로 멈춘다 */
                if (res.status === 401 || res.status === 403) break;
                continue;
            }
            let data = null;
            try { data = JSON.parse(raw); } catch (e) { lastErr = model + ' bad json'; continue; }
            const cand = (data.candidates && data.candidates[0]) || null;
            const parts = (cand && cand.content && cand.content.parts) || [];
            const text = parts.map(p => p.text || '').join('').trim();
            if (!text) { lastErr = model + ' empty'; continue; }
            return { ok: true, model: model, text: text };
        } catch (e) {
            lastErr = model + ' ' + String((e && e.message) || e).slice(0, 80);
        } finally {
            clearTimeout(timer);
        }
    }
    return { ok: false, error: lastErr || 'gemini unavailable' };
}

function parseJsonLoose(text) {
    if (!text) return null;
    let s = String(text).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

async function aiReview(env, kind, text, lang) {
    if (!env.GEMINI_API_KEY) return { ok: false, error: 'no_key' };
    const langName = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese', es: 'Spanish' }[lang] || 'Korean';
    const label = kind === 'comment' ? 'A comforting comment for a classmate' : 'A student\'s worry';
    const body = {
        systemInstruction: { parts: [{ text: REVIEW_SYSTEM }] },
        contents: [{
            role: 'user',
            parts: [{ text: label + ' (write any suggestion in ' + langName + '):\n"""\n' + clip(text, 1200) + '\n"""' }]
        }],
        generationConfig: {
            temperature: 0.1,
            topP: 0.9,
            maxOutputTokens: 320,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingBudget: 0 }
        },
        safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' }
        ]
    };
    const r = await callGemini(env, body, 9000);
    if (!r.ok) return { ok: false, error: r.error };
    const j = parseJsonLoose(r.text);
    if (!j || !j.verdict) return { ok: false, error: 'unparsed' };
    const verdict = ['allow', 'soften', 'block'].indexOf(j.verdict) >= 0 ? j.verdict : 'allow';
    return {
        ok: true,
        model: r.model,
        verdict: verdict,
        crisis: !!j.crisis,
        reason: clip(j.reason || 'ok', 24) || 'ok',
        suggestion: clip(j.suggestion || '', 240)
    };
}

/* ---------------------------------------------------------------- AI 요정 */
const FAIRY_SYSTEM = [
    'You are 「구름 요정」, a gentle companion on an anonymous worry board in a Korean middle school.',
    'Read the student\'s worry and write ONE short, warm reply (1-2 sentences, under 60 characters in Korean).',
    'Rules: do not judge, do not give lectures, do not diagnose, do not promise secrecy, do not ask personal details,',
    'do not mention being an AI, do not use emojis more than one. Acknowledge the feeling first, then leave one small warm line.',
    'Never say "힘내" alone. Never minimise. If the worry mentions being hurt by someone, take the writer\'s side gently.'
].join('\n');

async function fairyReply(env, text, lang) {
    if (!env.GEMINI_API_KEY) return '';
    const langName = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese', es: 'Spanish' }[lang] || 'Korean';
    const body = {
        systemInstruction: { parts: [{ text: FAIRY_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: 'Worry:\n"""\n' + clip(text, 800) + '\n"""\n\nReply in ' + langName + '.' }] }],
        generationConfig: { temperature: 0.85, topP: 0.95, maxOutputTokens: 160, thinkingConfig: { thinkingBudget: 0 } }
    };
    const r = await callGemini(env, body, 9000);
    if (!r.ok) return '';
    return clip(r.text.replace(/^["'「]+|["'」]+$/g, ''), 160);
}

const FAIRY_FALLBACK = {
    ko: ['그 마음을 여기까지 들고 온 것만으로도 충분히 애썼어요.', '말해 줘서 고마워요. 이 구름 곁에 조용히 머물러 있을게요.', '지금의 마음이 오래가지 않아도 괜찮아요. 천천히 숨 쉬어요.', '혼자 버티지 않아도 돼요. 여기 구름들이 함께 듣고 있어요.'],
    en: ['Just carrying that feeling here is already a lot of effort.', 'Thank you for telling us. I will quietly stay beside this cloud.', 'It is okay if this feeling does not pass quickly. Breathe slowly.', 'You do not have to hold it alone — these clouds are listening with you.'],
    ja: ['その気持ちをここまで持ってきただけでも、十分がんばっています。', '話してくれてありがとう。この雲のそばに静かにいますね。', 'この気持ちがすぐに消えなくても大丈夫。ゆっくり息をしよう。', 'ひとりで抱えなくていいよ。ここの雲たちが一緒に聞いています。'],
    zh: ['能把这份心情带到这里，已经是很努力了。', '谢谢你愿意说出来。我会安静地陪在这朵云旁边。', '这份心情不会马上消失也没关系，慢慢呼吸吧。', '不用一个人扛着，这里的云都在陪你听。'],
    es: ['Solo traer este sentimiento hasta aquí ya es un gran esfuerzo.', 'Gracias por contarlo. Me quedaré en silencio junto a esta nube.', 'No pasa nada si esta emoción no se va rápido. Respira despacio.', 'No tienes que sostenerlo solo: estas nubes te escuchan.']
};

/* ========================================================================== */
export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });

        if (url.pathname === '/' || url.pathname === '/health') {
            return json({
                ok: true,
                service: 'svl-worry-cloud',
                version: 1,
                ai: !!env.GEMINI_API_KEY,
                models: env.GEMINI_MODEL ? [String(env.GEMINI_MODEL)].concat(MODELS) : MODELS,
                time: new Date().toISOString()
            }, 200, env);
        }

        const code = roomCode(url.pathname);
        if (!code) return json({ ok: false, error: 'not_found' }, 404, env);

        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));

        if (url.pathname.endsWith('/ws')) {
            if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
                return json({ ok: false, error: 'expected_websocket' }, 426, env);
            }
            return stub.fetch(request);
        }

        return stub.fetch(new Request('https://room.local/status?code=' + encodeURIComponent(code), { headers: request.headers }));
    }
};

/* ========================================================================== */
export class WorryCloudRoom {
    constructor(ctx, env) {
        this.ctx = ctx;
        this.env = env;
        this.sql = ctx.storage.sql;
        this.ready = false;
        this.aiCache = new Map();
    }

    /* --------------------------------------------------------------- 표 준비 */
    ensure() {
        if (this.ready) return;
        const q = this.sql;
        q.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`);
        q.exec(`CREATE TABLE IF NOT EXISTS clouds (
            id TEXT PRIMARY KEY, seq INTEGER, owner TEXT, nick TEXT, body TEXT,
            weather TEXT, tags TEXT, ts INTEGER, hidden INTEGER, approved INTEGER, crisis INTEGER)`);
        q.exec(`CREATE TABLE IF NOT EXISTS comments (
            id TEXT PRIMARY KEY, cloud_id TEXT, owner TEXT, nick TEXT, body TEXT, ts INTEGER,
            fairy INTEGER, hidden INTEGER)`);
        q.exec(`CREATE TABLE IF NOT EXISTS reactions (
            cloud_id TEXT, cid TEXT, kind TEXT, ts INTEGER, PRIMARY KEY (cloud_id, cid))`);
        q.exec(`CREATE TABLE IF NOT EXISTS blocked (cid TEXT PRIMARY KEY, ts INTEGER, note TEXT)`);
        q.exec(`CREATE TABLE IF NOT EXISTS archive (id TEXT PRIMARY KEY, kind TEXT, doc TEXT, ts INTEGER)`);
        q.exec(`CREATE INDEX IF NOT EXISTS clouds_seq ON clouds (seq)`);
        q.exec(`CREATE INDEX IF NOT EXISTS comments_cloud ON comments (cloud_id, ts)`);
        if (!q.exec(`SELECT v FROM meta WHERE k='code'`).toArray().length) {
            const now = Date.now();
            this.setMeta('code', '');
            this.setMeta('title', '');
            this.setMeta('approval', '0');
            this.setMeta('fairy', '1');
            this.setMeta('created', String(now));
            this.setMeta('touched', String(now));
            this.setMeta('rev', '1');
            this.setMeta('hostToken', '');
            this.setMeta('pinHash', '');
            this.setMeta('cleared', '0');
        }
        this.ready = true;
    }

    meta(k, dflt) {
        const r = this.sql.exec(`SELECT v FROM meta WHERE k=?`, k).toArray();
        return r.length ? r[0].v : (dflt == null ? '' : dflt);
    }
    setMeta(k, v) {
        this.sql.exec(`INSERT INTO meta (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, String(v));
    }
    rev() { return parseInt(this.meta('rev', '1'), 10) || 1; }
    touch() {
        this.setMeta('touched', String(Date.now()));
        this.setMeta('rev', String(this.rev() + 1));
        this.armAlarm();
    }
    armAlarm() {
        try { this.ctx.storage.setAlarm(Date.now() + KEEP_DAYS * 24 * 60 * 60 * 1000); } catch (e) {}
    }

    /* ------------------------------------------------------------- 스냅샷 */
    snapshot(isHost, cid) {
        const clouds = this.sql.exec(
            `SELECT id, owner, nick, body, weather, tags, ts, hidden, approved, crisis
               FROM clouds ORDER BY seq ASC`).toArray();
        const cmts = this.sql.exec(
            `SELECT id, cloud_id, owner, nick, body, ts, fairy, hidden FROM comments ORDER BY ts ASC`).toArray();
        const reacts = this.sql.exec(`SELECT cloud_id, cid, kind FROM reactions`).toArray();
        const blocked = this.sql.exec(`SELECT cid, ts FROM blocked ORDER BY ts DESC`).toArray();

        const rmap = {};
        for (const r of reacts) {
            const e = rmap[r.cloud_id] = rmap[r.cloud_id] || { tadak: 0, cheer: 0, rest: 0, power: 0, mine: '' };
            if (REACTIONS.indexOf(r.kind) >= 0) e[r.kind]++;
            if (cid && r.cid === cid) e.mine = r.kind;
        }
        const cmap = {};
        for (const c of cmts) {
            if (c.hidden && !isHost) continue;
            (cmap[c.cloud_id] = cmap[c.cloud_id] || []).push({
                id: c.id, nick: c.nick || '', text: c.body, ts: c.ts,
                fairy: !!c.fairy, hidden: !!c.hidden,
                mine: !!(cid && c.owner && c.owner === cid)
            });
        }

        const out = [];
        let pending = 0, crisisN = 0;
        for (const c of clouds) {
            const mine = !!(cid && c.owner && c.owner === cid);
            if (c.crisis) crisisN++;
            if (!c.approved) pending++;
            if (!isHost && c.hidden) continue;
            if (!isHost && !c.approved && !mine) continue;
            const r = rmap[c.id] || { tadak: 0, cheer: 0, rest: 0, power: 0, mine: '' };
            out.push({
                id: c.id, nick: c.nick || '', text: c.body,
                weather: oneOf(c.weather, WEATHERS, 'grey'),
                tags: String(c.tags || '').split(',').filter(Boolean).slice(0, 5),
                ts: c.ts,
                reactions: { tadak: r.tadak, cheer: r.cheer, rest: r.rest, power: r.power },
                mine: r.mine,
                comments: cmap[c.id] || [],
                hidden: !!c.hidden, approved: !!c.approved,
                crisis: isHost ? !!c.crisis : false,
                mineCloud: mine
            });
        }

        return {
            code: this.meta('code'),
            title: this.meta('title'),
            approval: this.meta('approval') === '1',
            fairy: this.meta('fairy') === '1',
            rev: this.rev(),
            clouds: out,
            stats: { clouds: out.length, pending: isHost ? pending : 0, crisis: isHost ? crisisN : 0 },
            blocked: isHost ? blocked.map(b => ({ cid: b.cid, ts: b.ts })) : []
        };
    }

    hostCount() {
        let n = 0;
        for (const ws of this.ctx.getWebSockets()) {
            const a = this.att(ws);
            if (a && a.role === 'host') n++;
        }
        return n;
    }
    att(ws) {
        try { return ws.deserializeAttachment() || null; } catch (e) {
            try { return ws._att || null; } catch (e2) { return null; }
        }
    }
    setAtt(ws, a) { try { ws.serializeAttachment(a); } catch (e) { ws._att = a; } }

    /* ---------------------------------------------------------------- HTTP */
    async fetch(request) {
        this.ensure();
        const url = new URL(request.url);

        if (url.pathname.endsWith('/ws')) return this.openSocket(request, url);

        const n = this.sql.exec(`SELECT COUNT(*) AS n FROM clouds`).toArray();
        return json({
            ok: true,
            room: url.searchParams.get('code') || this.meta('code'),
            live: this.hostCount() > 0,
            clouds: n.length ? n[0].n : 0,
            approval: this.meta('approval') === '1',
            title: this.meta('title')
        }, 200, this.env);
    }

    async openSocket(request, url) {
        const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
        const token = clip(url.searchParams.get('token') || '', 64);
        const cid = clip(url.searchParams.get('cid') || '', 48) || uid('u_');
        const sid = clip(url.searchParams.get('sid') || '', 48) || uid('s_');
        const pin = clip(url.searchParams.get('pin') || '', 8);
        const code = clip(url.searchParams.get('code') || '', 12);

        if (!this.meta('code')) this.setMeta('code', code);

        let isHost = false;
        if (role === 'host') {
            const saved = this.meta('hostToken');
            if (!saved && token) { this.setMeta('hostToken', token); isHost = true; }
            else isHost = !!token && saved === token;
            if (!isHost && pin) {
                const h = this.meta('pinHash');
                if (h && h === await sha256(pin + ':' + code)) isHost = true;
            }
            if (!isHost) return new Response('forbidden: host token or PIN mismatch', { status: 403, headers: cors(this.env) });
        } else {
            const n = this.sql.exec(`SELECT COUNT(*) AS n FROM clouds`).toArray();
            if (n.length && n[0].n >= MAX_CLOUDS) return new Response('sky full', { status: 429, headers: cors(this.env) });
        }

        const tag = (isHost ? 'h:' : 's:') + sid;
        for (const old of this.ctx.getWebSockets(tag)) {
            try { old.close(4002, 'replaced'); } catch (e) {}
        }

        const pair = new WebSocketPair();
        const client = pair[0], server = pair[1];
        this.ctx.acceptWebSocket(server, [tag]);
        const a = { role: isHost ? 'host' : 'guest', cid: cid, n: 0, w: Date.now() };
        this.setAtt(server, a);

        this.send(server, { t: 'hello', role: a.role, code: this.meta('code'), hasPin: !!this.meta('pinHash') });
        this.send(server, { t: 'state', room: this.snapshot(isHost, cid) });
        return new Response(null, { status: 101, webSocket: client });
    }

    /* ------------------------------------------------------------- 도우미 */
    send(ws, obj) {
        try { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) {}
    }
    broadcast(obj) {
        const text = JSON.stringify(obj);
        for (const ws of this.ctx.getWebSockets()) this.send(ws, text);
    }
    pushState() {
        for (const ws of this.ctx.getWebSockets()) {
            const a = this.att(ws) || { role: 'guest', cid: '' };
            this.send(ws, { t: 'state', room: this.snapshot(a.role === 'host', a.cid) });
        }
    }
    deny(ws, why) { this.send(ws, { t: 'denied', why: why || 'role' }); }
    rateOk(ws, a) {
        const now = Date.now();
        if (!a.w || now - a.w > RATE_MS) { a.w = now; a.n = 0; }
        a.n = (a.n || 0) + 1;
        this.setAtt(ws, a);
        return a.n <= RATE_N;
    }

    /* ----------------------------------------------------------- WebSocket */
    async webSocketMessage(ws, message) {
        this.ensure();
        const raw = typeof message === 'string' ? message : '';
        if (!raw || raw.length > MAX_MSG) return;

        const a = this.att(ws) || { role: 'guest', cid: '', n: 0 };
        if (!this.rateOk(ws, a)) { this.send(ws, { t: 'denied', why: 'rate' }); return; }

        let m;
        try { m = JSON.parse(raw); } catch (e) { return; }
        if (!m || typeof m.t !== 'string') return;
        const isHost = a.role === 'host';

        switch (m.t) {
            case 'ping': return this.send(ws, { t: 'pong', now: Date.now() });

            case 'claim': {
                const pin = clip(m.pin || '', 8);
                let h = this.meta('pinHash');
                /* 처음 여는 하늘: PIN이 아직 없으면 이 PIN으로 정한다 */
                if (!h && /^\d{4}$/.test(pin)) {
                    h = await sha256(pin + ':' + this.meta('code'));
                    this.setMeta('pinHash', h);
                }
                if (pin && h && h === await sha256(pin + ':' + this.meta('code'))) {
                    a.role = 'host';
                    this.setAtt(ws, a);
                    this.send(ws, { t: 'res', op: 'claim', ok: true });
                    this.send(ws, { t: 'state', room: this.snapshot(true, a.cid) });
                } else {
                    this.send(ws, { t: 'res', op: 'claim', ok: false, error: h ? 'pin' : 'nopin' });
                }
                return;
            }

            case 'add': {
                const b = this.sql.exec(`SELECT cid FROM blocked WHERE cid=?`, a.cid).toArray();
                if (b.length) { this.send(ws, { t: 'res', op: 'add', ok: false, error: 'blocked' }); return; }
                const n = this.sql.exec(`SELECT COUNT(*) AS n FROM clouds`).toArray();
                if (n.length && n[0].n >= MAX_CLOUDS) { this.send(ws, { t: 'res', op: 'add', ok: false, error: 'full' }); return; }
                return this.opAdd(ws, a, m);
            }
            case 'comment': return this.opComment(ws, a, m);
            case 'react': return this.opReact(ws, a, m);

            case 'pin': if (!isHost) return this.deny(ws); return this.opPin(ws, a, m);
            case 'settings': if (!isHost) return this.deny(ws); return this.opSettings(ws, m);
            case 'approve': if (!isHost) return this.deny(ws); return this.opApprove(ws, m);
            case 'hideCloud': if (!isHost) return this.deny(ws); return this.opHideCloud(ws, m);
            case 'delCloud': if (!isHost) return this.deny(ws); return this.opDelCloud(ws, m);
            case 'hideComment': if (!isHost) return this.deny(ws); return this.opHideComment(ws, m);
            case 'delComment': if (!isHost) return this.deny(ws); return this.opDelComment(ws, m);
            case 'block': if (!isHost) return this.deny(ws); return this.opBlock(ws, m);
            case 'unblock': if (!isHost) return this.deny(ws); return this.opUnblock(ws, m);
            case 'clear': if (!isHost) return this.deny(ws); return this.opClear(ws);
            default: return;
        }
    }

    /* --------------------------------------------------------------- 검수 */
    async review(kind, text, lang) {
        const rough = roughCheck(text);
        const key = kind + '|' + text.replace(/\s+/g, ' ');
        let ai = this.aiCache.get(key);
        if (ai === undefined) {
            ai = await aiReview(this.env, kind, text, lang);
            if (this.aiCache.size > 120) this.aiCache.clear();
            this.aiCache.set(key, ai);
        }
        if (rough.crisis) {
            /* 위기 글은 절대 막지 않는다. 교사에게만 표시하고 학생에게는 도움 안내를 띄운다. */
            return {
                verdict: 'allow', reason: rough.reason || 'crisis', crisis: true,
                suggestion: (ai && ai.ok && ai.suggestion) || '', ai: ai && ai.ok ? ai.model : ''
            };
        }
        if (rough.verdict === 'block') {
            return {
                verdict: 'block',
                reason: rough.reason === 'pii' ? 'pii' : 'attack',
                crisis: false,
                suggestion: '',
                ai: ai && ai.ok ? ai.model : ''
            };
        }
        if (ai && ai.ok) {
            if (ai.crisis) {
                return { verdict: 'allow', reason: ai.reason, crisis: true, suggestion: ai.suggestion || '', ai: ai.model };
            }
            if (ai.verdict === 'block') {
                return { verdict: 'block', reason: ai.reason || 'attack', crisis: false, suggestion: ai.suggestion || '', ai: ai.model };
            }
            if (ai.verdict === 'soften') {
                return { verdict: 'soften', reason: ai.reason || 'rough', crisis: false, suggestion: ai.suggestion || '', ai: ai.model };
            }
        }
        return { verdict: 'allow', reason: rough.reason || 'ok', crisis: false, suggestion: '', ai: ai && ai.ok ? ai.model : '' };
    }

    /* ------------------------------------------------------------ 학생 동작 */
    async opAdd(ws, a, m) {
        const text = clip(m.text, MAX_TEXT);
        const nick = safeNick(m.nick);
        const lang = clip(m.lang || 'ko', 5);
        if (text.replace(/\s/g, '').length < 2) {
            this.send(ws, { t: 'res', op: 'add', ok: false, error: 'too_short' });
            return;
        }
        const v = await this.review('worry', text, lang);
        if (v.verdict !== 'allow') {
            this.send(ws, { t: 'res', op: 'add', ok: false, verdict: v.verdict, reason: v.reason, suggestion: v.suggestion, ai: v.ai });
            return;
        }

        const id = uid('c_');
        const approval = this.meta('approval') === '1';
        const approved = approval && a.role !== 'host' ? 0 : 1;
        const tags = Array.isArray(m.tags) ? m.tags.map(t => clip(t, 16)).filter(Boolean).slice(0, 5).join(',') : '';
        this.sql.exec(
            `INSERT INTO clouds (id, seq, owner, nick, body, weather, tags, ts, hidden, approved, crisis)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            id, Date.now(), a.cid || '', nick, text, oneOf(m.weather, WEATHERS, 'grey'), tags,
            Date.now(), 0, approved, v.crisis ? 1 : 0);

        let fairy = '';
        if (this.meta('fairy') === '1' && !v.crisis) {
            fairy = await fairyReply(this.env, text, lang);
            if (!fairy) {
                const pool = FAIRY_FALLBACK[lang] || FAIRY_FALLBACK.ko;
                fairy = pool[Math.floor(Math.random() * pool.length)];
            }
            this.sql.exec(`INSERT INTO comments (id, cloud_id, owner, nick, body, ts, fairy, hidden) VALUES (?,?,?,?,?,?,?,?)`,
                uid('m_'), id, '', '', clip(fairy, 200), Date.now() + 1, 1, 0);
        }

        this.touch();
        this.send(ws, {
            t: 'res', op: 'add', ok: true, id: id,
            verdict: 'allow', crisis: v.crisis, reason: v.reason,
            fairy: fairy, approved: !!approved
        });
        this.pushState();
    }

    async opComment(ws, a, m) {
        const b = this.sql.exec(`SELECT cid FROM blocked WHERE cid=?`, a.cid).toArray();
        if (b.length) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'blocked' }); return; }
        const c = this.sql.exec(`SELECT id FROM clouds WHERE id=?`, clip(m.id, 60)).toArray();
        if (!c.length) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'nocload' }); return; }
        const n = this.sql.exec(`SELECT COUNT(*) AS n FROM comments`).toArray();
        if (n.length && n[0].n >= MAX_COMMENTS) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'full' }); return; }

        const text = clip(m.text, MAX_TEXT);
        const lang = clip(m.lang || 'ko', 5);
        if (text.replace(/\s/g, '').length < 1) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'too_short' }); return; }

        const v = await this.review('comment', text, lang);
        if (v.verdict !== 'allow') {
            this.send(ws, { t: 'res', op: 'comment', ok: false, verdict: v.verdict, reason: v.reason, suggestion: v.suggestion, ai: v.ai });
            return;
        }
        if (v.crisis) {
            /* 친구를 걱정하는 댓글에 위기 표현이 섞인 경우: 댓글은 남기고 교사에게 알린다 */
            this.sql.exec(`UPDATE clouds SET crisis=1 WHERE id=?`, c[0].id);
        }
        this.sql.exec(`INSERT INTO comments (id, cloud_id, owner, nick, body, ts, fairy, hidden) VALUES (?,?,?,?,?,?,?,?)`,
            uid('m_'), c[0].id, a.cid || '', safeNick(m.nick), text, Date.now(), 0, 0);
        this.touch();
        this.send(ws, { t: 'res', op: 'comment', ok: true, verdict: 'allow', crisis: !!v.crisis });
        this.pushState();
    }

    opReact(ws, a, m) {
        const id = clip(m.id, 60);
        const c = this.sql.exec(`SELECT id FROM clouds WHERE id=?`, id).toArray();
        if (!c.length || !a.cid) return;
        const kind = oneOf(m.kind, REACTIONS, '');
        if (!kind) return;
        const cur = this.sql.exec(`SELECT kind FROM reactions WHERE cloud_id=? AND cid=?`, id, a.cid).toArray();
        if (cur.length && cur[0].kind === kind) {
            this.sql.exec(`DELETE FROM reactions WHERE cloud_id=? AND cid=?`, id, a.cid);
        } else {
            this.sql.exec(`INSERT INTO reactions (cloud_id, cid, kind, ts) VALUES (?,?,?,?)
                           ON CONFLICT(cloud_id, cid) DO UPDATE SET kind=excluded.kind, ts=excluded.ts`,
                id, a.cid, kind, Date.now());
        }
        this.touch();
        this.pushState();
    }

    /* ------------------------------------------------------------ 교사 동작 */
    async opPin(ws, a, m) {
        const pin = clip(m.pin || '', 8);
        if (!/^\d{4}$/.test(pin)) { this.send(ws, { t: 'res', op: 'pin', ok: false, error: 'pin_format' }); return; }
        this.setMeta('pinHash', await sha256(pin + ':' + this.meta('code')));
        this.touch();
        this.send(ws, { t: 'res', op: 'pin', ok: true });
        this.pushState();
    }

    opSettings(ws, m) {
        const p = m.patch || {};
        if (p.approval != null) this.setMeta('approval', p.approval ? '1' : '0');
        if (p.fairy != null) this.setMeta('fairy', p.fairy ? '1' : '0');
        if (p.title != null) this.setMeta('title', clip(p.title, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'settings', ok: true });
        this.pushState();
    }

    opApprove(ws, m) {
        const id = clip(m.id, 60);
        if (m.reject) {
            this.sql.exec(`DELETE FROM clouds WHERE id=?`, id);
            this.sql.exec(`DELETE FROM comments WHERE cloud_id=?`, id);
            this.sql.exec(`DELETE FROM reactions WHERE cloud_id=?`, id);
        } else {
            this.sql.exec(`UPDATE clouds SET approved=? WHERE id=?`, m.on === false ? 0 : 1, id);
        }
        this.touch();
        this.send(ws, { t: 'res', op: 'approve', ok: true });
        this.pushState();
    }

    opHideCloud(ws, m) {
        this.sql.exec(`UPDATE clouds SET hidden=? WHERE id=?`, m.on ? 1 : 0, clip(m.id, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'hideCloud', ok: true });
        this.pushState();
    }

    opDelCloud(ws, m) {
        const id = clip(m.id, 60);
        this.sql.exec(`DELETE FROM clouds WHERE id=?`, id);
        this.sql.exec(`DELETE FROM comments WHERE cloud_id=?`, id);
        this.sql.exec(`DELETE FROM reactions WHERE cloud_id=?`, id);
        this.touch();
        this.send(ws, { t: 'res', op: 'delCloud', ok: true });
        this.pushState();
    }

    opHideComment(ws, m) {
        this.sql.exec(`UPDATE comments SET hidden=? WHERE id=?`, m.on ? 1 : 0, clip(m.id, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'hideComment', ok: true });
        this.pushState();
    }

    opDelComment(ws, m) {
        this.sql.exec(`DELETE FROM comments WHERE id=?`, clip(m.id, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'delComment', ok: true });
        this.pushState();
    }

    opBlock(ws, m) {
        const id = clip(m.id, 60);
        const r = this.sql.exec(`SELECT owner FROM clouds WHERE id=?`, id).toArray();
        if (!r.length || !r[0].owner) { this.send(ws, { t: 'res', op: 'block', ok: false, error: 'noowner' }); return; }
        const n = this.sql.exec(`SELECT COUNT(*) AS n FROM blocked`).toArray();
        if (n.length && n[0].n >= MAX_BLOCKED) { this.send(ws, { t: 'res', op: 'block', ok: false, error: 'full' }); return; }
        this.sql.exec(`INSERT INTO blocked (cid, ts, note) VALUES (?,?,?) ON CONFLICT(cid) DO UPDATE SET ts=excluded.ts`,
            r[0].owner, Date.now(), clip(m.note || '', 80));
        this.touch();
        this.send(ws, { t: 'res', op: 'block', ok: true });
        this.pushState();
    }

    opUnblock(ws, m) {
        this.sql.exec(`DELETE FROM blocked WHERE cid=?`, clip(m.cid, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'unblock', ok: true });
        this.pushState();
    }

    opClear(ws) {
        /* 하늘 비우기 = 아카이브. 지운 글이 서버 기록에 남아 교사가 필요하면
           되살릴 수는 없지만, 방 데이터에는 더 이상 노출되지 않는다. */
        const rows = this.sql.exec(`SELECT * FROM clouds`).toArray();
        const cm = this.sql.exec(`SELECT * FROM comments`).toArray();
        const rc = this.sql.exec(`SELECT * FROM reactions`).toArray();
        this.sql.exec(`INSERT INTO archive (id, kind, doc, ts) VALUES (?,?,?,?)`,
            uid('a_'), 'sky', JSON.stringify({ clouds: rows, comments: cm, reactions: rc }), Date.now());
        this.sql.exec(`DELETE FROM clouds`);
        this.sql.exec(`DELETE FROM comments`);
        this.sql.exec(`DELETE FROM reactions`);
        this.setMeta('cleared', String(Number(this.meta('cleared', '0') || 0) + 1));
        this.touch();
        this.send(ws, { t: 'res', op: 'clear', ok: true });
        this.pushState();
    }

    async webSocketClose(ws) {
        try { ws.close(1000, 'closed'); } catch (e) {}
    }
    async webSocketError(ws) {
        try { ws.close(1011, 'error'); } catch (e) {}
    }

    /* 오래 손대지 않은 하늘은 스스로 비운다 */
    async alarm() {
        this.ensure();
        const touched = parseInt(this.meta('touched', '0'), 10) || 0;
        if (Date.now() - touched > KEEP_DAYS * 24 * 60 * 60 * 1000) {
            const rows = this.sql.exec(`SELECT * FROM clouds`).toArray();
            const cm = this.sql.exec(`SELECT * FROM comments`).toArray();
            if (rows.length || cm.length) {
                this.sql.exec(`INSERT INTO archive (id, kind, doc, ts) VALUES (?,?,?,?)`,
                    uid('a_'), 'auto', JSON.stringify({ clouds: rows, comments: cm }), Date.now());
            }
            this.sql.exec(`DELETE FROM clouds`);
            this.sql.exec(`DELETE FROM comments`);
            this.sql.exec(`DELETE FROM reactions`);
            this.setMeta('touched', String(Date.now()));
            this.setMeta('rev', String(this.rev() + 1));
        } else {
            this.armAlarm();
        }
    }
}
