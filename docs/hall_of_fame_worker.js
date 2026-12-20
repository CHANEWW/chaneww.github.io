/* ============================================================================
   Science Virtual LAB — 🏆 게임 명예의 전당 Worker (svl-hall-of-fame)
   ----------------------------------------------------------------------------
   기존 구글 시트 + Apps Script 웹앱을 대신하는 서버입니다.
   labs/common/hall-of-fame.js 가 이 Worker 와 통신합니다(주소 상수만 교체).

   ■ 구성
     Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
     · 기록 하나뿐인 명예의 전당이므로 Durable Object 하나(idFromName('global'))에
       records 테이블로 모읍니다.

   ■ 요청 (JSON / JSONP 모두 지원 — 정적 GitHub Pages 에서 CORS 없이 읽기)
     GET  ?game=element_ninja            → 그 게임 TOP 10
     GET  ?game=all                      → 15개 게임 TOP 10 한 번에
     GET  ?action=ping                   → 연결 확인(게임 목록)
     POST {action:'register', game, nickname, score, note}
     GET  ?action=register&game=..&nickname=..&score=..&note=..   (JSONP 쓰기)
     GET  ?callback=<함수명>              → 위 응답을 JSONP 로 감싼다

   ■ 관리용 (X-Admin-Key 헤더 = Secret ADMIN_KEY)
     POST {action:'seed', records:[...]}  → 기존 기록을 모두 지우고 이관(1회)
     GET  ?action=export                  → 전체 기록(검증용)
     GET  ?action=stats                   → 게임별 건수

   ■ 정렬
     모든 게임 점수 높은 순(숫자가 클수록 좋은 기록). 동점이면 먼저 세운 기록이 위.
     시간 기록형은 좋은 쪽을 점수로 씁니다(방탈출 = 남은 초, 무궁화 = 도달률 %).

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-hall-of-fame"
     main = "hall_of_fame_worker.js"
     compatibility_date = "2026-11-01"

     [[durable_objects.bindings]]
     name = "HOF"
     class_name = "HallOfFame"

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["HallOfFame"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-hall-of-fame.<계정>.workers.dev
     확인: curl 'https://svl-hall-of-fame.<계정>.workers.dev/?action=ping'

   ■ 보안
     · 공개 저장소에 비밀 값이 없습니다. 관리용 키(ADMIN_KEY)는 Cloudflare Secret 에만 있습니다.
     · 등록은 누구나 할 수 있지만(게임 기록 특성) 점수 범위·닉네임 길이·게임 키를 서버에서 검사하고,
       같은 사람·같은 점수가 15초 안에 다시 들어오면 중복으로 보지 않고 저장하지 않습니다.
   ========================================================================== */

const SERVICE = 'svl-hall-of-fame';
const VERSION = 2;
const ROOM_NAME = 'global';           // DO 하나에 모든 게임 기록
const TOP_N = 10;
const NICK_MAX = 12;
const NOTE_MAX = 60;
const DUP_WINDOW_MS = 15 * 1000;
const TZ = 'Asia/Seoul';

/* 게임 목록 — hall-of-fame.js 의 GAMES/ORDER 와 키가 같아야 합니다. */
const GAMES = {
  element_ninja:         { name: '원소 닌자',                 unit: '점', min: 0,     max: 9999 },
  air_bounce:            { name: '에어 튕기기',               unit: '점', min: 0,     max: 9999 },
  finger_shooting:       { name: '핑거 슈팅',                 unit: '점', min: 0,     max: 9999 },
  red_light_green_light: { name: '무궁화 꽃이 피었습니다',    unit: '%',  min: 0,     max: 100 },
  silhouette_pose:       { name: '실루엣 포즈 맞추기',        unit: '개', min: 0,     max: 999 },
  school_challenge:      { name: '학교생활 챌린지',           unit: '점', min: -5000, max: 99999 },
  ox_speed_quiz:         { name: '과학 오개념 OX 스피드 퀴즈', unit: '점', min: 0,     max: 100 },
  digital_escape_room:   { name: '디지털 과학 방탈출',        unit: '초', min: 0,     max: 7200 },
  festival_booth:        { name: '과학 축제 부스',            unit: '점', min: 0,     max: 99999 },
  electron_runner:       { name: '내가 전자다',               unit: '점', min: 0,     max: 999 },
  fact_check:            { name: '생활 속 과학 팩트체크',     unit: '점', min: 0,     max: 99999 },
  voxel_science_obby:    { name: '복셀 과학 탈출 오비 3D',    unit: '점', min: 0,     max: 99999 },
  element_crafting_table:{ name: '원소 조합 크래프팅 테이블 3D', unit: '종', min: 0,   max: 999 },
  science_lab_tycoon_3d: { name: '3D 과학 실험실 타이쿤',     unit: '점', min: 0,     max: 999999999 },
  science_tower_defense_3d:{ name: '과학 타워 디펜스 3D',     unit: '점', min: 0,     max: 99999 },
  science_brawl:         { name: '사이언스 브롤',            unit: '점', min: 0,     max: 9999 }
};
const ORDER = ['element_ninja', 'air_bounce', 'finger_shooting', 'red_light_green_light',
  'silhouette_pose', 'school_challenge', 'ox_speed_quiz', 'digital_escape_room', 'festival_booth',
  'electron_runner', 'fact_check', 'voxel_science_obby', 'element_crafting_table',
  'science_lab_tycoon_3d', 'science_tower_defense_3d', 'science_brawl'];

