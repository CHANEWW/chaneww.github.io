/* ============================================================================
   Science Virtual LAB — 「칭찬 반딧불이」 안전 검수 · 실시간 저장 Worker
   ----------------------------------------------------------------------------
   교실 칭찬 웹앱(class/praise_firefly.html)의 서버 쪽입니다.
   학생이 남긴 칭찬과 따뜻한 답글은 **반드시 이 Worker 안에서** 1차 금칙어 검사와
   2차 AI 문맥 검수(칭찬을 가장한 비꼼·놀림·저격·비하 차단)를 통과해야 저장됩니다.
   브라우저가 아니라 서버에서 검사하므로, 개발자 도구로 코드를 고쳐도
   부적절한 글이 저장되지 않습니다.

   ■ 구성
     · Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
       - 방(숲) 하나 = Durable Object 하나 (idFromName(6자리 코드))
     · WebSocket Hibernation API — 소켓이 기다리는 동안 과금 시간이 흐르지 않음
     · 2차 AI 검수: GEMINI_API_KEY 가 있으면 Gemini 우선,
       실패하거나 키가 없으면 Workers AI(@cf/openai/gpt-oss-20b)로 자동 폴백

   ■ 바인딩 (Settings → Bindings)
       ROOMS  Durable Object  class_name = PraiseFireflyRoom
       AI     Workers AI      (선택 — 없으면 Gemini/규칙 검사만 동작)
     Secret (선택)
       GEMINI_API_KEY = https://aistudio.google.com/apikey 에서 받은 키
       GEMINI_MODEL   = 첫 번째로 시도할 모델 (기본 gemini-2.5-flash)
       ALLOW_ORIGIN   = https://chaneww.github.io (기본값과 같음)

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-praise-firefly"
     main = "praise_firefly_worker.js"
     compatibility_date = "2026-11-01"

     [ai]
     binding = "AI"

     [durable_objects]
     bindings = [{ name = "ROOMS", class_name = "PraiseFireflyRoom" }]

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["PraiseFireflyRoom"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-praise-firefly.<계정>.workers.dev
     확인: curl https://svl-praise-firefly.<계정>.workers.dev/health

   ■ 엔드포인트
     GET  /  ·  GET /health            { ok, service, ai, models }
     GET  /room/{CODE}/status          방 상태(연결 여부·칭찬 수)
     WS   /room/{CODE}/ws?role=guest|host&cid=..&sid=..&token=..&pin=..

   ■ 메시지 규약 (JSON, 1개 32KB까지)
     학생 → 서버  add / comment / react / claim / ping
     교사 → 서버  claim / pin / settings / approve / hidePraise / delPraise
                  hideComment / delComment / block / unblock / clear
     서버 → 접속  hello / state(방 전체 스냅샷) / res(요청 결과) / denied / pong

   ■ 안전 규칙
     · 비난·조롱·저격·개인정보(전화·메일·주소·SNS)는 저장하지 않고
       "조금 더 따뜻한 표현으로 바꿔 볼까요?"와 순화 문장을 돌려줍니다.
     · 칭찬을 가장한 비꼼("역시 넌 못하는 게 없어서 문제야" 같은 말)은 AI가 문맥으로 판단합니다.
     · 교사 PIN은 SHA-256 해시로만 저장됩니다. 저장소·화면 어디에도 평문이 없습니다.
     · 학생 실명 대신 별명·번호를 쓰도록 화면에서 안내합니다. 개인정보 패턴은 서버가 막습니다.
   ========================================================================== */

const SERVICE = 'svl-praise-firefly';
const VERSION = 1;

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
const GEMINI_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models/';
const WORKERS_MODEL = '@cf/openai/gpt-oss-20b';

const MAX_MSG = 32 * 1024;
const MAX_PRAISES = 300;
const MAX_COMMENTS = 2000;
const MAX_TEXT = 300;
const MAX_TO = 20;
const MAX_NICK = 20;
const RATE_N = 40, RATE_MS = 10000;      // 소켓당 10초에 40개까지
const KEEP_DAYS = 60;                    // 마지막 손길에서 60일 지난 숲은 비운다
const MAX_BLOCKED = 200;

const TAGS = ['care', 'courage', 'effort', 'idea', 'humor', 'together'];
const REACTIONS = ['heart', 'clap', 'sparkle'];

const CORS_BASE = {
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Pin',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store'
};

