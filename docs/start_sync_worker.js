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
     GET  /school-calendar?year=2026  학교 학사일정 · 공휴일 (공개, 연도별 캐시)
                                     · HOLIDAY_KEY가 없으면 date.nager.at 무료 공휴일 API로 대체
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
    const rows = Math.min(8, Math.max(1, parseInt(w.rows, 10) || 3));
    const out = { id: str(w.id || w.type, 40), type: w.type, span, rows, cfg: {} };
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

/* ── 학교 학사일정 (나이스 오픈API) · 공휴일 (공공데이터포털 특일정보) ──
   - 비밀: NEIS_KEY (나이스 인증키), HOLIDAY_KEY (공공데이터포털 특일정보 일반 인증키, 디코딩 키)
   - 학교 코드는 이름·주소로 자동 조회 후 KV에 저장합니다.
   - 결과는 연도별로 12시간 KV에 캐시해 모든 기기가 같은 내용을 봅니다. */
const SCHOOL = { name: '문산중학교', region: '경상남도', town: '진주' };

// 나이스 오픈API는 'Accept: application/json' 헤더가 붙으면 HTTP 500을 돌려줍니다.
// (2026-11-23 실측) 그래서 Accept 헤더 없이 호출합니다.
async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
const isoDate = (ymd) => String(ymd).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');

async function schoolCode(env) {
  const saved = await env.START_KV.get('school:code', 'json');
  if (saved) return saved;
  const url = 'https://open.neis.go.kr/hub/schoolInfo?KEY=' + encodeURIComponent(env.NEIS_KEY)
    + '&Type=json&pIndex=1&pSize=30&SCHUL_NM=' + encodeURIComponent(SCHOOL.name);
  const j = await fetchJSON(url);
  const rows = (j && j.schoolInfo && j.schoolInfo[1] && j.schoolInfo[1].row) || [];
  const hit = rows.find((r) => r.SCHUL_NM === SCHOOL.name
    && String(r.ORG_RDNMA || '').includes(SCHOOL.town)
    && String(r.ATPT_OFCDC_SC_NM || '').includes(SCHOOL.region));
  if (!hit) return null;
  const code = { office: hit.ATPT_OFCDC_SC_CODE, school: hit.SD_SCHUL_CODE };
  await env.START_KV.put('school:code', JSON.stringify(code));
  return code;
}

async function schoolEvents(env, code, year) {
  const url = 'https://open.neis.go.kr/hub/SchoolSchedule?KEY=' + encodeURIComponent(env.NEIS_KEY)
    + '&Type=json&pIndex=1&pSize=400&ATPT_OFCDC_SC_CODE=' + encodeURIComponent(code.office)
    + '&SD_SCHUL_CODE=' + encodeURIComponent(code.school)
    + '&AA_FROM_YMD=' + year + '0101&AA_TO_YMD=' + year + '1231';
  const j = await fetchJSON(url);
  const rows = (j && j.SchoolSchedule && j.SchoolSchedule[1] && j.SchoolSchedule[1].row) || [];
  return rows.map((r, i) => ({
    id: 'sch-' + r.AA_YMD + '-' + i,
    date: isoDate(r.AA_YMD),
    title: String(r.EVENT_NM || '').slice(0, 60),
    kind: 'school',
  })).filter((e) => e.title && /^\d{4}-\d{2}-\d{2}$/.test(e.date));
}

async function holidays(env, year) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    const url = 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo'
      + '?ServiceKey=' + encodeURIComponent(env.HOLIDAY_KEY)
      + '&solYear=' + year + '&solMonth=' + mm + '&_type=json&numOfRows=50';
    const j = await fetchJSON(url);
    let items = j && j.response && j.response.body && j.response.body.items;
    items = items && items.item;
    if (!items) continue;
    if (!Array.isArray(items)) items = [items];
    for (const it of items) {
      if (String(it.isHoliday) !== 'Y') continue;
      out.push({
        id: 'hol-' + it.locdate,
        date: isoDate(String(it.locdate)),
        title: String(it.dateName || '공휴일').slice(0, 60),
        kind: 'holiday',
      });
    }
  }
  return out;
}

/* 공휴일 대체(fallback): 무료·무인증 date.nager.at.
   HOLIDAY_KEY가 없어도 달력에 공휴일이 보이게 합니다.
   다만 휴일이 아닌 근로자의 날·제헌절이 섞여 오므로 걸러 냅니다. */
const HOLIDAY_SKIP = ['노동절', '근로자의 날', '제헌절'];

async function holidaysFallback(year) {
  const j = await fetchJSON('https://date.nager.at/api/v3/PublicHolidays/' + year + '/KR');
  if (!Array.isArray(j)) throw new Error('bad_holiday_json');
  return j
    .filter((h) => h && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date)))
    .filter((h) => !HOLIDAY_SKIP.some((k) => String(h.localName || h.name || '').includes(k)))
    .map((h) => ({
      id: 'hol-' + String(h.date).replace(/-/g, ''),
      date: String(h.date),
      title: String(h.localName || h.name || '공휴일').slice(0, 60),
      kind: 'holiday',
    }));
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

      if (path === '/school-calendar' && request.method === 'GET') {
        const year = String(url.searchParams.get('year') || new Date().getFullYear());
        if (!/^\d{4}$/.test(year)) return reply({ error: 'bad_year' }, 400);
        const cacheKey = 'cal:v2:' + year; // v2: Accept 헤더 버그로 만들어진 예전 캐시는 건너뜁니다
        const cached = await env.START_KV.get(cacheKey, 'json');
        if (cached) return reply(cached);
        const out = { year: Number(year), events: [], notes: [] };
        if (env.NEIS_KEY) {
          try {
            const code = await schoolCode(env);
            if (code) out.events.push(...(await schoolEvents(env, code, year)));
            else out.notes.push('school_not_found');
          } catch (e) { out.notes.push('neis_error'); }
        } else {
          out.notes.push('neis_key_unset');
        }
        if (env.HOLIDAY_KEY) {
          try { out.events.push(...(await holidays(env, year))); }
          catch (e) { out.notes.push('holiday_error'); }
        } else {
          try { out.events.push(...(await holidaysFallback(year))); }
          catch (e) { out.notes.push('holiday_key_unset'); }
        }
        if (out.events.length) {
          await env.START_KV.put(cacheKey, JSON.stringify(out), { expirationTtl: 60 * 60 * 12 });
        }
        return reply(out);
      }

      return reply({ error: 'not_found' }, 404);
    } catch (e) {
      return reply({ error: 'server' }, 500);
    }
  },
};
