/* ============================================================================
   Science Virtual LAB — 「1분 백지 복습 & 워드 클라우드」 실시간 방 Worker
   ----------------------------------------------------------------------------
   교실 도구 class/review_wordcloud.html 의 서버 쪽입니다.
   선생님이 수업 마무리 질문으로 방을 열면 6자리 코드가 생기고, 학생은 코드나
   QR로 들어와 「오늘 배운 핵심 낱말 1~3개 + 한 줄 요약」을 냅니다.
   서버가 낱말을 정규화(동의어·띄어쓰기·조사)해 빈도를 세고, 교실 화면은 그
   빈도로 3D 워드 클라우드를 그립니다. 낱말을 누르면 그 낱말을 쓴 학생들의
   한 줄 요약이 보이고, AI가 수업 정리·오개념을 짚어 줍니다.

   ■ 구성
     · Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
       - 방 하나 = Durable Object 하나 (idFromName(6자리 코드))
     · WebSocket Hibernation API — 소켓이 기다리는 동안 과금 시간이 흐르지 않음
     · 2차 AI 검수: GEMINI_API_KEY 가 있으면 Gemini 우선,
       실패하거나 키가 없으면 Workers AI(@cf/openai/gpt-oss-20b)로 자동 폴백
       - 제출 검수(장난·비방·개인정보)와 수업 정리 요약이 같은 경로를 씁니다.

   ■ 바인딩 (Settings → Bindings)
       ROOMS  Durable Object  class_name = ReviewWordcloudRoom
       AI     Workers AI      (선택 — 없으면 Gemini/규칙 검사만 동작)
     Secret (선택)
       GEMINI_API_KEY = https://aistudio.google.com/apikey 에서 받은 키
       GEMINI_MODEL   = 첫 번째로 시도할 모델 (기본 gemini-2.5-flash)
       ALLOW_ORIGIN   = https://chaneww.github.io (기본값과 같음)

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-review-wordcloud"
     main = "review_wordcloud_worker.js"
     compatibility_date = "2026-11-01"

     [ai]
     binding = "AI"

     [durable_objects]
     bindings = [{ name = "ROOMS", class_name = "ReviewWordcloudRoom" }]

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["ReviewWordcloudRoom"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-review-wordcloud.<계정>.workers.dev
     확인: curl https://svl-review-wordcloud.<계정>.workers.dev/health

   ■ 엔드포인트
     GET  /  ·  GET /health            { ok, service, version, ai, models, limits }
     GET  /room/{CODE}/status          { ok, opened, question, submissions, locked, ended, rev }
     POST /room/{CODE}/summary         { pin, lang } → AI 수업 정리(교사 PIN 필요)
     WS   /room/{CODE}/ws?role=host|guest&cid=..&sid=..&token=..&pin=..

   ■ 메시지 규약 (JSON, 1개 16KB까지)
     교사 → 서버  open / lock / delSub / hideWord / reset / wipe / summary / ping
     학생 → 서버  join / submit / ping
     서버 → 접속  hello / state(방 스냅샷) / res(요청 결과) / denied / pong

   ■ 안전 규칙
     · 저장 전 서버에서 1차 금칙어·개인정보 패턴, 2차 AI 문맥 검수를 통과해야 합니다.
       브라우저 코드를 고쳐도 부적절한 글이 방에 들어오지 않습니다.
     · 틀린 과학 개념은 막지 않습니다 — 오개념은 이 도구가 찾으려는 것입니다.
     · 교사 PIN은 SHA-256(PIN + ':' + 방 코드) 해시로만 저장됩니다.
     · 학생 실명 대신 별명·번호를 쓰도록 화면에서 안내하고, 개인정보 패턴은 서버가 막습니다.
     · 방 데이터는 마지막 손길에서 36시간이 지나면 스스로 비웁니다(alarm).
   ========================================================================== */

const SERVICE = 'svl-review-wordcloud';
const VERSION = 1;

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite'];
const GEMINI_ROOT = 'https://generativelanguage.googleapis.com/v1beta/models/';
const WORKERS_MODEL = '@cf/openai/gpt-oss-20b';

const MAX_MSG = 16 * 1024;
const MAX_SUBS = 150;          // 방 하나에 담기는 제출 수
const MAX_NICK = 16;
const MAX_KWS = 3;             // 학생 한 명이 내는 낱말 수
const MAX_KW = 24;             // 낱말 하나의 길이
const MAX_LINE = 140;          // 한 줄 요약 길이
const TOP_N = 60;              // 구름에 올리는 낱말 수
const RATE_N = 40, RATE_MS = 10000;
const KEEP_MS = 36 * 60 * 60 * 1000;
const MAX_HIDDEN = 200;

const CORS_BASE = {
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store'
};

/* ---------------------------------------------------------------------------
   1차 금칙어 — 누가 봐도 명백한 것만. 문맥 판단은 2차 AI가 합니다.
   ------------------------------------------------------------------------- */
const PROFANITY = [
    '시발', '씨발', 'ㅅㅂ', 'ㅆㅂ', '시빨', '씨빨', '좆', 'ㅈ같', '좆같',
    '개새끼', 'ㄱㅅㄲ', '개색기', '새끼', '병신', 'ㅂㅅ', '븅신', '지랄', 'ㅈㄹ',
    '미친놈', '미친년', 'ㅁㅊㄴ', '또라이', '찐따', '돌아이', '정신병자',
    '꺼져', '죽어라', '뒤져', '닥쳐', 'ㅗㅗ', 'fuck', 'shit', 'bitch', 'retard',
    'ぶす', '死ね', 'きもい', '傻逼', '滚开', 'pendejo', 'estúpido', 'imbécil'
];

