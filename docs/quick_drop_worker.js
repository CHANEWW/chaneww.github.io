/* ============================================================================
   Science Virtual LAB — 「1초 전송함」(drop/) 전용 Worker  ·  svl-quick-drop
   ----------------------------------------------------------------------------
   학교 PC ↔ 맥북 · 아이폰 사이에서 링크·메모·파일을 잠깐 주고받는 개인용
   임시 보관함입니다. 화면: https://chaneww.github.io/drop/

   ■ 구성
     · Cloudflare Workers + KV (DROP_KV) — 항목마다 expirationTtl 로 자동 삭제
         item:<id>  →  설명(JSON: 종류·이름·크기·만료시각 …)
         file:<id>  →  파일 바이트 (KV 값 하나 최대 25MB, 이 Worker 는 15MB까지만 받음)
     · PIN 은 Secret(DROP_PIN)에서만 확인한다. HTML/JS/이 문서에 PIN 평문은 없다.
       인증에 성공하면 SHA-256(PIN) 토큰을 돌려주고, 이후 요청은
       X-Drop-Token(토큰) 또는 X-Drop-Pin(PIN) 헤더로 확인한다.

   ■ 바인딩
       DROP_KV   KV namespace   (예: svl-quick-drop-kv)
     Secret
       DROP_PIN  = 4자리 PIN     (없으면 /auth 는 항상 503)
       ALLOW_ORIGIN (선택) = https://chaneww.github.io

   ■ 엔드포인트
     GET    /ping                  상태·바인딩 확인
     POST   /auth      {pin}       PIN 확인 → {token}   (실패 10회/10분 제한)
     GET    /items                 목록 (만료된 항목 제외)
     POST   /items                 텍스트·링크(JSON) 또는 파일(multipart) 등록
     GET    /items/:id/file        파일 내려받기
     DELETE /items/:id             즉시 삭제
   ========================================================================== */

const SERVICE = 'svl-quick-drop';
const VERSION = 1;

const MAX_TEXT = 4000;                       // 메모·링크 글자 수
const MAX_FILE = 15 * 1024 * 1024;           // 15MB (KV 25MB 한도 안전 상한)
const MAX_ITEMS = 120;                       // 보관함에 동시에 둘 수 있는 항목 수
const MAX_LIST = 80;                         // 한 번에 내려주는 목록 수
const DEFAULT_TTL = 86400;                   // 24시간
const ALLOWED_TTL = [3600, 86400, 604800];   // 1시간 / 24시간 / 7일
const AUTH_FAIL_LIMIT = 10;                  // 같은 IP 10회 실패
const AUTH_FAIL_WINDOW = 600;                // 10분 동안
const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

const CORS_BASE = {
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-Drop-Pin,X-Drop-Token',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
};

function originOk(origin) {
    if (!origin) return false;
    if (origin === 'https://chaneww.github.io') return true;
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
}

function cors(env, req) {
    const origin = (req && req.headers.get('Origin')) || '';
    const allow = originOk(origin) ? origin : ((env && env.ALLOW_ORIGIN) || 'https://chaneww.github.io');
    return Object.assign({ 'Access-Control-Allow-Origin': allow, 'Vary': 'Origin' }, CORS_BASE);
}

function json(env, req, data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(env, req))
    });
}
function bad(env, req, code, status, extra) {
    return json(env, req, Object.assign({ ok: false, error: code }, extra || {}), status || 400);
}

/* ---------------- 공통 유틸 ---------------- */
async function sha256hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/* PIN 에서 유도한 토큰 — 저장소에 남기지 않고 매번 다시 계산해 비교한다. */
async function pinToken(pin) { return sha256hex('svl-quick-drop:v1:' + String(pin || '')); }

/* 길이가 같을 때만, 앞에서부터 전부 비교한다(조기 종료 최소화). */
function sameSecret(a, b) {
    const x = String(a || ''), y = String(b || '');
    if (!x || x.length !== y.length) return false;
    let diff = 0;
    for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
    return diff === 0;
}

function newId() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    return out;
}

function normTtl(v) {
    const n = Number(v);
    return ALLOWED_TTL.indexOf(n) >= 0 ? n : DEFAULT_TTL;
}

function cleanName(name) {
    let s = String(name || 'file');
    s = s.replace(/^.*[\\/]/, '');                       // 경로 제거
    s = s.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_'); // 제어문자·예약문자
    s = s.trim().slice(0, 120);
    return s || 'file';
}