const CORS_BASE = {
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Key',
  'Access-Control-Max-Age': '86400'
};

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    }, CORS_BASE, extra || {})
  });
}
function corsWrap(res) {
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', '*');
  for (const k in CORS_BASE) h.set(k, CORS_BASE[k]);
  return new Response(res.body, { status: res.status, headers: h });
}
function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 200); }
function num(v) { const n = Number(v); return isFinite(n) ? Math.round(n * 10) / 10 : NaN; }
function cleanNick(v) {
  const s = str(v, 40).replace(/\s+/g, ' ');
  return s.slice(0, NICK_MAX);
}
function sanitizeCallback(v) {
  const s = str(v, 80);
  return /^[A-Za-z_$][A-Za-z0-9_$.]{0,60}$/.test(s) ? s : '';
}
function stampNow() {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date());
  return parts.replace('T', ' ').slice(0, 16);
}
function parseStamp(v) {
  const s = String(v || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return 0;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - 9 * 3600 * 1000; // KST → UTC
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: Object.assign({ 'Access-Control-Allow-Origin': '*' }, CORS_BASE) });
    }
    if (url.pathname === '/health') {
      return json({ ok: true, service: SERVICE, version: VERSION, games: ORDER.length });
    }
    if (!env.HOF) {
      return json({ ok: false, error: 'no_binding', message: 'Durable Object 바인딩(HOF)이 없습니다.' }, 500);
    }

    const id = env.HOF.idFromName(ROOM_NAME);
    const stub = env.HOF.get(id);
    let res;
    try {
      res = await stub.fetch(request);
    } catch (e) {
      res = json({ ok: false, error: 'server_error', message: String((e && e.message) || e) }, 500);
    }

    /* JSONP — 정적 페이지가 <script> 로 읽을 때 */
    const cb = sanitizeCallback(url.searchParams.get('callback'));
    if (!cb) return corsWrap(res);
    let text = '';
    try { text = await res.text(); } catch (e) { text = '{"ok":false,"error":"server_error"}'; }
    return new Response(cb + '(' + text + ');', {
      status: 200,
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }
};