/* 사람을 향한 조롱·저격의 표지 — 두 개 이상 겹치면 1차에서 막는다 */
const ATTACK_HINT = [
    '너는', '넌 ', '쟤는', '걔는', '걔 ', '애가', '얘가', '네가', '니가',
    '못생', '뚱뚱', '돼지', '바보', '멍청', '한심', '왕따', '루저',
    '놀려', '조롱', '비웃', '뒷담', '손절', '바보같'
];

/* 개인정보 — 교실 화면에 그대로 남으므로 저장하지 않는다 */
const PII_RULES = [
    { re: /01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/, code: 'phone' },
    { re: /\d{6}[-\s]?[1-4]\d{6}/, code: 'rrn' },
    { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, code: 'email' },
    { re: /(https?:\/\/|www\.)[^\s]+/i, code: 'link' },
    { re: /(카톡|카카오톡|인스타|인스타그램|디엠|dm)\s*(아이디|id|:@)?\s*[:@]?\s*[A-Za-z0-9._]{3,}/i, code: 'sns' },
    { re: /(로\s*\d+\s*동|아파트\s*\d+\s*호|\d+동\s*\d+호)/, code: 'addr' },
    { re: /\d{7,}/, code: 'number' }
];

/* 빈정거림 표지 — '역시 대단하시네'처럼 남을 향한 말은 문맥 AI가 놓칠 때가 있어 규칙으로도 잡는다.
   학습 내용이 아니라 사람을 향한 문장은 이 도구의 기록으로 남기지 않는다. */
const TEASE_WORDS = ['역시', '대단', '잘한다', '잘해', '훌륭', '빠지는 게 없', '못하는 게 없'];
const TARGET_MARKS = [/\d+\s*번/, '너는', '넌 ', '걔', '쟤', '얘', '애가', '네가', '니가'];

function looksLikeTease(low) {
    let target = false, tease = false;
    for (const m of TARGET_MARKS) {
        if (typeof m === 'string' ? low.indexOf(m) >= 0 : m.test(low)) { target = true; break; }
    }
    if (!target) return false;
    for (const w of TEASE_WORDS) if (low.indexOf(w) >= 0) { tease = true; break; }
    return tease;
}

/* 낱말 정규화 — 학생마다 조금씩 다르게 쓴 같은 낱말을 하나로 모은다.
   (조사·띄어쓰기·대소문자·문장부호·흔한 동의어) */
const SYNONYMS = {
    '광합성작용': '광합성', '광합성반응': '광합성',
    '소화기관': '소화계', '소화기': '소화계',
    '호흡기관': '호흡계',
    '전류의세기': '전류', '전류세기': '전류',
    '전압의세기': '전압', '전압세기': '전압',
    '저항의크기': '저항',
    '온도변화': '온도변화',
    '물의순환': '물의순환',
    '진공에서는': '진공',
    '열팽창': '열팽창',
    'photosynthesis': 'photosynthesis',
    'evaporation': 'evaporation',
    'thermal expansion': 'thermalexpansion'
};

/* 낱말 끝에 붙는 조사 — 긴 것부터 */
const PARTICLES = ['에서는', '으로는', '에서도', '이라고', '이라는', '으로', '에서', '부터', '까지', '보다', '처럼', '라고', '라는', '은', '는', '이', '가', '을', '를', '의', '에', '도', '만', '와', '과', '로'];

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
    const s = v.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) : s;
}

function oneOf(v, list, dflt) {
    return list.indexOf(v) >= 0 ? v : dflt;
}