function asUrl(text) {
    const t = String(text || '').trim();
    return /^https?:\/\/[^\s<>"']{4,2000}$/i.test(t) ? t : '';
}

function metaOf(id, ttl, base) {
    const now = Date.now();
    return Object.assign({
        id: id,
        ttl: ttl,
        created: new Date(now).toISOString(),
        expires: now + ttl * 1000
    }, base);
}

/* ---------------- 인증 ---------------- */
async function authorized(req, env) {
    const secret = env && env.DROP_PIN;
    if (!secret) return false;
    const token = req.headers.get('X-Drop-Token') || '';
    if (token && sameSecret(token, await pinToken(secret))) return true;
    const pin = req.headers.get('X-Drop-Pin') || '';
    if (pin && sameSecret(pin, String(secret))) return true;
    return false;
}

async function clientKey(req) {
    const ip = req.headers.get('CF-Connecting-IP') || '0.0.0.0';
    return 'rl:' + (await sha256hex('svl-quick-drop:ip:' + ip)).slice(0, 24);
}

async function readJsonBody(req) {
    const raw = await req.text();
    if (raw.length > 20000) return null;
    try { return JSON.parse(raw || '{}'); } catch (e) { return null; }
}

/* ---------------- 라우터 ---------------- */
async function handle(request, env) {
    const req = request;
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method.toUpperCase();

    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env, req) });

    if (path === '/ping' && method === 'GET') {
        return json(env, req, {
            ok: true, service: SERVICE, version: VERSION,
            bindings: { kv: !!env.DROP_KV, pin: !!env.DROP_PIN },
            limits: { maxText: MAX_TEXT, maxFile: MAX_FILE, maxItems: MAX_ITEMS, ttls: ALLOWED_TTL }
        });
    }

    if (path === '/auth' && method === 'POST') {
        if (!env.DROP_PIN) return bad(env, req, 'pin_not_configured', 503);
        const key = await clientKey(req);
        let rec = await env.DROP_KV.get(key, 'json');
        if (rec && rec.n >= AUTH_FAIL_LIMIT) {
            return bad(env, req, 'too_many_attempts', 429, { retryAfter: AUTH_FAIL_WINDOW });
        }
        let pin = req.headers.get('X-Drop-Pin') || '';
        if (!pin) {
            const body = await readJsonBody(req);
            pin = body && body.pin ? String(body.pin) : '';
        }
        if (pin && sameSecret(pin, String(env.DROP_PIN))) {
            if (rec) { try { await env.DROP_KV.delete(key); } catch (e) {} }
            return json(env, req, { ok: true, token: await pinToken(env.DROP_PIN), ttls: ALLOWED_TTL });
        }
        const next = { n: ((rec && rec.n) || 0) + 1 };
        try { await env.DROP_KV.put(key, JSON.stringify(next), { expirationTtl: AUTH_FAIL_WINDOW }); } catch (e) {}
        return bad(env, req, 'pin_mismatch', 401, { remaining: Math.max(0, AUTH_FAIL_LIMIT - next.n) });
    }

    /* ---- 이 아래는 모두 인증이 필요하다 ---- */
    if (!(await authorized(req, env))) {
        if (!env.DROP_PIN) return bad(env, req, 'pin_not_configured', 503);
        /* 헤더로 PIN 을 계속 넣어 보는 경우도 같은 실패 기록에 센다(문턱은 더 높게). */
        const key = await clientKey(req);
        const rec = await env.DROP_KV.get(key, 'json');
        const n = ((rec && rec.n) || 0) + 1;
        if (n > AUTH_FAIL_LIMIT * 3) return bad(env, req, 'too_many_attempts', 429, { retryAfter: AUTH_FAIL_WINDOW });
        try { await env.DROP_KV.put(key, JSON.stringify({ n: n }), { expirationTtl: AUTH_FAIL_WINDOW }); } catch (e) {}
        return bad(env, req, 'unauthorized', 401);
    }

    /* 목록 */
    if (path === '/items' && method === 'GET') {
        const listed = await env.DROP_KV.list({ prefix: 'item:', limit: 300 });
        const metas = await Promise.all(listed.keys.map(k => env.DROP_KV.get(k.name, 'json')));
        const now = Date.now();
        const items = metas
            .filter(m => m && m.id && typeof m.expires === 'number' && m.expires > now)
            .sort((a, b) => String(b.created).localeCompare(String(a.created)))
            .slice(0, MAX_LIST);
        return json(env, req, {
            ok: true, items: items, count: items.length, max: MAX_ITEMS,
            limits: { maxText: MAX_TEXT, maxFile: MAX_FILE, ttls: ALLOWED_TTL }
        });
    }

    /* 등록 */
    if (path === '/items' && method === 'POST') {
        const listed = await env.DROP_KV.list({ prefix: 'item:', limit: 300 });
        const now = Date.now();
        let live = 0;
        for (const k of listed.keys) {
            const m = await env.DROP_KV.get(k.name, 'json');
            if (m && m.expires > now) live++;
        }
        if (live >= MAX_ITEMS) return bad(env, req, 'full', 409, { max: MAX_ITEMS });

        const ctype = (req.headers.get('Content-Type') || '').toLowerCase();

        /* 파일 업로드 */
        if (ctype.indexOf('multipart/form-data') >= 0) {
            let form;
            try { form = await req.formData(); } catch (e) { return bad(env, req, 'bad_form', 400); }
            const file = form.get('file');
            if (!file || typeof file === 'string') return bad(env, req, 'file_required', 400);
            const size = Number(file.size || 0);
            if (!size) return bad(env, req, 'file_empty', 400);
            if (size > MAX_FILE) return bad(env, req, 'file_too_large', 413, { maxFile: MAX_FILE });
            const ttl = normTtl(form.get('ttl'));
            const id = newId();
            const name = cleanName(file.name);
            const mime = String(file.type || 'application/octet-stream').slice(0, 120);
            const buf = await file.arrayBuffer();
            const meta = metaOf(id, ttl, { kind: 'file', name: name, size: size, mime: mime });
            await env.DROP_KV.put('file:' + id, buf, { expirationTtl: ttl });
            await env.DROP_KV.put('item:' + id, JSON.stringify(meta), { expirationTtl: ttl });
            return json(env, req, { ok: true, item: meta }, 201);
        }

        /* 텍스트·링크 */
        const body = await readJsonBody(req);
        if (!body) return bad(env, req, 'bad_json', 400);
        const text = String(body.text || '').replace(/\r\n/g, '\n').trim();
        if (!text) return bad(env, req, 'text_required', 400);
        if (text.length > MAX_TEXT) return bad(env, req, 'text_too_long', 413, { maxText: MAX_TEXT });
        const ttl = normTtl(body.ttl);
        const id = newId();
        const meta = metaOf(id, ttl, { kind: 'text', text: text, url: asUrl(text) });
        await env.DROP_KV.put('item:' + id, JSON.stringify(meta), { expirationTtl: ttl });
        return json(env, req, { ok: true, item: meta }, 201);
    }

    /* 파일 내려받기 */
    const fileMatch = path.match(/^\/items\/([a-z0-9]{6,24})\/file$/);
    if (fileMatch && (method === 'GET' || method === 'HEAD')) {
        const id = fileMatch[1];
        const meta = await env.DROP_KV.get('item:' + id, 'json');
        if (!meta || meta.kind !== 'file') return bad(env, req, 'not_found', 404);
        if (typeof meta.expires === 'number' && meta.expires <= Date.now()) return bad(env, req, 'expired', 410);
        const buf = await env.DROP_KV.get('file:' + id, 'arrayBuffer');
        if (!buf) return bad(env, req, 'not_found', 404);
        /* 헤더에는 ASCII 만 넣을 수 있다 — 한글 이름은 filename*=UTF-8'' 로 보낸다 */
        const asciiName = String(meta.name || 'file').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file';
        const utf8Name = encodeURIComponent(meta.name || 'file').replace(/['()*]/g, function (c) {
            return '%' + c.charCodeAt(0).toString(16).toUpperCase();
        });
        const headers = Object.assign({
            'Content-Type': meta.mime || 'application/octet-stream',
            'Content-Length': String(buf.byteLength || buf.length || meta.size || 0),
            'Content-Disposition': 'attachment; filename="' + asciiName + '"; filename*=UTF-8\'\'' + utf8Name,
            'Cache-Control': 'no-store'
        }, cors(env, req));
        return new Response(method === 'HEAD' ? null : buf, { status: 200, headers: headers });
    }

    /* 즉시 삭제 */
    const delMatch = path.match(/^\/items\/([a-z0-9]{6,24})$/);
    if (delMatch && method === 'DELETE') {
        const id = delMatch[1];
        await env.DROP_KV.delete('item:' + id);
        await env.DROP_KV.delete('file:' + id);
        return json(env, req, { ok: true, deleted: id });
    }

    return bad(env, req, 'not_found', 404);
}

export default {
    async fetch(request, env) {
        try {
            return await handle(request, env);
        } catch (e) {
            return bad(env, request, 'server_error', 500);
        }
    }
};
