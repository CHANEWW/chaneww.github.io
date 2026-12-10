/**
 * svl-analytics — Science Virtual LAB 국가별 접속 통계 Worker
 * ------------------------------------------------------------------
 *  · GET  /ping          상태 확인
 *  · POST /hit           접속 1회 기록 (sendBeacon / fetch, GET 쿼리도 허용)
 *  · GET  /stats         대시보드(dashboard/) 위젯용 집계 JSON
 *  · POST /admin/reset   (X-Analytics-Key 필요) 누적 통계 비우기
 *
 * 저장 원칙
 *  · 방문자 IP·쿠키·브라우저 지문은 저장하지 않는다.
 *    국가 코드(request.cf.country)·경로·페이지 제목·기기 종류만 남긴다.
 *  · 하루 1개의 KV 키(`day:YYYY-MM-DD`, KST)만 갱신 → 접속 1회당 KV 쓰기 1회.
 *  · 무료 KV 한도(쓰기 1,000/일) 안에서 하루 약 900접속까지 기록된다.
 *
 * 바인딩
 *  · ANALYTICS_KV   (KV namespace)
 *  · ADMIN_KEY       (Secret, 선택) — 넣지 않으면 /admin/reset 는 403
 */

const SERVICE = 'svl-analytics';
const VERSION = 2;
const KST_OFFSET = 9 * 3600 * 1000;
const KEEP_RECENT = 150;       // 하루 동안 보관하는 접속 로그 수
const RETURN_RECENT = 30;      // 요약(/stats)으로 돌려주는 최근 접속 로그 수

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,X-Analytics-Key',
  'Access-Control-Max-Age': '86400',
};

const COUNTRY = {
  KR: '대한민국', US: '미국', JP: '일본', CN: '중국', TW: '대만', HK: '홍콩',
  SG: '싱가포르', VN: '베트남', TH: '태국', PH: '필리핀', ID: '인도네시아', MY: '말레이시아',
  IN: '인도', PK: '파키스탄', BD: '방글라데시', LK: '스리랑카', NP: '네팔',
  KH: '캄보디아', LA: '라오스', MM: '미얀마', BN: '브루나이', MO: '마카오', MN: '몽골',
  KZ: '카자흐스탄', UZ: '우즈베키스탄', KG: '키르기스스탄', TJ: '타지키스탄', TM: '투르크메니스탄',
  AU: '호주', NZ: '뉴질랜드', GB: '영국', IE: '아일랜드', FR: '프랑스', DE: '독일',
  NL: '네덜란드', BE: '벨기에', CH: '스위스', AT: '오스트리아', ES: '스페인', PT: '포르투갈',
  IT: '이탈리아', GR: '그리스', PL: '폴란드', CZ: '체코', SK: '슬로바키아', HU: '헝가리',
  RO: '루마니아', BG: '불가리아', HR: '크로아티아', SI: '슬로베니아', RS: '세르비아',
  SE: '스웨덴', NO: '노르웨이', DK: '덴마크', FI: '핀란드', IS: '아이슬란드',
  EE: '에스토니아', LV: '라트비아', LT: '리투아니아', LU: '룩셈부르크', MT: '몰타', CY: '키프로스',
  RU: '러시아', UA: '우크라이나', BY: '벨라루스', TR: '튀르키예',
  AE: '아랍에미리트', SA: '사우디아라비아', QA: '카타르', KW: '쿠웨이트', JO: '요르단',
  IL: '이스라엘', IR: '이란', IQ: '이라크', EG: '이집트', MA: '모로코', DZ: '알제리',
  NG: '나이지리아', GH: '가나', KE: '케냐', TZ: '탄자니아', ET: '에티오피아',
  ZA: '남아프리카공화국', BR: '브라질', AR: '아르헨티나', CL: '칠레', MX: '멕시코',
  CO: '콜롬비아', PE: '페루', EC: '에콰도르', VE: '베네수엘라', UY: '우루과이', PY: '파라과이',
  CA: '캐나다', T1: '토르 네트워크', XX: '알 수 없음',
};