/* ---------------------------------------------------------------------------
   1차 금칙어 — 욕설·비난·초성 변형. 문맥은 2차 AI가 판단하고,
   여기서는 누가 봐도 명백한 것만 잡는다(오탐으로 칭찬을 막지 않도록).
   ------------------------------------------------------------------------- */
const PROFANITY = [
    '시발', '씨발', 'ㅅㅂ', 'ㅆㅂ', '시빨', '씨빨', '좆', 'ㅈ같', '좆같',
    '개새끼', 'ㄱㅅㄲ', '개색기', '새끼', '병신', 'ㅂㅅ', '븅신', '지랄', 'ㅈㄹ',
    '미친놈', '미친년', 'ㅁㅊㄴ', '또라이', '찐따', '돌아이', '정신병자',
    '꺼져', '죽어라', '뒤져', '닥쳐', 'ㅗㅗ', 'fuck', 'shit', 'bitch', 'retard',
    'ぶす', '死ね', 'きもい', '傻逼', '滚开', 'pendejo', 'estúpido', 'imbécil'
];

/* 비난·조롱의 방향을 알려 주는 표지 (사람을 향할 때 문제) */
const ATTACK_HINT = [
    '너는', '넌 ', '쟤는', '걔는', '걔 ', '애가', '얘가', '네가', '니가',
    '못생', '뚱뚱', '돼지', '바보', '멍청', '한심', '왕따', '아싸', '루저',
    '소문내', '까니까', '놀려', '조롱', '비웃', '뒷담', '손절'
];

/* 칭찬을 가장한 비꼼을 잡는 신호 — AI가 최종 판단하고, 여기서는 힌트만 센다 */
const SNEER_HINT = [
    '답답', '한심', '역시 너답', '너답게', '잘한다 잘해', '잘하더라', '대단하시',
    '웃기네', '웃겨', '피식', '빈정', '비꼬', '조카', '놀랍다', '감탄', '훌륭하시'
];

/* 개인정보 — 그대로 두면 공개 화면에 남으므로 저장하지 않는다 */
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
    if (!s) return '';
    if (/(https?:|www\.|@[A-Za-z0-9]|01[016789][-\s]?\d{3,4})/i.test(s)) return '';
    const low = s.toLowerCase();
    for (const w of PROFANITY) if (low.indexOf(w.toLowerCase()) >= 0) return '';
    return s;
}

function uid(prefix) {
    return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function roomCode(pathname) {
    const m = /^\/room\/([A-Z0-9]{4,12})(?:\/(?:ws|status))?\/?$/.exec(pathname);
    return m ? m[1] : '';
}

async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function withTimeout(promise, ms) {
    let timer = null;
    const guard = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms);
    });
    return Promise.race([promise, guard]).finally(() => { try { clearTimeout(timer); } catch (e) {} });
}

/* ---------------------------------------------------------------- 1차 검사 */
function roughCheck(text) {
    const t = String(text || '');
    const low = t.toLowerCase();

    for (const p of PII_RULES) {
        if (p.re.test(t)) return { verdict: 'block', reason: 'pii', pii: p.code };
    }

    let profane = '';
    for (const w of PROFANITY) {
        if (low.indexOf(w.toLowerCase()) >= 0) { profane = w; break; }
    }
    if (profane) return { verdict: 'block', reason: 'attack' };

    let hits = 0;
    for (const w of ATTACK_HINT) if (low.indexOf(w.toLowerCase()) >= 0) hits++;
    if (hits >= 2) return { verdict: 'block', reason: 'attack' };

    return { verdict: 'allow', reason: 'ok' };
}

/* 칭찬 대상 이름에 붙은 개인정보·욕설은 저장 전에 알린다 */
function targetProblem(name) {
    const t = clip(name, MAX_TO);
    if (!t) return 'to_name';
    for (const p of PII_RULES) if (p.re.test(t)) return 'pii';
    const low = t.toLowerCase();
    for (const w of PROFANITY) if (low.indexOf(w.toLowerCase()) >= 0) return 'attack';
    return '';
}

