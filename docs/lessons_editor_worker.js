/* ============================================================================
   Science Virtual LAB — 수업 슬라이드 편집 저장 Worker (svl-lessons-editor)
   ----------------------------------------------------------------------------
   class/lessons/slide_editor.js 의 서버 쪽입니다.
   교사가 집에서 고친 슬라이드를 저장해 두면, 교실 PC에서 슬라이드를 열 때
   최신본을 자동으로 받아 갑니다.

   ■ 저장 구조 (Cloudflare Workers KV)
       바인딩 이름  LESSONS  (KV namespace)
       deck:<이름>       현재본  { rev, ts, data }
       bak:<이름>:<rev>  이전본  (최근 8개 보관 · 수동 복구용)

   ■ 환경 변수
       LESSON_PIN_CODE (Secret) 수업 편집 전용 PIN 4자리. 업무 탭 PIN 과 다르게 설정.
                              (예전 PIN_CODE 는 더 이상 쓰지 않습니다.)
       ALLOW_ORIGIN  (선택)    쉼표로 구분한 허용 출처.
                               기본값: https://chaneww.github.io,http://localhost:8000,http://127.0.0.1:8000

   ■ 엔드포인트
       GET  /health  ·  GET /?ping=1
              → { ok, service, version }
       GET  /?auth=1          헤더 X-Pin
              → 200 { ok:true } · 401 (PIN 불일치) · 429 (잠금, retry_after 초) · 503 (LESSON_PIN_CODE 미설정)
       GET  /?deck=<이름>
              → { ok:true, rev, ts, data }   (저장 전이면 rev:0, data:null)
       GET  /?deck=<이름>&versions=1
              → { ok:true, versions:[{rev, ts}] }
       GET  /?deck=<이름>&rev=<rev>
              → 이전본 하나
       PUT  /?deck=<이름>     헤더 X-Pin  body { rev, data }
              → { ok:true, rev, ts, prevRev }
       DELETE /?deck=<이름>   헤더 X-Pin
              → { ok:true, cleared:true }

   ■ 보안
       · 쓰기(DELETE 포함)는 반드시 X-Pin 검증을 통과해야 합니다.
       · 읽기는 공개입니다. 슬라이드 본문은 이미 공개 페이지에 있는 내용이고,
         비밀번호·학생 정보는 담기지 않습니다(PIN 은 여기에 저장하지 않음).
       · PIN 은 상수 시간 비교, 실패 시 250ms 지연.
       · body 는 512KB 까지.
   ========================================================================== */

const SERVICE = 'svl-lessons-editor';
const VERSION = '1.1.0';
const MAX_BODY = 512 * 1024;
const KEEP_BACKUPS = 8;
const DEFAULT_ORIGINS = 'https://chaneww.github.io,http://localhost:8000,http://127.0.0.1:8000';

function corsHeaders(env, req) {
  const allowed = String((env && env.ALLOW_ORIGIN) || DEFAULT_ORIGINS)
    .split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get('Origin') || '';
  const pass = allowed.indexOf(origin) >= 0 || allowed.indexOf('*') >= 0;
  const h = {
    'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Pin',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
  if (pass && origin) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {})
  });
}

/* ---------- 수업 편집 전용 PIN + 잘못된 입력 횟수 제한 ----------
   · PIN 은 LESSON_PIN_CODE (Secret) 만 사용합니다. 업무 탭 PIN_CODE 와 분리.
   · IP 하나가 5번 틀리면 15분 잠금 (lock:ip:<ip>).
   · 전체 합계가 1시간에 40번 틀리면 30분 전체 잠금 (lock:global).
     다른 IP 로 여러 번 시도하는 것을 막기 위한 장치이며, 공격 시 교사도 잠시 못 들어갈 수 있습니다.
   · KV 는 원자적이지 않아 아주 짧은 동시 요청은 횟수가 조금 적게 셀 수 있습니다. */
const LOCK_IP = { max: 5, windowSec: 900 };
const LOCK_GLOBAL = { max: 40, windowSec: 3600, lockSec: 1800 };

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

async function readJSON(kv, name) {
  try { return (await kv.get(name, 'json')) || null; } catch (e) { return null; }
}

async function lockedForSec(kv, ip) {
  const now = Date.now();
  const g = await readJSON(kv, 'lock:global');
  if (g && g.until > now) return Math.ceil((g.until - now) / 1000);
  const p = await readJSON(kv, 'lock:ip:' + ip);
  if (p && p.until > now) return Math.ceil((p.until - now) / 1000);
  return 0;
}

async function recordFail(kv, ip) {
  const now = Date.now();
  let p = (await readJSON(kv, 'fail:ip:' + ip)) || { n: 0, start: now };
  if (now - p.start > LOCK_IP.windowSec * 1000) p = { n: 0, start: now };
  p.n += 1;
  if (p.n >= LOCK_IP.max) {
    await kv.put('lock:ip:' + ip, JSON.stringify({ until: now + LOCK_IP.windowSec * 1000 }), { expirationTtl: LOCK_IP.windowSec + 60 });
    await kv.delete('fail:ip:' + ip);
  } else {
    await kv.put('fail:ip:' + ip, JSON.stringify(p), { expirationTtl: LOCK_IP.windowSec + 60 });
  }

  let g = (await readJSON(kv, 'fail:global')) || { n: 0, start: now };
  if (now - g.start > LOCK_GLOBAL.windowSec * 1000) g = { n: 0, start: now };
  g.n += 1;
  if (g.n >= LOCK_GLOBAL.max) {
    await kv.put('lock:global', JSON.stringify({ until: now + LOCK_GLOBAL.lockSec * 1000 }), { expirationTtl: LOCK_GLOBAL.lockSec + 60 });
    await kv.delete('fail:global');
  } else {
    await kv.put('fail:global', JSON.stringify(g), { expirationTtl: LOCK_GLOBAL.windowSec + 60 });
  }
}