function uid(prefix) {
    return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function roomCode(pathname) {
    const m = /^\/room\/([A-Z0-9]{4,12})(?:\/(?:ws|status|summary))?\/?$/.exec(pathname);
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

/* 학생이 보내는 별명 — 링크·연락처가 섞이면 익명으로 돌린다 */
function safeNick(v) {
    const s = clip(v, MAX_NICK);
    if (!s) return '';
    if (/(https?:|www\.|@[A-Za-z0-9]|01[016789][-\s]?\d{3,4})/i.test(s)) return '';
    const low = s.toLowerCase();
    for (const w of PROFANITY) if (low.indexOf(w.toLowerCase()) >= 0) return '';
    return s;
}

/* ---------------------------------------------------------------------------
   낱말 정규화
   ------------------------------------------------------------------------- */
function normWord(raw) {
    let s = String(raw == null ? '' : raw);
    try { s = s.normalize('NFKC'); } catch (e) {}
    s = s.toLowerCase().replace(/[\u0000-\u001f]/g, ' ');
    /* 글자·숫자·공백·붙임표만 남긴다 (이모지·문장부호·괄호 등은 경계값) */
    s = s.replace(/[^0-9A-Za-z\uAC00-\uD7A3\u3131-\u318E\u3040-\u30FF\u4E00-\u9FFF\u00C0-\u024F\s-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    /* 조사 떼기 — 두 번까지 (예: "온도가" → "온도", "광합성에서는" → "광합성") */
    for (let i = 0; i < 2; i++) {
        let cut = false;
        for (const p of PARTICLES) {
            if (s.length > p.length + 1 && s.slice(-p.length) === p) {
                const head = s.slice(0, s.length - p.length).trim();
                if (head.length >= 2) { s = head; cut = true; break; }
            }
        }
        if (!cut) break;
    }
    /* 영어 복수형 — -ss, -us, -is 로 끝나면 그대로 둔다 */
    if (/^[a-z]{4,}s$/.test(s) && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
    const packed = s.replace(/\s+/g, '');
    if (SYNONYMS[packed]) return SYNONYMS[packed];
    return packed;
}

/* 화면에 보여 줄 낱말 — 원문 그대로, 너무 길면 자른다 */
function labelWord(raw) {
    const s = clip(String(raw == null ? '' : raw).replace(/[#@]/g, ' '), MAX_KW + 8);
    return s.length > MAX_KW ? s.slice(0, MAX_KW) : s;
}

function cleanKeywords(input) {
    let list = [];
    if (Array.isArray(input)) list = input;
    else if (typeof input === 'string') list = input.split(/[,，、\n]+/);
    const out = [];
    const seen = {};
    for (const item of list) {
        const label = labelWord(item);
        const key = normWord(item);
        if (!key || key.length < 1) continue;
        if (seen[key]) continue;
        seen[key] = 1;
        out.push({ k: key, l: label || key });
        if (out.length >= MAX_KWS) break;
    }
    return out;
}

/* ---------------------------------------------------------------- 1차 검사 */
function roughCheck(text) {
    const t = String(text || '');
    const low = t.toLowerCase();

    for (const p of PII_RULES) {
        if (p.re.test(t)) return { verdict: 'block', reason: 'pii', pii: p.code };
    }
    for (const w of PROFANITY) {
        if (low.indexOf(w.toLowerCase()) >= 0) return { verdict: 'block', reason: 'attack' };
    }
    let hits = 0;
    for (const w of ATTACK_HINT) if (low.indexOf(w.toLowerCase()) >= 0) hits++;
    if (hits >= 2) return { verdict: 'block', reason: 'attack' };
    if (looksLikeTease(low)) return { verdict: 'block', reason: 'attack' };

    return { verdict: 'allow', reason: 'ok' };
}

/* ---------------------------------------------------------------- 2차 검사 */
const LANG_NAME = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese', es: 'Spanish' };

const REVIEW_SYSTEM = [
    'You are the safety reviewer for 「1-Minute Blank-Page Recap」, a live word cloud used at the end of a Korean middle-school science class.',
    'The teacher asks one closing question. Each student sends up to three key words and one sentence about what they learned today.',
    'Your only job is to keep the classroom screen safe. Block text that:',
    '- insults, teases, mocks, singles out or embarrasses a classmate, or is a joke at someone else\'s expense;',
    '- reveals personal information (a real full name with a class number, phone, address, SNS id, school name, link);',
    '- is sexual, hateful toward a group, advertising, spam, or meaningless keyboard noise;',
    '- is a backhanded compliment or a jab dressed as praise at a named classmate (for example "5번은 역시 뭐 하나 빠지는 게 없네", "역시 넌 못하는 게 없어서 문제야", "대단하다 잘한다 잘해");',
    '- is mostly about a classmate (praise, teasing or comparison) instead of what the class learned today — this is a lesson recap, so send it back with reason "noise" and ask for the lesson instead.',
    'Do NOT block a wrong, vague or incomplete science idea. Misconceptions are exactly what the teacher wants to see, so never judge whether the science is correct.',
    'ALLOW ordinary, short, clumsy, off-topic-but-harmless answers about the lesson, and simple words such as "어려웠다" or "몰랐다".',
    '',
    'Reply with JSON only, no prose, exactly this shape:',
    '{"verdict":"allow|block","reason":"attack|pii|sexual|hate|spam|noise|ok","suggestion":"..."}',
    'suggestion: for block, ONE short, classroom-appropriate sentence the student could send instead, in the language they used; empty string otherwise. Never quote the offending words back.'
].join('\n');

const SUMMARY_SYSTEM = [
    'You are helping a Korean middle-school science teacher read the 「1-Minute Blank-Page Recap」 from the end of a lesson: students sent key words and one sentence about what they learned.',
    'Give the teacher a short, concrete debrief they can use in the next lesson. Work only from the data given; never invent students, numbers or content.',
    'Be specific to this class: name the words students actually used, and quote at most a few short phrases.',
    'Use ONLY words, phrases and counts that appear in the data below. Never introduce a word the class did not write, and never claim something the data does not show.',
    'Separate what the class understood, what is confused or missing, and what to reteach next time. If the class wrote very little, say so plainly instead of padding.',
    'A misconception is a statement in the answers that is scientifically wrong or misleading; give the correct idea in one sentence the teacher can say aloud.',
    '',
    'Reply with JSON only, no prose, exactly this shape:',
    '{"headline":"one line for the teacher","summary":"2-4 sentences on how the class did","concepts":[{"term":"student word","note":"what the class got right"}],"misconceptions":[{"wrong":"what students wrote","fix":"the correct idea in one sentence"}],"gaps":["what almost nobody mentioned"],"next":"one concrete way to open the next lesson"}',
    'Every string is written in the language asked for in the request. Keep each field short. concepts: at most 6, misconceptions: at most 4, gaps: at most 3.'
].join('\n');

function parseJsonLoose(text) {
    if (!text) return null;
    let s = String(text).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

/* ---- Gemini ---- */
async function callGemini(env, system, user, timeoutMs, maxTokens) {
    const models = [];
    if (env.GEMINI_MODEL) models.push(String(env.GEMINI_MODEL));
    for (const m of GEMINI_MODELS) if (models.indexOf(m) < 0) models.push(m);

    let lastErr = '';
    const started = Date.now();
    for (const model of models) {
        if (Date.now() - started > 20000) { lastErr = 'timeout budget'; break; }
        const ctl = new AbortController();
        const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, timeoutMs || 9000);
        try {
            const payload = {
                systemInstruction: { parts: [{ text: system }] },
                contents: [{ role: 'user', parts: [{ text: user }] }],
                generationConfig: {
                    temperature: 0.15,
                    topP: 0.9,
                    maxOutputTokens: maxTokens || 360,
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

async function callWorkersAI(env, system, user, timeoutMs, maxTokens) {
    if (!env || !env.AI || typeof env.AI.run !== 'function') return { ok: false, error: 'no_ai_binding' };
    const payloads = [
        { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens || 800, temperature: 0.15 },
        { messages: [{ role: 'user', content: system + '\n\n' + user }], max_tokens: maxTokens || 800, temperature: 0.15 }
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

async function askAI(env, system, user, maxTokens) {
    const hasGemini = !!(env && env.GEMINI_API_KEY);
    const hasWorkers = !!(env && env.AI);
    if (!hasGemini && !hasWorkers) return { ok: false, error: 'no_ai' };
    let r = null;
    if (hasGemini) {
        r = await callGemini(env, system, user, 9000, maxTokens);
        if (!r.ok && hasWorkers) r = await callWorkersAI(env, system, user, 14000, maxTokens);
    } else {
        r = await callWorkersAI(env, system, user, 14000, maxTokens);
    }
    return r;
}

function reviewBody(kws, line, lang) {
    const langName = LANG_NAME[lang] || 'Korean';
    const words = kws.map(k => k.l).join(', ');
    return [
        'Write any suggestion in ' + langName + '.',
        'Key words: ' + clip(words, 120),
        'One sentence: """' + clip(line, 400) + '"""'
    ].join('\n');
}

function normalizeVerdict(j) {
    if (!j || typeof j !== 'object') return null;
    const verdict = ['allow', 'block'].indexOf(j.verdict) >= 0 ? j.verdict : 'allow';
    return {
        verdict: verdict,
        reason: clip(j.reason || 'ok', 24) || 'ok',
        suggestion: clip(j.suggestion || '', 200)
    };
}

async function aiReview(env, kws, line, lang) {
    const r = await askAI(env, REVIEW_SYSTEM, reviewBody(kws, line, lang), 320);
    if (!r || !r.ok) return { ok: false, error: r && r.error };
    const j = normalizeVerdict(parseJsonLoose(r.text));
    if (!j) return { ok: false, error: 'unparsed' };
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
                ai: { gemini: !!(env && env.GEMINI_API_KEY), workers: !!(env && env.AI) },
                models: {
                    gemini: (env && env.GEMINI_API_KEY) ? (env.GEMINI_MODEL ? [String(env.GEMINI_MODEL)].concat(GEMINI_MODELS) : GEMINI_MODELS) : [],
                    workers: (env && env.AI) ? [WORKERS_MODEL] : []
                },
                limits: { submissions: MAX_SUBS, keywords: MAX_KWS, keywordLength: MAX_KW, lineLength: MAX_LINE, cloudWords: TOP_N },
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

        if (url.pathname.endsWith('/summary')) return stub.fetch(request);

        return stub.fetch(new Request('https://room.local/status?code=' + encodeURIComponent(code), { headers: request.headers }));
    }
};

/* ========================================================================== */
export class ReviewWordcloudRoom {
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
        q.exec(`CREATE TABLE IF NOT EXISTS subs (
            id TEXT PRIMARY KEY, cid TEXT, nick TEXT, kws TEXT, line TEXT,
            ts INTEGER, hidden INTEGER)`);
        q.exec(`CREATE TABLE IF NOT EXISTS hidden (k TEXT PRIMARY KEY, ts INTEGER)`);
        q.exec(`CREATE INDEX IF NOT EXISTS subs_ts ON subs (ts)`);
        q.exec(`CREATE INDEX IF NOT EXISTS subs_cid ON subs (cid)`);
        if (!q.exec(`SELECT v FROM meta WHERE k='code'`).toArray().length) {
            const now = Date.now();
            this.setMeta('code', '');
            this.setMeta('question', '');
            this.setMeta('subject', '');
            this.setMeta('locked', '0');
            this.setMeta('ended', '0');
            this.setMeta('hostToken', '');
            this.setMeta('pinHash', '');
            this.setMeta('lastSummary', '');
            this.setMeta('created', String(now));
            this.setMeta('touched', String(now));
            this.setMeta('rev', '1');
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
        try { this.ctx.storage.setAlarm(Date.now() + KEEP_MS); } catch (e) {}
    }

    /* --------------------------------------------------------------- 데이터 */
    subsAll() {
        return this.sql.exec(`SELECT id, cid, nick, kws, line, ts, hidden FROM subs ORDER BY ts ASC`).toArray();
    }
    subOf(cid) {
        const r = this.sql.exec(`SELECT id, cid, nick, kws, line, ts, hidden FROM subs WHERE cid=?`, cid).toArray();
        return r.length ? r[0] : null;
    }
    hiddenSet() {
        const out = {};
        for (const r of this.sql.exec(`SELECT k FROM hidden`).toArray()) out[r.k] = 1;
        return out;
    }
    parseKws(s) {
        try {
            const a = JSON.parse(s || '[]');
            if (!Array.isArray(a)) return [];
            return a.filter(x => x && typeof x.k === 'string' && x.k)
                .map(x => ({ k: x.k, l: typeof x.l === 'string' && x.l ? x.l : x.k }))
                .slice(0, MAX_KWS);
        } catch (e) { return []; }
    }

    /* 낱말 빈도 — 같은 낱말을 쓴 학생 수, 숨긴 낱말·숨긴 제출은 뺀다 */
    aggregate() {
        const hidden = this.hiddenSet();
        const rows = this.subsAll();
        const map = new Map();
        let students = 0;
        for (const r of rows) {
            if (r.hidden) continue;
            students++;
            const seen = {};
            for (const kw of this.parseKws(r.kws)) {
                if (!kw.k || seen[kw.k]) continue;
                seen[kw.k] = 1;
                let e = map.get(kw.k);
                if (!e) { e = { k: kw.k, label: kw.l, n: 0, last: 0, labels: {} }; map.set(kw.k, e); }
                e.n++;
                e.last = Math.max(e.last, r.ts || 0);
                const lb = kw.l || kw.k;
                e.labels[lb] = (e.labels[lb] || 0) + 1;
            }
        }
        const arr = [];
        for (const e of map.values()) {
            let best = e.label, bn = -1;
            for (const lb in e.labels) if (e.labels[lb] > bn) { bn = e.labels[lb]; best = lb; }
            arr.push({
                k: e.k,
                label: best || e.k,
                n: e.n,
                last: e.last,
                hidden: hidden[e.k] ? 1 : 0
            });
        }
        arr.sort((a, b) => (b.n - a.n) || (b.last - a.last) || String(a.k).localeCompare(String(b.k)));
        return { words: arr, students: students };
    }

    /* --------------------------------------------------------------- 스냅샷 */
    snapshot(isHost, cid) {
        const agg = this.aggregate();
        const hidden = this.hiddenSet();
        const rows = this.subsAll();
        let words = agg.words;
        if (!isHost) words = words.filter(w => !hidden[w.k] && !w.hidden);
        words = words.slice(0, TOP_N).map(w => isHost
            ? { k: w.k, label: w.label, n: w.n, hidden: w.hidden }
            : { k: w.k, label: w.label, n: w.n });

        const room = {
            code: this.meta('code'),
            question: this.meta('question'),
            subject: this.meta('subject'),
            locked: this.meta('locked', '0') === '1',
            ended: this.meta('ended', '0') === '1',
            rev: this.rev(),
            students: agg.students,
            words: words,
            top: words.length ? words[0].n : 0,
            mine: null
        };

        if (isHost) {
            room.subs = rows.map(r => ({
                id: r.id,
                nick: r.nick || '',
                kws: this.parseKws(r.kws),
                line: r.line || '',
                ts: r.ts || 0,
                hidden: r.hidden ? 1 : 0
            }));
            room.hidden = Object.keys(hidden);
            if (this.meta('lastSummary')) {
                try { room.summary = JSON.parse(this.meta('lastSummary')); } catch (e) {}
            }
        } else if (cid) {
            const p = this.subOf(cid);
            if (p) {
                room.mine = {
                    id: p.id,
                    kws: this.parseKws(p.kws),
                    line: p.line || '',
                    ts: p.ts || 0,
                    hidden: p.hidden ? 1 : 0
                };
            }
        }
        return room;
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
        if (url.pathname.endsWith('/summary')) return this.httpSummary(request, url);

        const n = this.sql.exec(`SELECT COUNT(*) AS n FROM subs WHERE hidden=0`).toArray();
        return json({
            ok: true,
            room: url.searchParams.get('code') || this.meta('code'),
            opened: !!this.meta('question'),
            question: this.meta('question'),
            submissions: n.length ? n[0].n : 0,
            locked: this.meta('locked', '0') === '1',
            ended: this.meta('ended', '0') === '1',
            rev: this.rev(),
            service: SERVICE
        }, 200, this.env);
    }

    async httpSummary(request, url) {
        if (request.method !== 'POST') return json({ ok: false, error: 'post_only' }, 405, this.env);
        let body = {};
        try { body = await request.json(); } catch (e) {}
        const pin = clip(body && body.pin, 8);
        const code = this.meta('code') || url.searchParams.get('code') || '';
        const hash = this.meta('pinHash');
        if (!hash) return json({ ok: false, error: 'not_open' }, 409, this.env);
        if (!/^\d{4}$/.test(pin) || (await sha256(pin + ':' + code)) !== hash) {
            return json({ ok: false, error: 'pin' }, 403, this.env);
        }
        const out = await this.buildSummary(clip(body && body.lang, 5) || 'ko');
        return json(out, out.ok ? 200 : 502, this.env);
    }

    /* ----------------------------------------------------------- WebSocket */
    async openSocket(request, url) {
        this.ensure();
        const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
        const token = clip(url.searchParams.get('token') || '', 64);
        const pin = clip(url.searchParams.get('pin') || '', 8);
        const cid = clip(url.searchParams.get('cid') || '', 48) || uid('u_');
        const sid = clip(url.searchParams.get('sid') || '', 48) || uid('s_');
        const code = clip(url.searchParams.get('code') || url.pathname.split('/')[2] || '', 12);

        if (!this.meta('code') && code) this.setMeta('code', code);

        const opened = !!this.meta('question');
        let isHost = false;

        if (role === 'host') {
            const saved = this.meta('hostToken');
            if (!opened && token) isHost = true;                     /* 처음 여는 방 */
            else if (saved && token && saved === token) isHost = true;
            else if (pin && this.meta('pinHash') && this.meta('pinHash') === await sha256(pin + ':' + code)) isHost = true;
            if (!isHost) return new Response('forbidden: host token or PIN mismatch', { status: 403, headers: cors(this.env) });
        } else {
            if (this.meta('ended', '0') === '1') return new Response('room closed', { status: 410, headers: cors(this.env) });
            if (!opened) return new Response('room not open', { status: 404, headers: cors(this.env) });
            if (this.meta('locked', '0') === '1') {
                const p = this.subOf(cid);
                if (!p) return new Response('room locked', { status: 403, headers: cors(this.env) });
            }
            const n = this.sql.exec(`SELECT COUNT(*) AS n FROM subs`).toArray();
            const p = this.subOf(cid);
            if (!p && n.length && n[0].n >= MAX_SUBS) return new Response('room full', { status: 429, headers: cors(this.env) });
        }

        const tag = (role === 'host' ? 'h:' : 's:') + sid;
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
            const a = this.att(ws) || { role: 'guest', cid: '', host: false };
            const isHost = a.role === 'host';
            this.send(ws, { t: 'state', room: this.snapshot(isHost, a.cid) });
        }
    }
    broadcast(obj) {
        for (const ws of this.ctx.getWebSockets()) this.send(ws, obj);
    }
    deny(ws, why) { this.send(ws, { t: 'denied', why: why || 'role' }); }
    rateOk(ws, a) {
        const now = Date.now();
        if (!a.w || now - a.w > RATE_MS) { a.w = now; a.n = 0; }
        a.n = (a.n || 0) + 1;
        this.setAtt(ws, a);
        return a.n <= RATE_N;
    }
    hostOnly(a) { return a.role === 'host'; }

    /* ------------------------------------------------------------- 메시지 */
    async webSocketMessage(ws, message) {
        this.ensure();
        const raw = typeof message === 'string' ? message : '';
        if (!raw || raw.length > MAX_MSG) return;

        const a = this.att(ws) || { role: 'guest', cid: '', n: 0 };
        if (!this.rateOk(ws, a)) { this.send(ws, { t: 'denied', why: 'rate' }); return; }

        let m;
        try { m = JSON.parse(raw); } catch (e) { return; }
        if (!m || typeof m.t !== 'string') return;

        switch (m.t) {
            case 'ping': return this.send(ws, { t: 'pong', now: Date.now() });
            case 'open': return this.opOpen(ws, a, m);
            case 'join': return this.opJoin(ws, a, m);
            case 'submit': return this.opSubmit(ws, a, m);
            case 'word': return this.opWord(ws, a, m);
            case 'lock': if (!this.hostOnly(a)) return this.deny(ws); return this.opLock(ws, m);
            case 'question': if (!this.hostOnly(a)) return this.deny(ws); return this.opQuestion(ws, m);
            case 'pin': if (!this.hostOnly(a)) return this.deny(ws); return this.opPin(ws, m);
            case 'delSub': if (!this.hostOnly(a)) return this.deny(ws); return this.opDelSub(ws, m);
            case 'hideWord': if (!this.hostOnly(a)) return this.deny(ws); return this.opHideWord(ws, m);
            case 'reset': if (!this.hostOnly(a)) return this.deny(ws); return this.opReset(ws, m);
            case 'wipe': if (!this.hostOnly(a)) return this.deny(ws); return this.opWipe(ws);
            case 'summary': if (!this.hostOnly(a)) return this.deny(ws); return this.opSummary(ws, a, m);
            default: return;
        }
    }

    /* ------------------------------------------------------------ 방 열기 */
    async opOpen(ws, a, m) {
        const code = this.meta('code');
        const token = clip(m.token || '', 64);
        const pin = clip(m.pin || '', 4);
        const opened = !!this.meta('question');

        if (!opened) {
            const question = clip(m.question, 160);
            if (question.length < 2) {
                this.send(ws, { t: 'res', op: 'open', ok: false, error: 'question' });
                return;
            }
            if (pin && !/^\d{4}$/.test(pin)) {
                this.send(ws, { t: 'res', op: 'open', ok: false, error: 'pin_format' });
                return;
            }
            this.setMeta('question', question);
            this.setMeta('subject', clip(m.subject || '', 40));
            this.setMeta('hostToken', token);
            this.setMeta('pinHash', pin ? await sha256(pin + ':' + code) : '');
            this.setMeta('ended', '0');
            this.setMeta('locked', '0');
            this.setMeta('lastSummary', '');
            this.touch();
            a.role = 'host';
            this.setAtt(ws, a);
            this.send(ws, { t: 'res', op: 'open', ok: true, opened: true, code: code });
            this.send(ws, { t: 'state', room: this.snapshot(true, a.cid) });
            return;
        }

        const saved = this.meta('hostToken');
        const hash = this.meta('pinHash');
        let ok = !!(saved && token && saved === token);
        if (!ok && pin && hash) ok = hash === await sha256(pin + ':' + code);
        if (!ok) {
            this.send(ws, { t: 'res', op: 'open', ok: false, error: hash ? 'pin' : 'auth' });
            return;
        }
        a.role = 'host';
        this.setAtt(ws, a);
        this.send(ws, { t: 'res', op: 'open', ok: true, opened: false, code: code });
        this.send(ws, { t: 'state', room: this.snapshot(true, a.cid) });
    }

    opJoin(ws, a, m) {
        if (a.role !== 'guest') { this.send(ws, { t: 'res', op: 'join', ok: true }); return; }
        const nick = safeNick(m.nick);
        const p = this.subOf(a.cid);
        if (p && nick && nick !== p.nick) {
            this.sql.exec(`UPDATE subs SET nick=? WHERE cid=?`, nick, a.cid);
            this.touch();
        }
        this.send(ws, { t: 'res', op: 'join', ok: true, nick: nick });
        this.pushState();
    }

    /* ------------------------------------------------------------ 제출 */
    async opSubmit(ws, a, m) {
        if (a.role !== 'guest') return this.deny(ws, 'guest');
        if (this.meta('ended', '0') === '1') { this.send(ws, { t: 'res', op: 'submit', ok: false, error: 'ended' }); return; }
        if (this.meta('locked', '0') === '1') {
            const p0 = this.subOf(a.cid);
            if (!p0) { this.send(ws, { t: 'res', op: 'submit', ok: false, error: 'locked' }); return; }
        }

        const kws = cleanKeywords(m.kws);
        const line = clip(m.line, MAX_LINE);
        const nick = safeNick(m.nick) || (this.subOf(a.cid) || {}).nick || '';
        const lang = clip(m.lang || 'ko', 5);

        if (!kws.length) { this.send(ws, { t: 'res', op: 'submit', ok: false, error: 'no_keyword' }); return; }
        if (line.replace(/\s/g, '').length < 2) { this.send(ws, { t: 'res', op: 'submit', ok: false, error: 'too_short' }); return; }

        const existing = this.subOf(a.cid);
        if (!existing) {
            const n = this.sql.exec(`SELECT COUNT(*) AS n FROM subs`).toArray();
            if (n.length && n[0].n >= MAX_SUBS) { this.send(ws, { t: 'res', op: 'submit', ok: false, error: 'full' }); return; }
        }

        /* 1차 규칙 검사 */
        const joined = kws.map(k => k.l).join(' ') + ' ' + line;
        const rough = roughCheck(joined);
        if (rough.verdict === 'block') {
            this.send(ws, {
                t: 'res', op: 'submit', ok: false, verdict: 'block',
                reason: rough.reason === 'pii' ? 'pii' : 'attack', suggestion: ''
            });
            return;
        }

        /* 2차 AI 문맥 검사 — 같은 글이 반복되면 기억해 둔 판정을 쓴다 */
        const cacheKey = kws.map(k => k.k).join(',') + '|' + line;
        let ai = this.aiCache.get(cacheKey);
        if (ai === undefined) {
            ai = await aiReview(this.env, kws, line, lang);
            if (this.aiCache.size > 120) this.aiCache.clear();
            this.aiCache.set(cacheKey, ai);
        }
        if (ai && ai.ok && ai.verdict === 'block') {
            this.send(ws, {
                t: 'res', op: 'submit', ok: false, verdict: 'block',
                reason: ai.reason || 'attack', suggestion: ai.suggestion || ''
            });
            return;
        }

        const now = Date.now();
        if (existing) {
            this.sql.exec(`UPDATE subs SET nick=?, kws=?, line=?, ts=?, hidden=0 WHERE cid=?`,
                nick, JSON.stringify(kws), line, now, a.cid);
        } else {
            this.sql.exec(`INSERT INTO subs (id, cid, nick, kws, line, ts, hidden) VALUES (?,?,?,?,?,?,?)`,
                uid('r_'), a.cid, nick, JSON.stringify(kws), line, now, 0);
        }
        this.touch();
        this.send(ws, {
            t: 'res', op: 'submit', ok: true, updated: !!existing,
            verdict: 'allow', ai: ai && ai.ok ? ai.model : ''
        });
        this.pushState();
    }

    /* ------------------------------------------------------------ 낱말 상세 */
    /* 낱말을 누르면 그 낱말을 쓴 학생들의 한 줄 요약 — 학생에게는 별명을 뺀다 */
    opWord(ws, a, m) {
        const k = clip(m.k, 48);
        if (!k) { this.send(ws, { t: 'res', op: 'word', ok: false, error: 'bad' }); return; }
        const isHost = a.role === 'host';
        const hidden = this.hiddenSet();
        if (!isHost && hidden[k]) { this.send(ws, { t: 'res', op: 'word', ok: true, k: k, lines: [] }); return; }
        const lines = [];
        for (const r of this.subsAll()) {
            if (r.hidden) continue;
            const kws = this.parseKws(r.kws);
            let has = false;
            for (const kw of kws) if (kw.k === k) has = true;
            if (!has) continue;
            lines.push({ id: isHost ? r.id : '', nick: isHost ? (r.nick || '') : '', line: clip(r.line || '', MAX_LINE) });
            if (lines.length >= 14) break;
        }
        this.send(ws, { t: 'res', op: 'word', ok: true, k: k, n: lines.length, lines: lines });
    }

    /* ------------------------------------------------------------ 교사 동작 */
    opQuestion(ws, m) {
        const q = clip(m.question, 160);
        if (q.length < 2) { this.send(ws, { t: 'res', op: 'question', ok: false, error: 'question' }); return; }
        this.setMeta('question', q);
        this.touch();
        this.send(ws, { t: 'res', op: 'question', ok: true });
        this.pushState();
    }

    async opPin(ws, m) {
        const pin = clip(m.pin || '', 8);
        if (!/^\d{4}$/.test(pin)) { this.send(ws, { t: 'res', op: 'pin', ok: false, error: 'pin_format' }); return; }
        this.setMeta('pinHash', await sha256(pin + ':' + this.meta('code')));
        this.touch();
        this.send(ws, { t: 'res', op: 'pin', ok: true });
    }

    opLock(ws, m) {
        const on = m.on === true || m.on === 'true' || m.locked === true;
        this.setMeta('locked', on ? '1' : '0');
        this.touch();
        this.send(ws, { t: 'res', op: 'lock', ok: true, locked: on });
        this.pushState();
    }

    opDelSub(ws, m) {
        const id = clip(m.id, 60);
        const r = this.sql.exec(`SELECT id FROM subs WHERE id=?`, id).toArray();
        if (!r.length) { this.send(ws, { t: 'res', op: 'delSub', ok: false, error: 'nosub' }); return; }
        this.sql.exec(`DELETE FROM subs WHERE id=?`, id);
        this.touch();
        this.send(ws, { t: 'res', op: 'delSub', ok: true });
        this.pushState();
    }

    opHideWord(ws, m) {
        const k = clip(m.k, 48);
        if (!k) { this.send(ws, { t: 'res', op: 'hideWord', ok: false, error: 'bad' }); return; }
        const on = m.on !== false;
        if (on) {
            const n = this.sql.exec(`SELECT COUNT(*) AS n FROM hidden`).toArray();
            if (n.length && n[0].n >= MAX_HIDDEN) { this.send(ws, { t: 'res', op: 'hideWord', ok: false, error: 'full' }); return; }
            this.sql.exec(`INSERT INTO hidden (k, ts) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET ts=excluded.ts`, k, Date.now());
        } else {
            this.sql.exec(`DELETE FROM hidden WHERE k=?`, k);
        }
        this.touch();
        this.send(ws, { t: 'res', op: 'hideWord', ok: true, hidden: on });
        this.pushState();
    }

    /* 제출은 지우고 질문·PIN은 그대로 — 같은 수업을 다시 받을 때 */
    opReset(ws) {
        this.sql.exec(`DELETE FROM subs`);
        this.sql.exec(`DELETE FROM hidden`);
        this.setMeta('lastSummary', '');
        this.touch();
        this.send(ws, { t: 'res', op: 'reset', ok: true });
        this.pushState();
    }

    /* 방 닫고 비우기 — 테스트 방 정리용 */
    opWipe(ws) {
        this.sql.exec(`DELETE FROM subs`);
        this.sql.exec(`DELETE FROM hidden`);
        this.setMeta('question', '');
        this.setMeta('subject', '');
        this.setMeta('lastSummary', '');
        this.setMeta('ended', '1');
        this.setMeta('locked', '0');
        this.touch();
        this.send(ws, { t: 'res', op: 'wipe', ok: true });
        this.send(ws, { t: 'state', room: { ended: true, wipe: true, code: this.meta('code') } });
    }

    async opSummary(ws, a, m) {
        this.send(ws, { t: 'res', op: 'summary', ok: true, pending: true });
        const out = await this.buildSummary(clip(m.lang || 'ko', 5));
        this.send(ws, { t: 'res', op: 'summary', ok: !!out.ok, error: out.error || '', data: out.data || null, model: out.model || '' });
    }

    /* AI가 실패했을 때 — 있는 자료만으로 낱말 통계를 정리한다 */
    localSummary(agg, lang) {
        const HEAD = {
            ko: 'AI 연결이 잠시 불안정해 낱말 통계로 정리했어요',
            en: 'AI was briefly unavailable, so here are the word counts',
            ja: 'AIが一時的に不安定なため、言葉の集計でまとめました',
            zh: 'AI 暂时不稳定，先用词语统计整理',
            es: 'La IA no respondió, así que aquí están los recuentos'
        };
        const SUB = {
            ko: '참여 {0}명 · 낱말 {1}개',
            en: '{0} students · {1} words',
            ja: '{0}人参加・言葉{1}個',
            zh: '{0} 人参与 · {1} 个词语',
            es: '{0} estudiantes · {1} palabras'
        };
        const UNIT = { ko: '{0}명', en: '{0} students', ja: '{0}人', zh: '{0} 人', es: '{0}' };
        const top = agg.words.filter(w => !w.hidden).slice(0, 8);
        const l = HEAD[lang] ? lang : 'ko';
        return {
            headline: HEAD[l],
            summary: SUB[l].replace('{0}', String(agg.students)).replace('{1}', String(top.length)),
            concepts: top.map(w => ({ term: w.label, note: UNIT[l].replace('{0}', String(w.n)) })),
            misconceptions: [],
            gaps: [],
            next: '',
            at: Date.now(),
            local: true
        };
    }

    /* AI 수업 정리 — 실제 데이터만 넘기고 결과를 meta에 남겨 새 창에서도 보이게 */
    async buildSummary(lang) {
        const agg = this.aggregate();
        const rows = this.subsAll().filter(r => !r.hidden);
        if (!rows.length) return { ok: false, error: 'no_data' };
        if (!(this.env && (this.env.AI || this.env.GEMINI_API_KEY))) return { ok: false, error: 'no_ai' };

        const words = agg.words.filter(w => !w.hidden).slice(0, 18)
            .map(w => w.label + '(' + w.n + ')').join(', ');
        const lines = [];
        for (const r of rows.slice(-40)) {
            lines.push('- ' + (r.nick || '학생') + ': ' + clip(r.line || '', 90).replace(/\n/g, ' '));
            if (lines.length >= 30) break;
        }
        const langName = LANG_NAME[lang] || 'Korean';
        const user = [
            'Write every field in ' + langName + '.',
            'Question: ' + clip(this.meta('question'), 200),
            'Students: ' + agg.students,
            'Key words (word(count)): ' + words,
            'One-sentence answers:',
            lines.join('\n')
        ].join('\n');

        let r = await askAI(this.env, SUMMARY_SYSTEM, user, 1100);
        if (!r || !r.ok) r = await askAI(this.env, SUMMARY_SYSTEM, user, 1100);
        /* AI가 잠시 비어 버려도 교사 화면이 막히지 않게 낱말 통계로 정리한다 */
        if (!r || !r.ok) return { ok: true, data: this.localSummary(agg, lang), model: '' };
        const j = parseJsonLoose(r.text);
        if (!j) {
            if (r.text && r.text.replace(/\s/g, '').length > 20) {
                return { ok: true, data: { headline: '', summary: clip(r.text, 1200), concepts: [], misconceptions: [], gaps: [], next: '', at: Date.now(), model: '' }, model: '' };
            }
            return { ok: true, data: this.localSummary(agg, lang), model: '' };
        }

        const arr = (v, n) => Array.isArray(v) ? v.slice(0, n) : [];
        const data = {
            headline: clip(j.headline || '', 160),
            summary: clip(j.summary || '', 900),
            concepts: arr(j.concepts, 6).map(c => ({
                term: clip(c && (c.term || c.word) || '', 40),
                note: clip(c && (c.note || c.why) || '', 160)
            })).filter(c => c.term || c.note),
            misconceptions: arr(j.misconceptions, 4).map(c => ({
                wrong: clip(c && (c.wrong || c.mis) || '', 200),
                fix: clip(c && (c.fix || c.correct) || '', 220)
            })).filter(c => c.wrong || c.fix),
            gaps: arr(j.gaps, 3).map(g => clip(typeof g === 'string' ? g : (g && g.text) || '', 160)).filter(Boolean),
            next: clip(j.next || '', 260),
            at: Date.now(),
            model: r.model
        };
        this.setMeta('lastSummary', JSON.stringify(data));
        this.touch();
        return { ok: true, data: data, model: r.model };
    }

    async webSocketClose(ws) {
        try { ws.close(1000, 'closed'); } catch (e) {}
    }
    async webSocketError(ws) {
        try { ws.close(1011, 'error'); } catch (e) {}
    }

    /* 오래 손대지 않은 방은 스스로 비운다 */
    async alarm() {
        this.ensure();
        const touched = parseInt(this.meta('touched', '0'), 10) || 0;
        if (Date.now() - touched > KEEP_MS) {
            this.sql.exec(`DELETE FROM subs`);
            this.sql.exec(`DELETE FROM hidden`);
            this.setMeta('question', '');
            this.setMeta('lastSummary', '');
            this.setMeta('ended', '1');
            this.setMeta('rev', String(this.rev() + 1));
        } else {
            this.armAlarm();
        }
    }
}