export class HallOfFame {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this._ready = false;
  }

  init() {
    if (this._ready) return;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game TEXT NOT NULL,
      nick TEXT NOT NULL,
      score REAL NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL DEFAULT '',
      ts INTEGER NOT NULL DEFAULT 0
    )`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_game ON records (game, score DESC, ts ASC)`);
    this._ready = true;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const q = url.searchParams;
    const method = request.method.toUpperCase();
    try {
      this.init();

      const adminKey = request.headers.get('X-Admin-Key') || q.get('admin') || '';
      const action = str(q.get('action') || '').toLowerCase();

      if (url.pathname === '/health') {
        return json({ ok: true, service: SERVICE, version: VERSION, games: ORDER.length });
      }
      if (action === 'seed' && method === 'POST') return await this.seed(request, adminKey);
      if (action === 'export') return await this.exportAll(adminKey);
      if (action === 'stats') return await this.stats(adminKey);

      if (method === 'POST') {
        const body = await this.readBody(request);
        if (String(body.action || 'register').toLowerCase() === 'ping') return this.ping();
        return await this.register(body);
      }
      if (action === 'register' || q.get('nickname')) {
        return await this.register({
          action: 'register', game: q.get('game'), nickname: q.get('nickname'),
          score: q.get('score'), note: q.get('note')
        });
      }
      if (action === 'all' || String(q.get('game') || '') === 'all') return this.allGames();
      if (action === 'ping' || !q.get('game')) return this.ping();
      return this.top(q.get('game'));
    } catch (e) {
      return json({ ok: false, error: 'server_error', message: String((e && e.message) || e) }, 500);
    }
  }

  async readBody(request) {
    try {
      const t = await request.text();
      if (!t) return {};
      const o = JSON.parse(t);
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }

  ping() {
    return json({
      ok: true, live: true, service: SERVICE, version: VERSION,
      games: ORDER.map((id) => ({ id: id, name: GAMES[id].name, unit: GAMES[id].unit }))
    });
  }

  /* 게임별 순위 — 점수 높은 순, 동점이면 먼저 세운 기록 */
  topOf(gameId, n) {
    const id = String(gameId || '').trim();
    const g = GAMES[id];
    if (!g) return { ok: false, error: 'unknown_game', message: '알 수 없는 게임입니다.' };

    const totalRow = this.sql.exec('SELECT COUNT(*) AS c FROM records WHERE game = ?', id).one();
    const total = Number(totalRow && totalRow.c) || 0;
    const rows = this.sql.exec(
      'SELECT nick, score, note, at FROM records WHERE game = ? ORDER BY score DESC, ts ASC, id ASC LIMIT ?',
      id, Math.max(1, Math.min(n || TOP_N, 100))
    ).toArray();

    return {
      ok: true, live: true, game: id, name: g.name, unit: g.unit,
      top: rows.map((r, i) => ({
        rank: i + 1, nick: r.nick, score: Number(r.score), note: r.note || '', at: r.at || ''
      })),
      total: total
    };
  }

  top(gameId) {
    const out = this.topOf(gameId, TOP_N);
    if (!out.ok) return json(out, 400);
    return json(out);
  }

  allGames() {
    const all = {};
    for (const id of ORDER) all[id] = this.topOf(id, TOP_N);
    return json({
      ok: true, live: true, service: SERVICE,
      games: ORDER.map((id) => ({ id: id, name: GAMES[id].name, unit: GAMES[id].unit })),
      all: all, serverTime: stampNow()
    });
  }

  async register(body) {
    const id = String(body.game || '').trim();
    const g = GAMES[id];
    if (!g) return json({ ok: false, error: 'unknown_game', message: '알 수 없는 게임입니다.' }, 400);

    const nick = cleanNick(body.nickname);
    if (!nick) {
      return json({ ok: false, error: 'bad_nickname', message: '닉네임을 1~' + NICK_MAX + '글자로 적어 주세요.' }, 400);
    }
    let score = num(body.score);
    if (!isFinite(score)) {
      return json({ ok: false, error: 'bad_score', message: '점수가 숫자가 아닙니다.' }, 400);
    }
    score = Math.round(score * 10) / 10;
    if (score < g.min || score > g.max) {
      return json({ ok: false, error: 'score_range', message: '점수가 기록 가능한 범위를 벗어났습니다.' }, 400);
    }
    const note = str(body.note, NOTE_MAX);
    const now = Date.now();
    const at = stampNow();

    /* 전송 재시도로 같은 기록이 짧은 시간에 두 번 들어오면 저장하지 않는다 */
    const recent = this.sql.exec(
      'SELECT score, ts FROM records WHERE game = ? AND nick = ? ORDER BY id DESC LIMIT 5', id, nick
    ).toArray();
    for (const r of recent) {
      if (Number(r.score) === score && now - Number(r.ts) <= DUP_WINDOW_MS) {
        const out = this.topOf(id, TOP_N);
        return json(Object.assign(out, {
          ok: true, saved: false, duplicated: true, nickname: nick, score: score
        }));
      }
    }

    this.sql.exec(
      'INSERT INTO records (game, nick, score, note, at, ts) VALUES (?, ?, ?, ?, ?, ?)',
      id, nick, score, note, at, now
    );

    const out = this.topOf(id, TOP_N);
    let rank = 0;
    (out.top || []).forEach((r) => { if (!rank && r.nick === nick && Number(r.score) === score) rank = r.rank; });
    return json(Object.assign(out, {
      ok: true, saved: true, nickname: nick, score: score, rank: rank
    }));
  }

  /* ---- 관리용 ---- */
  isAdmin(key) {
    const want = String((this.env && this.env.ADMIN_KEY) || '').trim();
    return !!want && String(key || '').trim() === want;
  }

  async seed(request, adminKey) {
    if (!this.isAdmin(adminKey)) return json({ ok: false, error: 'forbidden' }, 403);
    const body = await this.readBody(request);
    const list = Array.isArray(body.records) ? body.records : [];
    if (!list.length) return json({ ok: false, error: 'empty', message: 'records 배열이 비었습니다.' }, 400);

    this.sql.exec('DELETE FROM records');
    let ok = 0, bad = 0;
    for (const r of list) {
      const id = String(r.game || '').trim();
      const g = GAMES[id];
      const nick = cleanNick(r.nick);
      const score = num(r.score);
      if (!g || !nick || !isFinite(score)) { bad++; continue; }
      const at = str(r.at, 24) || stampNow();
      const ts = parseStamp(at) || Date.now();
      this.sql.exec(
        'INSERT INTO records (game, nick, score, note, at, ts) VALUES (?, ?, ?, ?, ?, ?)',
        id, nick, Math.round(score * 10) / 10, str(r.note, NOTE_MAX), at, ts
      );
      ok++;
    }
    const counts = {};
    for (const id of ORDER) counts[id] = Number(this.sql.exec('SELECT COUNT(*) AS c FROM records WHERE game = ?', id).one().c) || 0;
    return json({ ok: true, seeded: ok, skipped: bad, counts: counts, total: ok });
  }

  async exportAll(adminKey) {
    if (!this.isAdmin(adminKey)) return json({ ok: false, error: 'forbidden' }, 403);
    const rows = this.sql.exec('SELECT id, game, nick, score, note, at, ts FROM records ORDER BY game, id').toArray();
    return json({ ok: true, total: rows.length, records: rows });
  }

  async stats(adminKey) {
    if (!this.isAdmin(adminKey)) return json({ ok: false, error: 'forbidden' }, 403);
    const rows = this.sql.exec('SELECT game, COUNT(*) AS c, MAX(score) AS best FROM records GROUP BY game').toArray();
    return json({ ok: true, stats: rows });
  }
}