const BOT_RE = /(bot|crawler|spider|slurp|bingpreview|headless|phantom|python-requests|python-urllib|curl\/|wget|libwww|httpclient|monitor|uptime|pingdom|facebookexternalhit|whatsapp|telegrambot|preview|scrapy|axios\/)/i;
const MOBILE_RE = /(mobi|android|iphone|ipod|windows phone|blackberry|opera mini)/i;
const TABLET_RE = /(ipad|tablet|playbook|silk|kindle)/i;

// 인스턴스 메모리 안에서만 쓰는 짧은 레이트리밋 (KV·로그에 남기지 않음)
const HITS = new Map();
const RATE_WINDOW = 60 * 1000;
const RATE_MAX = 15;

function kstParts(ms) {
  const d = new Date(ms + KST_OFFSET);
  const p2 = (n) => String(n).padStart(2, '0');
  return {
    date: d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()),
    time: p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()),
    label: d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()) + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()),
  };
}

function flagOf(cc) {
  if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
  return String.fromCodePoint(0x1F1E6 + cc.charCodeAt(0) - 65, 0x1F1E6 + cc.charCodeAt(1) - 65);
}

function nameOf(cc) {
  return COUNTRY[cc] || cc;
}

function deviceOf(ua) {
  if (TABLET_RE.test(ua)) return 'tablet';
  if (MOBILE_RE.test(ua)) return 'mobile';
  return 'desktop';
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...extra },
  });
}