/* PIN 확인. 통과하면 null, 막히면 응답을 돌려줍니다. */
async function requirePin(request, env, kv, cors) {
  if (!(env.LESSON_PIN_CODE && String(env.LESSON_PIN_CODE).length)) {
    return json({ ok: false, error: 'pin_not_set' }, 503, cors);
  }
  const ip = clientIp(request);
  const waitSec = await lockedForSec(kv, ip);
  if (waitSec) {
    return json({ ok: false, error: 'locked', retry_after: waitSec }, 429, Object.assign({ 'Retry-After': String(waitSec) }, cors));
  }
  const pin = request.headers.get('X-Pin') || '';
  if (!equalPin(pin, env.LESSON_PIN_CODE)) {
    await recordFail(kv, ip);
    await wait(250);
    return json({ ok: false, error: 'bad_pin' }, 401, cors);
  }
  await kv.delete('fail:ip:' + ip);
  return null;
}

function equalPin(a, b) {
  a = String(a || '');
  b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cleanDeck(v) {
  const s = String(v || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return s.length ? s.slice(0, 40) : '';
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(env, request);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/health' || url.searchParams.get('ping')) {
      return json({ ok: true, service: SERVICE, version: VERSION }, 200, cors);
    }

    const kv = env.LESSONS;
    if (!kv) return json({ ok: false, error: 'storage_not_bound' }, 503, cors);

    if (url.searchParams.get('auth')) {
      const denied = await requirePin(request, env, kv, cors);
      if (denied) return denied;
      return json({ ok: true, service: SERVICE }, 200, cors);
    }

    const deck = cleanDeck(url.searchParams.get('deck'));
    if (!deck) return json({ ok: false, error: 'deck_required' }, 400, cors);

    const key = 'deck:' + deck;

    /* ---------------- 읽기 (공개) ---------------- */
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (url.searchParams.get('versions')) {
        const list = await kv.list({ prefix: 'bak:' + deck + ':' });
        const versions = list.keys
          .map((k) => {
            const r = k.name.slice(('bak:' + deck + ':').length);
            return { rev: Number(r) || 0 };
          })
          .filter((v) => v.rev)
          .sort((a, b) => b.rev - a.rev);
        return json({ ok: true, versions }, 200, cors);
      }
      const wantRev = Number(url.searchParams.get('rev') || 0);
      if (wantRev) {
        const raw = await kv.get('bak:' + deck + ':' + wantRev, 'text');
        if (!raw) return json({ ok: false, error: 'not_found' }, 404, cors);
        const parsed = JSON.parse(raw);
        return json({ ok: true, rev: parsed.rev, ts: parsed.ts, data: parsed.data }, 200, cors);
      }
      const raw = await kv.get(key, 'text');
      if (!raw) return json({ ok: true, rev: 0, ts: 0, data: null }, 200, cors);
      const cur = JSON.parse(raw);
      return json({ ok: true, rev: cur.rev || 0, ts: cur.ts || 0, data: cur.data || null }, 200, cors);
    }

    /* ---------------- 쓰기 (PIN 필수) ---------------- */
    if (request.method === 'PUT' || request.method === 'POST' || request.method === 'DELETE') {
      const denied = await requirePin(request, env, kv, cors);
      if (denied) return denied;
    }

    if (request.method === 'DELETE') {
      const old = await kv.get(key, 'text');
      if (old) {
        try { await kv.put('bak:' + deck + ':' + Date.now(), old, { expirationTtl: 60 * 60 * 24 * 120 }); } catch (e) {}
      }
      await kv.delete(key);
      return json({ ok: true, cleared: true }, 200, cors);
    }

    if (request.method === 'PUT' || request.method === 'POST') {
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ ok: false, error: 'too_large' }, 413, cors);
      let body;
      try { body = JSON.parse(text); } catch (e) { return json({ ok: false, error: 'bad_json' }, 400, cors); }
      if (!body || typeof body !== 'object' || body.data == null) {
        return json({ ok: false, error: 'data_required' }, 400, cors);
      }
      let prevRev = 0;
      const old = await kv.get(key, 'text');
      if (old) {
        try { prevRev = (JSON.parse(old).rev) || 0; } catch (e) {}
        try {
          await kv.put('bak:' + deck + ':' + prevRev, old, { expirationTtl: 60 * 60 * 24 * 120 });
        } catch (e) {}
      }
      const rec = { rev: Number(body.rev) || Date.now(), ts: Date.now(), data: body.data };
      await kv.put(key, JSON.stringify(rec));
      trimBackups(kv, deck).catch(() => {});
      return json({ ok: true, rev: rec.rev, ts: rec.ts, prevRev }, 200, cors);
    }

    return json({ ok: false, error: 'method_not_allowed' }, 405, cors);
  }
};

async function trimBackups(kv, deck) {
  const prefix = 'bak:' + deck + ':';
  const list = await kv.list({ prefix });
  if (!list.keys || list.keys.length <= KEEP_BACKUPS) return;
  const items = list.keys
    .map((k) => ({ name: k.name, rev: Number(k.name.slice(prefix.length)) || 0 }))
    .sort((a, b) => a.rev - b.rev);
  const drop = items.slice(0, Math.max(0, items.length - KEEP_BACKUPS));
  for (const d of drop) await kv.delete(d.name);
}