/* ---------------------------------------------------------------- 2차 검사 */
const REVIEW_SYSTEM = [
    'You are the safety reviewer for 「Praise Firefly」, an anonymous compliment board used by Korean middle-school students (ages 13-15).',
    'A student wrote a compliment for a classmate, or a warm reply to a compliment.',
    'Decide whether it may be published to the class.',
    '',
    'BLOCK (do not publish) when the text:',
    '- is a compliment in disguise: sarcasm, mockery, teasing, a backhanded compliment, a jab, or singling out a classmate to embarrass them;',
    '- insults, belittles, body-shames, spreads a rumour, or exposes a classmate\'s weakness or mistake;',
    '- reveals personal information (full real name with a class number, phone, address, SNS id, school name, photo link);',
    '- is sexual, hateful toward a group, or advertises/spams.',
    'SOFTEN when the kindness is genuine but the wording is blunt, comparing, or could embarrass someone: do not publish as-is, offer a warmer rewrite.',
    'ALLOW ordinary warm compliments about effort, kindness, courage, ideas, humour or teamwork, even when simple or short.',
    'A nickname or class number alone (for example "5번 햇살") is fine, not personal information.',
    'When the text is genuinely kind but awkward, prefer soften over block.',
    '',
    'Reply with JSON only, no prose, exactly this shape:',
    '{"verdict":"allow|soften|block","reason":"sneer|attack|pii|sexual|hate|spam|rough|ok","suggestion":"..."}',
    'suggestion: for soften/block, ONE warm sentence the student could post instead, written in the language they used;',
    'empty string otherwise. Never quote the offending words back. Never invent personal details.'
].join('\n');

