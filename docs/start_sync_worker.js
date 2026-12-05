/* ============================================================================
   svl-start-sync — 「오늘의 관제실」(start/) 상태 동기화 Worker
   ----------------------------------------------------------------------------
   화면: https://chaneww.github.io/start/
   카드 배치·오늘의 쪽지·D-Day·자유 메모장·내 링크 모음을 KV 한 칸에 저장해
   여러 기기(맥북·아이폰·학교 PC)에서 같은 화면을 보게 합니다.

   ■ 바인딩
       START_KV   KV namespace  (예: svl-start-sync-kv)
     Secret
       START_PIN  = 4자리 이상 PIN   (없으면 /auth 는 503)
       ALLOW_ORIGIN (선택) = https://chaneww.github.io

   ■ 엔드포인트
     GET  /ping              상태 확인
     POST /auth  {pin}       PIN 확인 → {token}  (실패 10회/10분 제한)
     GET  /state             저장된 상태 읽기  (헤더 X-Start-Token)
     PUT  /state             상태 통째로 저장 (헤더 X-Start-Token, 마지막 저장이 이김)

   ■ 토큰 = SHA-256("svl-start:" + PIN). PIN 평문은 HTML/JS/저장소 어디에도 없습니다.
   ========================================================================== */

const SERVICE = 'svl-start-sync';
const DEFAULT_ORIGIN = 'https://chaneww.github.io';
const MAX_BYTES = 256 * 1024;
const FAIL_LIMIT = 10;
const FAIL_WINDOW = 600;
const KV_KEY = 'state:v1';
const TYPES = ['hero', 'health', 'quick', 'log', 'todo', 'timer', 'calendar', 'dday', 'note', 'links'];

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function tokenFor(pin) {
  return sha256Hex('svl-start:' + pin);
}

function safeEq(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function sanitizeState(s) {
  if (!s || typeof s !== 'object') return null;
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const widgets = (Array.isArray(s.widgets) ? s.widgets : []).slice(0, 40).map((w) => {
    if (!w || !TYPES.includes(w.type)) return null;
    const span = Math.min(4, Math.max(1, parseInt(w.span, 10) || 1));
    const out = { id: str(w.id || w.type, 40), type: w.type, span, cfg: {} };
    if (w.type === 'note') out.cfg.text = str(w.cfg && w.cfg.text, 4000);
    if (w.type === 'links') {
      const items = Array.isArray(w.cfg && w.cfg.items) ? w.cfg.items : [];
      out.cfg.items = items.slice(0, 20)
        .map((it) => ({ n: str(it && it.n, 30), u: str(it && it.u, 300) }))
        .filter((i) => /^https?:\/\//i.test(i.u));
    }
    return out;
  }).filter(Boolean);
  const todos = (Array.isArray(s.todos) ? s.todos : []).slice(0, 60)
    .map((t) => ({ id: str(t && t.id, 40), text: str(t && t.text, 80), done: !!(t && t.done) }))
    .filter((t) => t.text);
  // 달력 일정 (예전 D-Day 목록은 일정으로 옮겨 받습니다)
  const src = Array.isArray(s.events) ? s.events : (Array.isArray(s.ddays) ? s.ddays : []);
  const events = src.slice(0, 400)
    .map((e) => ({ id: str(e && e.id, 40), date: str(e && e.date, 10), title: str(e && e.title, 60), memo: str(e && e.memo, 1000) }))
    .filter((e) => e.title && /^\d{4}-\d{2}-\d{2}$/.test(e.date));
  return { updatedAt: Number(s.updatedAt) || 0, widgets, todos, events };
}

export default {
  async fetch(request, env) {
    const origin = env.ALLOW_ORIGIN || DEFAULT_ORIGIN;
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,PUT,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-Start-Token',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), {
      status,
      headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!env.START_KV) return reply({ error: 'kv_missing' }, 500);

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (path === '/ping' && request.method === 'GET') {
        return reply({ ok: true, service: SERVICE, version: 1, pinSet: !!env.START_PIN });
      }

      if (path === '/auth' && request.method === 'POST') {
        if (!env.START_PIN) return reply({ error: 'pin_unset' }, 503);
        const ip = request.headers.get('CF-Connecting-IP') || 'anon';
        const failKey = 'fail:' + ip;
        const fails = Number(await env.START_KV.get(failKey)) || 0;
        if (fails >= FAIL_LIMIT) return reply({ error: 'locked' }, 429);
        let pin = '';
        try { pin = String((await request.json()).pin || '').trim(); } catch (e) { pin = ''; }
        if (pin && safeEq(pin, env.START_PIN)) {
          await env.START_KV.delete(failKey);
          return reply({ token: await tokenFor(env.START_PIN) });
        }
        await env.START_KV.put(failKey, String(fails + 1), { expirationTtl: FAIL_WINDOW });
        return reply({ error: 'wrong_pin' }, 401);
      }

      if (path === '/state') {
        if (!env.START_PIN) return reply({ error: 'pin_unset' }, 503);
        const token = request.headers.get('X-Start-Token') || '';
        if (!safeEq(token, await tokenFor(env.START_PIN))) return reply({ error: 'unauthorized' }, 401);

        if (request.method === 'GET') {
          const raw = await env.START_KV.get(KV_KEY);
          return reply({ state: raw ? JSON.parse(raw) : null });
        }
        if (request.method === 'PUT') {
          const text = await request.text();
          if (text.length > MAX_BYTES) return reply({ error: 'too_large' }, 413);
          let body;
          try { body = JSON.parse(text); } catch (e) { return reply({ error: 'bad_json' }, 400); }
          const clean = sanitizeState(body);
          if (!clean) return reply({ error: 'bad_body' }, 400);
          await env.START_KV.put(KV_KEY, JSON.stringify(clean));
          return reply({ ok: true, updatedAt: clean.updatedAt });
        }
        return reply({ error: 'method_not_allowed' }, 405);
      }

      return reply({ error: 'not_found' }, 404);
    } catch (e) {
      return reply({ error: 'server' }, 500);
    }
  },
};