function cleanPath(raw) {
  let p = String(raw || '').trim();
  if (!p) return '';
  try { if (/^https?:\/\//i.test(p)) p = new URL(p).pathname; } catch (e) { /* 무시 */ }
  if (!p.startsWith('/')) p = '/' + p;
  p = p.split('#')[0].split('?')[0];
  if (p.length > 200) p = p.slice(0, 200);
  return p;
}

function isExcluded(p) {
  return /^\/(dashboard|start|desk|docs|picklaude)(\/|$)/.test(p) || p === '/' && false;
}

function hashIp(ip, salt) {
  // IP 원문은 저장하지 않는다. 레이트리밋 용도로만 쓰는 짧은 해시.
  let h = 2166136261;
  const s = ip + '|' + salt;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

async function readDay(env, date) {
  try {
    const raw = await env.ANALYTICS_KV.get('day:' + date, 'json');
    if (raw && typeof raw === 'object') {
      return {
        n: Number(raw.n) || 0,
        c: raw.c && typeof raw.c === 'object' ? raw.c : {},
        p: raw.p && typeof raw.p === 'object' ? raw.p : {},
        pt: raw.pt && typeof raw.pt === 'object' ? raw.pt : {},
        t: raw.t && typeof raw.t === 'object' ? raw.t : {},
        r: Array.isArray(raw.r) ? raw.r : [],
      };
    }
  } catch (e) { /* 새 날 */ }
  return { n: 0, c: {}, p: {}, pt: {}, t: {}, r: [] };
}

async function handleHit(request, env, url) {
  const ua = request.headers.get('user-agent') || '';
  if (!ua || BOT_RE.test(ua)) return json({ ok: true, skipped: 'bot' });

  // 레이트리밋 (인스턴스 메모리, IP 원문 보관 안 함)
  const ip = request.headers.get('cf-connecting-ip') || '';
  if (ip) {
    const salt = Math.floor(Date.now() / RATE_WINDOW);
    const key = hashIp(ip, salt);
    const cur = HITS.get(key) || 0;
    if (cur >= RATE_MAX) return json({ ok: true, skipped: 'rate' });
    HITS.set(key, cur + 1);
    if (HITS.size > 4000) HITS.clear();
  }

  let body = {};
  if (request.method === 'POST') {
    try {
      const text = (await request.text()).slice(0, 800);
      if (text) body = JSON.parse(text);
    } catch (e) { body = {}; }
  }

  const path = cleanPath(body.p || body.path || url.searchParams.get('p') || url.searchParams.get('path'));
  if (!path || isExcluded(path)) return json({ ok: true, skipped: 'path' });

  let cc = String(request.cf?.country || '').toUpperCase().slice(0, 2) || 'XX';
  // 테스트용 국가 지정은 관리 키가 있을 때만 인정한다.
  const admin = env.ADMIN_KEY && request.headers.get('x-analytics-key') === env.ADMIN_KEY;
  if (admin && /^[A-Z]{2}$/.test(String(body.country || '').toUpperCase())) {
    cc = String(body.country).toUpperCase();
  }

  const title = String(body.t || body.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const dv = deviceOf(ua);
  const now = Date.now();
  const kst = kstParts(now);

  // KV 쓰기 1회: 오늘 키를 읽어 더하고 다시 쓴다.
  const day = await readDay(env, kst.date);
  day.n += 1;
  day.c[cc] = (day.c[cc] || 0) + 1;
  day.p[path] = (day.p[path] || 0) + 1;
  if (title) day.pt[path] = title;
  day.t[dv] = (day.t[dv] || 0) + 1;
  day.r.unshift({ t: kst.time, cc, p: path, ti: title, dv });
  if (day.r.length > KEEP_RECENT) day.r.length = KEEP_RECENT;

  await env.ANALYTICS_KV.put('day:' + kst.date, JSON.stringify(day), { expirationTtl: 60 * 60 * 24 * 400 });

  return json({ ok: true, cc, device: dv });
}

async function listDayKeys(env) {
  let keys = [];
  let cursor;
  do {
    const page = await env.ANALYTICS_KV.list({ prefix: 'day:', cursor, limit: 1000 });
    keys = keys.concat(page.keys.map((k) => k.name));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor && keys.length < 400);
  keys.sort();
  if (keys.length > 400) keys = keys.slice(-400);
  return keys;
}

async function handleStats(env, dateParam) {
  const now = Date.now();
  const today = kstParts(now);
  const pct = (v, base) => (base > 0 ? Math.round((v / base) * 1000) / 10 : 0);

  const keys = await listDayKeys(env);
  const days = keys.map((k) => k.slice(4));

  if (dateParam) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return json({ ok: false, error: 'invalid_date' }, 400);
    }
    const dayData = await readDay(env, dateParam);
    const dayTotal = dayData.n || 0;
    const countries = Object.entries(dayData.c)
      .sort((a, b) => b[1] - a[1])
      .map(([cc, n]) => ({ code: cc, name: nameOf(cc), flag: flagOf(cc), count: n, pct: pct(n, dayTotal) }));
    const pages = Object.entries(dayData.p)
      .sort((a, b) => b[1] - a[1])
      .map(([p, n]) => ({ path: p, title: dayData.pt[p] || '', count: n, pct: pct(n, dayTotal) }));
    const recent = dayData.r.map((item) => ({ ...item, name: nameOf(item.cc), flag: flagOf(item.cc) }));
    const devices = { mobile: 0, tablet: 0, desktop: 0 };
    for (const [k, v] of Object.entries(dayData.t || {})) if (k in devices) devices[k] += Number(v) || 0;

    return json({
      ok: true,
      service: SERVICE,
      version: VERSION,
      kst: today.label,
      date: dateParam,
      count: dayTotal,
      countries,
      pages,
      devices,
      recent,
      days,
    });
  }

  const yesterday = kstParts(now - 24 * 3600 * 1000);
  const todayData = await readDay(env, today.date);
  const yData = yesterday.date === today.date ? null : await readDay(env, yesterday.date);

  const totals = { n: 0, c: {}, p: {}, pt: {} };
  totals.c = { ...todayData.c };
  totals.p = { ...todayData.p };
  totals.pt = { ...todayData.pt };
  totals.n = todayData.n;

  const others = keys.filter((k) => k !== 'day:' + today.date);
  const BATCH = 40;
  for (let i = 0; i < others.length; i += BATCH) {
    const chunk = others.slice(i, i + BATCH);
    const vals = await Promise.all(chunk.map((k) => env.ANALYTICS_KV.get(k, 'json').catch(() => null)));
    vals.forEach((d) => {
      if (!d || typeof d !== 'object') return;
      totals.n += Number(d.n) || 0;
      for (const [k2, v] of Object.entries(d.c || {})) totals.c[k2] = (totals.c[k2] || 0) + (Number(v) || 0);
      for (const [k2, v] of Object.entries(d.p || {})) totals.p[k2] = (totals.p[k2] || 0) + (Number(v) || 0);
      for (const [k2, v] of Object.entries(d.pt || {})) if (!totals.pt[k2]) totals.pt[k2] = v;
    });
  }

  const todayTotal = todayData.n || 0;
  const allTotal = totals.n || 0;

  const todayCountries = Object.entries(todayData.c)
    .sort((a, b) => b[1] - a[1])
    .map(([cc, n]) => ({ code: cc, name: nameOf(cc), flag: flagOf(cc), count: n, pct: pct(n, todayTotal) }));

  const countries = Object.entries(totals.c)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50)
    .map(([cc, n]) => ({ code: cc, name: nameOf(cc), flag: flagOf(cc), count: n, pct: pct(n, allTotal) }));

  const pages = Object.entries(totals.p)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([p, n]) => ({ path: p, title: totals.pt[p] || '', count: n, pct: pct(n, allTotal) }));

  const recent = [];
  for (const item of todayData.r) {
    recent.push({ ...item, name: nameOf(item.cc), flag: flagOf(item.cc) });
    if (recent.length >= RETURN_RECENT) break;
  }
  if (recent.length < 12 && yData) {
    for (const item of yData.r) {
      recent.push({ ...item, name: nameOf(item.cc), flag: flagOf(item.cc), prev: true });
      if (recent.length >= RETURN_RECENT) break;
    }
  }

  const devices = { mobile: 0, tablet: 0, desktop: 0 };
  for (const [k, v] of Object.entries(todayData.t || {})) if (k in devices) devices[k] += Number(v) || 0;

  return json({
    ok: true,
    service: SERVICE,
    version: VERSION,
    kst: today.label,
    today: { count: todayTotal, countries: todayCountries, devices },
    total: { count: allTotal, days: keys.length },
    days,
    countries,
    pages,
    recent,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    try {
      if (path === '/' || path === '/ping') {
        let kv = false;
        try { await env.ANALYTICS_KV.get('__ping'); kv = true; } catch (e) { kv = false; }
        return json({ ok: true, service: SERVICE, version: VERSION, bindings: { kv, admin: !!env.ADMIN_KEY } });
      }
      if (path === '/hit' && (request.method === 'POST' || request.method === 'GET')) {
        return await handleHit(request, env, url);
      }
      if (path === '/stats' && request.method === 'GET') {
        return await handleStats(env, url.searchParams.get('date') || '');
      }
      if (path === '/admin/reset' && request.method === 'POST') {
        if (!env.ADMIN_KEY) return json({ ok: false, error: 'no_admin_key' }, 403);
        if (request.headers.get('x-analytics-key') !== env.ADMIN_KEY) return json({ ok: false, error: 'forbidden' }, 403);
        let keys = [];
        let cursor;
        do {
          const page = await env.ANALYTICS_KV.list({ prefix: 'day:', cursor, limit: 1000 });
          keys = keys.concat(page.keys.map((k) => k.name));
          cursor = page.list_complete ? null : page.cursor;
        } while (cursor);
        for (const k of keys) await env.ANALYTICS_KV.delete(k);
        return json({ ok: true, deleted: keys.length });
      }
      return json({ ok: false, error: 'not_found' }, 404);
    } catch (err) {
      return json({ ok: false, error: String(err && err.message || err) }, 500);
    }
  },
};