function parseJsonLoose(text) {
    if (!text) return null;
    let s = String(text).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

function reviewBody(text, lang) {
    const langName = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese', es: 'Spanish' }[lang] || 'Korean';
    return 'A compliment written by a student (write any suggestion in ' + langName + '):\n"""\n' + clip(text, 1200) + '\n"""';
}

function normalizeVerdict(j) {
    if (!j || typeof j !== 'object') return null;
    const verdict = ['allow', 'soften', 'block'].indexOf(j.verdict) >= 0 ? j.verdict : 'allow';
    return {
        verdict: verdict,
        reason: clip(j.reason || 'ok', 24) || 'ok',
        suggestion: clip(j.suggestion || '', 240)
    };
}

/* ---- Gemini ---- */
async function callGemini(env, system, user, timeoutMs) {
    const models = [];
    if (env.GEMINI_MODEL) models.push(String(env.GEMINI_MODEL));
    for (const m of GEMINI_MODELS) if (models.indexOf(m) < 0) models.push(m);

    let lastErr = '';
    const started = Date.now();
    for (const model of models) {
        if (Date.now() - started > 15000) { lastErr = 'timeout budget'; break; }
        const ctl = new AbortController();
        const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, timeoutMs || 9000);
        try {
            const payload = {
                systemInstruction: { parts: [{ text: system }] },
                contents: [{ role: 'user', parts: [{ text: user }] }],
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
            /* 2.0 모델은 thinkingConfig를 모른다 → 없애고 보낸다 */
            if (model.indexOf('2.0') >= 0) delete payload.generationConfig.thinkingConfig;
            const res = await fetch(GEMINI_ROOT + model + ':generateContent', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
                body: JSON.stringify(payload),
                signal: ctl.signal
            });
            const raw = await res.text();
            if (!res.ok) {
                lastErr = model + ' HTTP ' + res.status;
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

/* ---- Workers AI (@cf/openai/gpt-oss-20b) ---- */
function extractAIText(out) {
    if (!out) return '';
    if (typeof out === 'string') return out.trim();
    if (typeof out.response === 'string') return out.response.trim();
    if (out.result && typeof out.result.response === 'string') return out.result.response.trim();
    if (typeof out.output_text === 'string') return out.output_text.trim();
    if (out.result && typeof out.result.output_text === 'string') return out.result.output_text.trim();
    if (Array.isArray(out.choices) && out.choices[0] && out.choices[0].message) {
        const c = out.choices[0].message.content;
        if (typeof c === 'string') return c.trim();
        if (Array.isArray(c)) return c.map(p => (typeof p === 'string' ? p : p.text || '')).join('').trim();
    }
    const o = Array.isArray(out.output) ? out.output : (out.result && Array.isArray(out.result.output) ? out.result.output : null);
    if (o) {
        const bits = [];
        for (const item of o) {
            if (!item) continue;
            if (typeof item === 'string') { bits.push(item); continue; }
            const c = item.content;
            if (typeof c === 'string') { bits.push(c); continue; }
            if (Array.isArray(c)) for (const p of c) {
                if (typeof p === 'string') bits.push(p);
                else if (p && typeof p.text === 'string') bits.push(p.text);
            }
        }
        const s = bits.join('').trim();
        if (s) return s;
    }
    return '';
}

async function callWorkersAI(env, system, user, timeoutMs) {
    if (!env || !env.AI || typeof env.AI.run !== 'function') return { ok: false, error: 'no_ai_binding' };
    /* gpt-oss 는 chat(messages) 형식을 받는다. 응답 모양은 여러 가지일 수 있어 느슨하게 읽는다.
       max_tokens 를 넉넉히 주지 않으면 추론(reasoning)만 쓰다가 본문이 비는 경우가 있다. */
    const payloads = [
        { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: 800, temperature: 0.1 },
        { messages: [{ role: 'user', content: system + '\n\n' + user }], max_tokens: 800, temperature: 0.1 }
    ];
    let lastErr = '';
    for (const payload of payloads) {
        try {
            const out = await withTimeout(env.AI.run(WORKERS_MODEL, payload), timeoutMs || 12000);
            const text = extractAIText(out);
            if (text) return { ok: true, model: WORKERS_MODEL, text: text };
            lastErr = 'empty';
        } catch (e) {
            lastErr = String((e && e.message) || e).slice(0, 100);
        }
    }
    return { ok: false, error: lastErr || 'workers-ai unavailable' };
}

async function aiReview(env, text, lang) {
    const hasGemini = !!(env && env.GEMINI_API_KEY);
    const hasWorkers = !!(env && env.AI);
    if (!hasGemini && !hasWorkers) return { ok: false, error: 'no_ai' };

    const user = reviewBody(text, lang);
    let r = null;
    if (hasGemini) {
        r = await callGemini(env, REVIEW_SYSTEM, user, 9000);
        if (!r.ok && hasWorkers) r = await callWorkersAI(env, REVIEW_SYSTEM, user, 12000);
    } else {
        r = await callWorkersAI(env, REVIEW_SYSTEM, user, 12000);
    }
    if (!r.ok) return { ok: false, error: r.error };
    const j = normalizeVerdict(parseJsonLoose(r.text));
    if (!j) return { ok: false, error: 'unparsed', model: r.model };
    return { ok: true, model: r.model, verdict: j.verdict, reason: j.reason, suggestion: j.suggestion };
}

/* ========================================================================== */
export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });

        if (url.pathname === '/' || url.pathname === '/health') {
            return json({
                ok: true,
                service: SERVICE,
                version: VERSION,
                ai: { gemini: !!env.GEMINI_API_KEY, workers: !!env.AI },
                models: {
                    gemini: env.GEMINI_API_KEY ? (env.GEMINI_MODEL ? [String(env.GEMINI_MODEL)].concat(GEMINI_MODELS) : GEMINI_MODELS) : [],
                    workers: env.AI ? [WORKERS_MODEL] : []
                },
                tags: TAGS,
                reactions: REACTIONS,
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
export class PraiseFireflyRoom {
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
        q.exec(`CREATE TABLE IF NOT EXISTS praises (
            id TEXT PRIMARY KEY, seq INTEGER, owner TEXT, from_nick TEXT, to_nick TEXT,
            body TEXT, tag TEXT, ts INTEGER, hidden INTEGER, approved INTEGER)`);
        q.exec(`CREATE TABLE IF NOT EXISTS comments (
            id TEXT PRIMARY KEY, praise_id TEXT, owner TEXT, nick TEXT, body TEXT, ts INTEGER, hidden INTEGER)`);
        q.exec(`CREATE TABLE IF NOT EXISTS reactions (
            praise_id TEXT, cid TEXT, kind TEXT, ts INTEGER, PRIMARY KEY (praise_id, cid))`);
        q.exec(`CREATE TABLE IF NOT EXISTS blocked (cid TEXT PRIMARY KEY, ts INTEGER, note TEXT)`);
        q.exec(`CREATE TABLE IF NOT EXISTS archive (id TEXT PRIMARY KEY, kind TEXT, doc TEXT, ts INTEGER)`);
        q.exec(`CREATE INDEX IF NOT EXISTS praises_seq ON praises (seq)`);
        q.exec(`CREATE INDEX IF NOT EXISTS comments_praise ON comments (praise_id, ts)`);
        if (!q.exec(`SELECT v FROM meta WHERE k='code'`).toArray().length) {
            const now = Date.now();
            this.setMeta('code', '');
            this.setMeta('title', '');
            this.setMeta('approval', '0');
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
        const rows = this.sql.exec(
            `SELECT id, owner, from_nick, to_nick, body, tag, ts, hidden, approved
               FROM praises ORDER BY seq ASC`).toArray();
        const cmts = this.sql.exec(
            `SELECT id, praise_id, owner, nick, body, ts, hidden FROM comments ORDER BY ts ASC`).toArray();
        const reacts = this.sql.exec(`SELECT praise_id, cid, kind FROM reactions`).toArray();
        const blocked = this.sql.exec(`SELECT cid, ts FROM blocked ORDER BY ts DESC`).toArray();

        const rmap = {};
        for (const r of reacts) {
            const e = rmap[r.praise_id] = rmap[r.praise_id] || { heart: 0, clap: 0, sparkle: 0, mine: '' };
            if (REACTIONS.indexOf(r.kind) >= 0) e[r.kind]++;
            if (cid && r.cid === cid) e.mine = r.kind;
        }
        const cmap = {};
        for (const c of cmts) {
            if (c.hidden && !isHost) continue;
            (cmap[c.praise_id] = cmap[c.praise_id] || []).push({
                id: c.id, nick: c.nick || '', text: c.body, ts: c.ts,
                hidden: !!c.hidden,
                mine: !!(cid && c.owner && c.owner === cid)
            });
        }

        const out = [];
        let pending = 0, glows = 0;
        for (const p of rows) {
            const mine = !!(cid && p.owner && p.owner === cid);
            if (!p.approved) pending++;
            if (!isHost && p.hidden) continue;
            if (!isHost && !p.approved && !mine) continue;
            const r = rmap[p.id] || { heart: 0, clap: 0, sparkle: 0, mine: '' };
            const cm = cmap[p.id] || [];
            glows += (r.heart + r.clap + r.sparkle) + cm.length * 1.5;
            out.push({
                id: p.id,
                to: p.to_nick || '',
                from: p.from_nick || '',
                text: p.body,
                tag: oneOf(p.tag, TAGS, 'care'),
                ts: p.ts,
                reactions: { heart: r.heart, clap: r.clap, sparkle: r.sparkle },
                mine: r.mine,
                comments: cm,
                hidden: !!p.hidden, approved: !!p.approved,
                minePraise: mine
            });
        }

        return {
            code: this.meta('code'),
            title: this.meta('title'),
            approval: this.meta('approval') === '1',
            rev: this.rev(),
            praises: out,
            stats: { praises: out.length, pending: isHost ? pending : 0, glows: glows },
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

        const n = this.sql.exec(`SELECT COUNT(*) AS n FROM praises`).toArray();
        return json({
            ok: true,
            room: url.searchParams.get('code') || this.meta('code'),
            live: this.hostCount() > 0,
            praises: n.length ? n[0].n : 0,
            approval: this.meta('approval') === '1',
            title: this.meta('title'),
            service: SERVICE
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
            const n = this.sql.exec(`SELECT COUNT(*) AS n FROM praises`).toArray();
            if (n.length && n[0].n >= MAX_PRAISES) return new Response('forest full', { status: 429, headers: cors(this.env) });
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
                /* 처음 여는 숲: PIN이 아직 없으면 이 PIN으로 정한다 */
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
                const n = this.sql.exec(`SELECT COUNT(*) AS n FROM praises`).toArray();
                if (n.length && n[0].n >= MAX_PRAISES) { this.send(ws, { t: 'res', op: 'add', ok: false, error: 'full' }); return; }
                return this.opAdd(ws, a, m);
            }
            case 'comment': return this.opComment(ws, a, m);
            case 'react': return this.opReact(ws, a, m);

            case 'pin': if (!isHost) return this.deny(ws); return this.opPin(ws, a, m);
            case 'settings': if (!isHost) return this.deny(ws); return this.opSettings(ws, m);
            case 'approve': if (!isHost) return this.deny(ws); return this.opApprove(ws, m);
            case 'hidePraise': if (!isHost) return this.deny(ws); return this.opHidePraise(ws, m);
            case 'delPraise': if (!isHost) return this.deny(ws); return this.opDelPraise(ws, m);
            case 'hideComment': if (!isHost) return this.deny(ws); return this.opHideComment(ws, m);
            case 'delComment': if (!isHost) return this.deny(ws); return this.opDelComment(ws, m);
            case 'block': if (!isHost) return this.deny(ws); return this.opBlock(ws, m);
            case 'unblock': if (!isHost) return this.deny(ws); return this.opUnblock(ws, m);
            case 'clear': if (!isHost) return this.deny(ws); return this.opClear(ws);
            default: return;
        }
    }

    /* --------------------------------------------------------------- 검수 */
    async review(text, lang) {
        const rough = roughCheck(text);
        const key = text.replace(/\s+/g, ' ');
        let ai = this.aiCache.get(key);
        if (ai === undefined) {
            ai = await aiReview(this.env, text, lang);
            if (this.aiCache.size > 120) this.aiCache.clear();
            this.aiCache.set(key, ai);
        }
        if (rough.verdict === 'block') {
            return {
                verdict: 'block',
                reason: rough.reason === 'pii' ? 'pii' : 'attack',
                suggestion: (ai && ai.ok && ai.suggestion) || '',
                ai: ai && ai.ok ? ai.model : ''
            };
        }
        if (ai && ai.ok) {
            if (ai.verdict === 'block') {
                return { verdict: 'block', reason: ai.reason || 'attack', suggestion: ai.suggestion || '', ai: ai.model };
            }
            if (ai.verdict === 'soften') {
                return { verdict: 'soften', reason: ai.reason || 'rough', suggestion: ai.suggestion || '', ai: ai.model };
            }
        }
        return { verdict: 'allow', reason: rough.reason || 'ok', suggestion: '', ai: ai && ai.ok ? ai.model : '' };
    }

    /* ------------------------------------------------------------ 학생 동작 */
    async opAdd(ws, a, m) {
        const text = clip(m.text, MAX_TEXT);
        const to = clip(m.to, MAX_TO);
        const from = safeNick(m.from);
        const lang = clip(m.lang || 'ko', 5);
        const tag = oneOf(m.tag, TAGS, 'care');

        const tProblem = targetProblem(to);
        if (tProblem === 'to_name') { this.send(ws, { t: 'res', op: 'add', ok: false, error: 'to_name' }); return; }
        if (tProblem) {
            this.send(ws, { t: 'res', op: 'add', ok: false, verdict: 'block', reason: tProblem, suggestion: '' });
            return;
        }
        if (text.replace(/\s/g, '').length < 2) {
            this.send(ws, { t: 'res', op: 'add', ok: false, error: 'too_short' });
            return;
        }
        const v = await this.review(text, lang);
        if (v.verdict !== 'allow') {
            this.send(ws, { t: 'res', op: 'add', ok: false, verdict: v.verdict, reason: v.reason, suggestion: v.suggestion, ai: v.ai });
            return;
        }

        const id = uid('p_');
        const approval = this.meta('approval') === '1';
        const approved = approval && a.role !== 'host' ? 0 : 1;
        this.sql.exec(
            `INSERT INTO praises (id, seq, owner, from_nick, to_nick, body, tag, ts, hidden, approved)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            id, Date.now(), a.cid || '', from, to, text, tag, Date.now(), 0, approved);

        this.touch();
        this.send(ws, {
            t: 'res', op: 'add', ok: true, id: id,
            verdict: 'allow', reason: v.reason, ai: v.ai || '', approved: !!approved
        });
        this.pushState();
    }

    async opComment(ws, a, m) {
        const b = this.sql.exec(`SELECT cid FROM blocked WHERE cid=?`, a.cid).toArray();
        if (b.length) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'blocked' }); return; }
        const c = this.sql.exec(`SELECT id FROM praises WHERE id=?`, clip(m.id, 60)).toArray();
        if (!c.length) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'nopraise' }); return; }
        const n = this.sql.exec(`SELECT COUNT(*) AS n FROM comments`).toArray();
        if (n.length && n[0].n >= MAX_COMMENTS) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'full' }); return; }

        const text = clip(m.text, MAX_TEXT);
        const lang = clip(m.lang || 'ko', 5);
        if (text.replace(/\s/g, '').length < 1) { this.send(ws, { t: 'res', op: 'comment', ok: false, error: 'too_short' }); return; }

        const v = await this.review(text, lang);
        if (v.verdict !== 'allow') {
            this.send(ws, { t: 'res', op: 'comment', ok: false, verdict: v.verdict, reason: v.reason, suggestion: v.suggestion, ai: v.ai });
            return;
        }
        this.sql.exec(`INSERT INTO comments (id, praise_id, owner, nick, body, ts, hidden) VALUES (?,?,?,?,?,?,?)`,
            uid('m_'), c[0].id, a.cid || '', safeNick(m.nick), text, Date.now(), 0);
        this.touch();
        this.send(ws, { t: 'res', op: 'comment', ok: true, verdict: 'allow' });
        this.pushState();
    }

    opReact(ws, a, m) {
        const id = clip(m.id, 60);
        const c = this.sql.exec(`SELECT id FROM praises WHERE id=?`, id).toArray();
        if (!c.length || !a.cid) return;
        const kind = oneOf(m.kind, REACTIONS, '');
        if (!kind) return;
        const cur = this.sql.exec(`SELECT kind FROM reactions WHERE praise_id=? AND cid=?`, id, a.cid).toArray();
        if (cur.length && cur[0].kind === kind) {
            this.sql.exec(`DELETE FROM reactions WHERE praise_id=? AND cid=?`, id, a.cid);
        } else {
            this.sql.exec(`INSERT INTO reactions (praise_id, cid, kind, ts) VALUES (?,?,?,?)
                           ON CONFLICT(praise_id, cid) DO UPDATE SET kind=excluded.kind, ts=excluded.ts`,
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
        if (p.title != null) this.setMeta('title', clip(p.title, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'settings', ok: true });
        this.pushState();
    }

    opApprove(ws, m) {
        const id = clip(m.id, 60);
        if (m.reject) {
            this.sql.exec(`DELETE FROM praises WHERE id=?`, id);
            this.sql.exec(`DELETE FROM comments WHERE praise_id=?`, id);
            this.sql.exec(`DELETE FROM reactions WHERE praise_id=?`, id);
        } else {
            this.sql.exec(`UPDATE praises SET approved=? WHERE id=?`, m.on === false ? 0 : 1, id);
        }
        this.touch();
        this.send(ws, { t: 'res', op: 'approve', ok: true });
        this.pushState();
    }

    opHidePraise(ws, m) {
        this.sql.exec(`UPDATE praises SET hidden=? WHERE id=?`, m.on ? 1 : 0, clip(m.id, 60));
        this.touch();
        this.send(ws, { t: 'res', op: 'hidePraise', ok: true });
        this.pushState();
    }

    opDelPraise(ws, m) {
        const id = clip(m.id, 60);
        this.sql.exec(`DELETE FROM praises WHERE id=?`, id);
        this.sql.exec(`DELETE FROM comments WHERE praise_id=?`, id);
        this.sql.exec(`DELETE FROM reactions WHERE praise_id=?`, id);
        this.touch();
        this.send(ws, { t: 'res', op: 'delPraise', ok: true });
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
        const r = this.sql.exec(`SELECT owner FROM praises WHERE id=?`, id).toArray();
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
        /* 숲 비우기 = 아카이브. 지운 글은 방 데이터에서 더 이상 노출되지 않는다. */
        const rows = this.sql.exec(`SELECT * FROM praises`).toArray();
        const cm = this.sql.exec(`SELECT * FROM comments`).toArray();
        const rc = this.sql.exec(`SELECT * FROM reactions`).toArray();
        this.sql.exec(`INSERT INTO archive (id, kind, doc, ts) VALUES (?,?,?,?)`,
            uid('a_'), 'forest', JSON.stringify({ praises: rows, comments: cm, reactions: rc }), Date.now());
        this.sql.exec(`DELETE FROM praises`);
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

    /* 오래 손대지 않은 숲은 스스로 비운다 */
    async alarm() {
        this.ensure();
        const touched = parseInt(this.meta('touched', '0'), 10) || 0;
        if (Date.now() - touched > KEEP_DAYS * 24 * 60 * 60 * 1000) {
            const rows = this.sql.exec(`SELECT * FROM praises`).toArray();
            const cm = this.sql.exec(`SELECT * FROM comments`).toArray();
            if (rows.length || cm.length) {
                this.sql.exec(`INSERT INTO archive (id, kind, doc, ts) VALUES (?,?,?,?)`,
                    uid('a_'), 'auto', JSON.stringify({ praises: rows, comments: cm }), Date.now());
            }
            this.sql.exec(`DELETE FROM praises`);
            this.sql.exec(`DELETE FROM comments`);
            this.sql.exec(`DELETE FROM reactions`);
            this.setMeta('touched', String(Date.now()));
            this.setMeta('rev', String(this.rev() + 1));
        } else {
            this.armAlarm();
        }
    }
}
