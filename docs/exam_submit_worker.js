/* ============================================================================
   Science Virtual LAB — 📄 실험 보고서 · ⚡ 전기회로 수행평가 제출함 Worker
   (svl-exam-submit)
   ----------------------------------------------------------------------------
   기존 구글 스프레드시트 + Apps Script v2 웹앱을 대신하는 서버입니다.
   · class/report.html                       (실험 보고서 온라인 제출)
   · labs/physics/electric/electriccircuit_performance.html
       - 학생 입장 게이트(?action=enter) · 제출(POST)
       - 교사 관리 패널(?teacher=1 → teacher_list / teacher_set / teacher_submissions)

   ■ 구성
     Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
     Durable Object 하나(idFromName('munsan-circuit'))에
       classes      반별 상태·입장코드(PIN)·마감시각·문제·1인1회제출
       submissions  제출 기록(회로 사진 포함)
     를 저장합니다.

   ■ 시트 구조를 그대로 옮긴 값
     classes: cls | status(열림/닫힘) | pin | deadline | problem | one_time(예/아니오)

   ■ 요청 (GET 은 JSON / JSONP 둘 다, POST 는 JSON)
     GET  ?action=ping
     GET  ?action=enter&school=&grade=&cls=&num=&name=&pin=
     GET  ?action=teacher_list&master=
     GET  ?action=teacher_set&master=&cls=&status=|pin=|deadline=|problem=|oneTime=
     GET  ?action=teacher_submissions&master=&cls=
     POST { className, studentNum, studentName, grade, school, pin, title, summary,
            timestamp, fileStamp, securityLog, imageBase64, teacherPreview }

   ■ 관리용 (X-Admin-Key 헤더 = Secret ADMIN_KEY)
     POST ?action=seed   { classes:[...], submissions:[...] }  → 전체 교체(이관 1회)
     GET  ?action=export

   ■ 비밀 값 (코드·GitHub 에 평문 없음 — Cloudflare Secret 으로만)
     MASTER_CODE  교사 마스터 코드 (없으면 교사 기능이 잠깁니다)
     ADMIN_KEY    이관·백업용 관리 키
     CLASS_PINS   (선택) '1반=1001,2반=1002,...' 형태로 PIN 을 코드 밖에서 덮어쓸 때
     반별 PIN 은 seed 로 Durable Object 안에만 저장되고 공개 저장소에는 남지 않습니다.

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-exam-submit"
     main = "exam_submit_worker.js"
     compatibility_date = "2026-11-01"

     [[durable_objects.bindings]]
     name = "EXAM"
     class_name = "ExamStore"

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["ExamStore"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-exam-submit.<계정>.workers.dev
     확인: curl 'https://svl-exam-submit.<계정>.workers.dev/?action=ping'
   ========================================================================== */

const SERVICE = 'svl-exam-submit';
const VERSION = 2;
const ROOM_NAME = 'munsan-circuit';
const CLASS_MAX = 14;
const NUM_MAX = 40;
const NAME_MAX = 20;
const PROBLEM_MAX = 1000;
const TZ = 'Asia/Seoul';
const MAX_PHOTO_BYTES = 1800000;      // 약 1.8MB — Durable Object SQLite 한 행 한도 안쪽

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
function sanitizeCallback(v) {
  const s = str(v, 80);
  return /^[A-Za-z_$][A-Za-z0-9_$.]{0,60}$/.test(s) ? s : '';
}
function pad2(n) { n = String(n); return n.length < 2 ? '0' + n : n; }

/* Asia/Seoul 기준 시각 조각 */
function kst(ms) {
  const d = ms === undefined ? new Date() : new Date(ms);
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(d).reduce((o, x) => { o[x.type] = x.value; return o; }, {});
  const ymd = p.year + '-' + p.month + '-' + p.day;
  const hm = p.hour + ':' + p.minute;
  return { ymd: ymd, hm: hm, hms: hm + ':' + p.second, key: ymd + ' ' + hm };
}

/* 마감시각 — 'HH:MM'(매일 그 시각) / 'YYYY-MM-DD HH:MM' / ISO / 오전·오후 표기 */
function parseDeadline(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { kind: 'none' };
  const m = s.match(/(\d{1,2})\s*:\s*(\d{1,2})/);
  if (!m) return { kind: 'none' };
  let h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return { kind: 'none' };
  if (/오후|PM/i.test(s) && h < 12) h += 12;
  if (/오전|AM/i.test(s) && h === 12) h = 0;
  const hm = pad2(h) + ':' + pad2(mi);
  const d = s.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  if (d) return { kind: 'date', key: d[1] + '-' + pad2(d[2]) + '-' + pad2(d[3]) + ' ' + hm };
  return { kind: 'time', hm: hm };
}
function deadlinePassed(raw) {
  const d = parseDeadline(raw);
  if (d.kind === 'none') return false;
  const now = kst();
  if (d.kind === 'time') return now.hm >= d.hm;
  return now.key >= d.key;
}
function deadlineText(raw) {
  const d = parseDeadline(raw);
  if (d.kind === 'none') return '';
  return d.kind === 'time' ? d.hm : d.key;
}

function randomKey() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: Object.assign({ 'Access-Control-Allow-Origin': '*' }, CORS_BASE) });
    }
    if (url.pathname === '/health') {
      return json({ ok: true, service: SERVICE, version: VERSION });
    }
    if (!env.EXAM) {
      return json({ ok: false, error: 'no_binding', message: 'Durable Object 바인딩(EXAM)이 없습니다.' }, 500);
    }

    const id = env.EXAM.idFromName(ROOM_NAME);
    const stub = env.EXAM.get(id);
    let res;
    try {
      res = await stub.fetch(request);
    } catch (e) {
      res = json({ ok: false, error: 'server_error', message: String((e && e.message) || e) }, 500);
    }

    /* 사진은 그대로(이미지 응답) 돌려준다 */
    if (res.headers.get('Content-Type') && res.headers.get('Content-Type').indexOf('image/') === 0) {
      return corsWrap(res);
    }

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

export class ExamStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this._ready = false;
  }

  init() {
    if (this._ready) return;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS classes (
      cls TEXT PRIMARY KEY,
      sort INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT '닫힘',
      pin TEXT NOT NULL DEFAULT '',
      deadline TEXT NOT NULL DEFAULT '',
      problem TEXT NOT NULL DEFAULT '',
      one_time TEXT NOT NULL DEFAULT '예'
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cls TEXT NOT NULL,
      num TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      grade TEXT NOT NULL DEFAULT '',
      school TEXT NOT NULL DEFAULT '',
      ts TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      parts INTEGER NOT NULL DEFAULT 0,
      security_log TEXT NOT NULL DEFAULT '',
      preview INTEGER NOT NULL DEFAULT 0,
      photo_key TEXT NOT NULL DEFAULT '',
      photo_type TEXT NOT NULL DEFAULT '',
      photo_src TEXT NOT NULL DEFAULT '',
      photo BLOB,
      created_at TEXT NOT NULL DEFAULT ''
    )`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sub_cls ON submissions (cls, num)`);
    this._ready = true;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const q = url.searchParams;
    const method = request.method.toUpperCase();
    try {
      this.init();

      if (url.pathname === '/photo') return this.photo(q.get('k'));

      const action = str(q.get('action') || '').toLowerCase();
      const adminKey = request.headers.get('X-Admin-Key') || q.get('admin') || '';

      if (method === 'POST' && action === 'seed') return await this.seed(request, adminKey);
      if (action === 'export' && this.isAdmin(adminKey)) return this.exportAll();

      if (method === 'POST') {
        const body = await this.readBody(request);
        if (String(body.action || '').toLowerCase() === 'ping') return this.ping();
        return await this.submit(body);
      }

      if (!action || action === 'ping') return this.ping();
      if (action === 'enter') return await this.enter(q);
      if (action === 'teacher_list') return await this.teacherList(q);
      if (action === 'teacher_set') return await this.teacherSet(q);
      if (action === 'teacher_submissions') return await this.teacherSubmissions(q, url);
      if (action === 'export' || action === 'stats') {
        if (!this.isAdmin(adminKey)) return json({ ok: false, error: 'forbidden' }, 403);
        return this.stats();
      }
      return json({ ok: false, code: 'BAD_ACTION', reason: '알 수 없는 요청입니다.' }, 400);
    } catch (e) {
      return json({ ok: false, code: 'SERVER', error: '서버 오류: ' + String((e && e.message) || e) }, 500);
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
    return json({ ok: true, v: VERSION, service: SERVICE, serverTime: kst().hms });
  }

  /* ---------- 반 설정 ---------- */
  normCls(v) {
    const s = str(v, 8).replace(/반$/, '');
    const n = parseInt(s, 10);
    return (n >= 1 && n <= CLASS_MAX) ? n + '반' : '';
  }
  classRow(cls) {
    return this.sql.exec('SELECT * FROM classes WHERE cls = ?', cls).toArray()[0] || null;
  }
  adminPin(cls) {
    /* CLASS_PINS Secret 으로 PIN 을 코드 밖에서 덮어쓸 수 있다. */
    const raw = String((this.env && this.env.CLASS_PINS) || '');
    if (!raw) return '';
    const parts = raw.split(',');
    for (const p of parts) {
      const m = p.split('=');
      if (m.length === 2 && this.normCls(m[0].trim()) === cls) return m[1].trim();
    }
    return '';
  }
  pinOf(row) {
    const fromEnv = this.adminPin(row.cls);
    return fromEnv || String(row.pin || '');
  }
  masterCode() { return String((this.env && this.env.MASTER_CODE) || '').trim(); }
  isMaster(v) {
    const m = this.masterCode();
    return !!m && str(v, 40) === m;
  }
  isAdmin(key) {
    const want = String((this.env && this.env.ADMIN_KEY) || '').trim();
    return !!want && String(key || '').trim() === want;
  }
  alreadySubmitted(cls, num) {
    const row = this.sql.exec('SELECT id FROM submissions WHERE cls = ? AND num = ? LIMIT 1', cls, String(num)).toArray()[0];
    return !!row;
  }
  classOut(row) {
    return {
      cls: row.cls,
      status: row.status,
      pin: this.pinOf(row),
      deadline: deadlineText(row.deadline),
      problem: row.problem,
      oneTime: row.one_time,
      submissions: Number(this.sql.exec('SELECT COUNT(*) AS c FROM submissions WHERE cls = ?', row.cls).one().c) || 0
    };
  }

  /* ================================================================ 입장 */
  async enter(q) {
    const grade = str(q.get('grade'), 2);
    const cls = this.normCls(q.get('cls'));
    const numRaw = str(q.get('num'), 4);
    const num = parseInt(numRaw, 10);
    const name = str(q.get('name'), NAME_MAX + 5);
    const pin = str(q.get('pin'), 40);

    if (!/^[1-3]$/.test(grade)) return json({ ok: false, code: 'BAD_INPUT', reason: '학년을 선택해 주세요.' }, 400);
    if (!cls) return json({ ok: false, code: 'BAD_INPUT', reason: '반을 선택해 주세요.' }, 400);
    if (!(numRaw && num >= 1 && num <= NUM_MAX)) return json({ ok: false, code: 'BAD_INPUT', reason: '번호를 확인해 주세요.' }, 400);
    if (!name || name.length > NAME_MAX) return json({ ok: false, code: 'BAD_INPUT', reason: '이름을 입력해 주세요.' }, 400);

    const row = this.classRow(cls);
    if (!row) return json({ ok: false, code: 'SETUP', reason: "'시험관리'에 " + cls + ' 설정이 없습니다. 선생님께 알려 주세요.' }, 409);
    if (row.status !== '열림') return json({ ok: false, code: 'CLOSED', reason: '현재 ' + cls + ' 응시 시간이 아닙니다. 선생님이 시험을 열 때까지 기다려 주세요.' }, 403);
    if (this.pinOf(row) !== pin) return json({ ok: false, code: 'BAD_PIN', reason: '입장 코드가 올바르지 않습니다.' }, 403);
    if (deadlinePassed(row.deadline)) return json({ ok: false, code: 'EXPIRED', reason: '응시 마감 시간이 지났습니다.' }, 403);

    const oneTime = row.one_time === '예';
    if (oneTime && this.alreadySubmitted(cls, String(num))) {
      return json({ ok: false, code: 'ALREADY_SUBMITTED', reason: '이미 제출 완료된 학번입니다.' }, 409);
    }
    return json({
      ok: true, grade: grade, cls: cls, num: String(num), name: name,
      problem: row.problem, deadline: deadlineText(row.deadline),
      serverTime: kst().hms, oneTime: oneTime, version: 2
    });
  }

  /* ============================================================== 교사 */
  async teacherList(q) {
    if (!this.masterCode()) return json({ ok: false, code: 'NO_MASTER', reason: '교사 마스터 코드가 서버에 설정되지 않았습니다. (Cloudflare Secret MASTER_CODE)' }, 503);
    if (!this.isMaster(q.get('master'))) return json({ ok: false, code: 'BAD_MASTER', reason: '교사 마스터 코드가 올바르지 않습니다.' }, 403);
    const rows = this.sql.exec('SELECT * FROM classes ORDER BY sort, cls').toArray();
    return json({ ok: true, classes: rows.map((r) => this.classOut(r)), serverTime: kst().hms, version: 2 });
  }

  async teacherSet(q) {
    if (!this.masterCode()) return json({ ok: false, code: 'NO_MASTER', reason: '교사 마스터 코드가 서버에 설정되지 않았습니다.' }, 503);
    if (!this.isMaster(q.get('master'))) return json({ ok: false, code: 'BAD_MASTER', reason: '교사 마스터 코드가 올바르지 않습니다.' }, 403);

    const cls = this.normCls(q.get('cls'));
    if (!cls) return json({ ok: false, code: 'NO_ROW', reason: '시험관리에 ' + str(q.get('cls'), 8) + ' 행이 없습니다.' }, 404);
    const row = this.classRow(cls);
    if (!row) return json({ ok: false, code: 'NO_ROW', reason: '시험관리에 ' + cls + ' 행이 없습니다.' }, 404);

    const has = (k) => q.has(k);
    if (has('status')) {
      const st = str(q.get('status'), 4);
      if (st !== '열림' && st !== '닫힘') return json({ ok: false, code: 'BAD_INPUT', reason: "상태는 '열림' 또는 '닫힘'만 가능합니다." }, 400);
      this.sql.exec('UPDATE classes SET status = ? WHERE cls = ?', st, cls);
    }
    if (has('pin')) {
      const pin = str(q.get('pin'), 8);
      this.sql.exec('UPDATE classes SET pin = ? WHERE cls = ?', pin, cls);
    }
    if (has('deadline')) {
      const dl = str(q.get('deadline'), 32);
      this.sql.exec('UPDATE classes SET deadline = ? WHERE cls = ?', dl, cls);
    }
    if (has('problem')) {
      this.sql.exec('UPDATE classes SET problem = ? WHERE cls = ?', str(q.get('problem'), PROBLEM_MAX), cls);
    }
    if (has('oneTime')) {
      const ot = str(q.get('oneTime'), 4);
      if (ot !== '예' && ot !== '아니오') return json({ ok: false, code: 'BAD_INPUT', reason: "1인1회제출은 '예' 또는 '아니오'만 가능합니다." }, 400);
      this.sql.exec('UPDATE classes SET one_time = ? WHERE cls = ?', ot, cls);
    }
    const after = this.classRow(cls);
    return json(Object.assign({ ok: true, serverTime: kst().hms }, this.classOut(after)));
  }

  async teacherSubmissions(q, url) {
    if (!this.masterCode()) return json({ ok: false, code: 'NO_MASTER', reason: '교사 마스터 코드가 서버에 설정되지 않았습니다.' }, 503);
    if (!this.isMaster(q.get('master'))) return json({ ok: false, code: 'BAD_MASTER', reason: '교사 마스터 코드가 올바르지 않습니다.' }, 403);

    const cls = q.get('cls') ? this.normCls(q.get('cls')) : '';
    const rows = cls
      ? this.sql.exec('SELECT * FROM submissions WHERE cls = ? ORDER BY cls, CAST(num AS INTEGER), id', cls).toArray()
      : this.sql.exec('SELECT * FROM submissions ORDER BY cls, CAST(num AS INTEGER), id').toArray();
    const origin = url.origin;
    return json({
      ok: true, total: rows.length,
      rows: rows.map((r) => ({
        id: r.id, cls: r.cls, num: r.num, name: r.name, grade: r.grade, school: r.school,
        timestamp: r.ts, summary: r.summary, detail: r.detail, parts: r.parts,
        securityLog: r.security_log, preview: !!r.preview,
        photo: r.photo_key ? origin + '/photo?k=' + r.photo_key : (r.photo_src || '')
      }))
    });
  }

  /* ============================================================== 제출 */
  async submit(d) {
    if (d.teacherPreview === true) return json({ ok: true, preview: true });

    const cls = this.normCls(d.className);
    const num = str(d.studentNum, 4);
    const name = str(d.studentName, NAME_MAX);
    const grade = str(d.grade, 2);

    if (!cls || !num || !name) {
      return json({ ok: false, code: 'BAD_INPUT', error: '반·번호·이름을 확인해 주세요.' }, 400);
    }
    const row = this.classRow(cls);
    if (!row) return json({ ok: false, code: 'SETUP', error: "'시험관리'에 " + cls + ' 설정이 없습니다.' }, 409);
    if (row.status !== '열림') return json({ ok: false, code: 'CLOSED', error: '현재 ' + cls + ' 응시 시간이 아닙니다. 제출이 마감되었습니다.' }, 403);
    if (this.pinOf(row) !== str(d.pin, 40)) return json({ ok: false, code: 'BAD_PIN', error: '입장 코드가 확인되지 않아 제출할 수 없습니다.' }, 403);
    if (deadlinePassed(row.deadline)) return json({ ok: false, code: 'EXPIRED', error: '응시 마감 시간이 지나 제출할 수 없습니다.' }, 403);
    if (row.one_time === '예' && this.alreadySubmitted(cls, num)) {
      return json({ ok: false, code: 'ALREADY_SUBMITTED', error: '이미 제출 완료된 학번입니다. 재제출할 수 없습니다.' }, 409);
    }

    /* 사진(base64 data URL) → BLOB */
    let bytes = null, type = '', photoKey = '', photoNote = '';
    const dataUrl = String(d.imageBase64 || '');
    const m = dataUrl.match(/^data:([a-z/+-]+);base64,(.+)$/i);
    const b64 = m ? m[2] : (dataUrl.split(',')[1] || '');
    if (b64) {
      try {
        const bin = atob(b64);
        if (bin.length <= MAX_PHOTO_BYTES) {
          const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          bytes = u8;
          type = (m && m[1]) || 'image/png';
          photoKey = randomKey();
        } else {
          photoNote = 'too_large';
        }
      } catch (e) { photoNote = 'decode_fail'; }
    } else {
      photoNote = 'no_image';
    }

    this.sql.exec(
      `INSERT INTO submissions
       (cls, num, name, grade, school, ts, summary, detail, parts, security_log, preview, photo_key, photo_type, photo_src, photo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      cls, num, name, grade, str(d.school, 40), str(d.timestamp, 20),
      str(d.summary, 300), str(d.partsDetail || d.detail, 300), parseInt(d.partsCount, 10) || 0,
      str(d.securityLog, 200), photoKey, type, photoNote, bytes, kst().key
    );

    return json({ ok: true, tab: cls, time: kst().hms, photo: photoKey ? 'saved' : photoNote });
  }

  /* ============================================================== 사진 */
  photo(key) {
    const k = str(key, 40);
    if (!k) return new Response('not found', { status: 404 });
    const row = this.sql.exec('SELECT photo, photo_type, name FROM submissions WHERE photo_key = ? LIMIT 1', k).toArray()[0];
    if (!row || !row.photo) return new Response('not found', { status: 404 });
    let body = row.photo;
    if (!(body instanceof ArrayBuffer)) {
      /* 드라이버에 따라 배열로 돌아오는 경우 */
      const u8 = (body instanceof Uint8Array) ? body : new Uint8Array(body);
      body = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    }
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': row.photo_type || 'image/png',
        'Cache-Control': 'private, max-age=604800'
      }
    });
  }

  /* ============================================================== 관리 */
  async seed(request, adminKey) {
    if (!this.isAdmin(adminKey)) return json({ ok: false, error: 'forbidden' }, 403);
    const body = await this.readBody(request);

    if (Array.isArray(body.classes)) {
      this.sql.exec('DELETE FROM classes');
      let i = 0;
      for (const c of body.classes) {
        i++;
        const cls = this.normCls(c.cls);
        if (!cls) continue;
        this.sql.exec(
          'INSERT OR REPLACE INTO classes (cls, sort, status, pin, deadline, problem, one_time) VALUES (?, ?, ?, ?, ?, ?, ?)',
          cls, Number(c.sort) || i, (c.status === '열림' ? '열림' : '닫힘'),
          str(c.pin, 8), str(c.deadline, 32), str(c.problem, PROBLEM_MAX),
          (c.oneTime === '아니오' ? '아니오' : '예')
        );
      }
    }
    if (Array.isArray(body.submissions)) {
      this.sql.exec('DELETE FROM submissions');
      for (const s of body.submissions) {
        const cls = this.normCls(s.cls);
        if (!cls) continue;
        this.sql.exec(
          `INSERT INTO submissions
           (cls, num, name, grade, school, ts, summary, detail, parts, security_log, preview, photo_key, photo_type, photo_src, photo, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', ?, NULL, ?)`,
          cls, str(s.num, 4), str(s.name, NAME_MAX), str(s.grade, 2), str(s.school, 40),
          str(s.ts || s.timestamp, 20), str(s.summary, 300), str(s.detail, 300), 0,
          str(s.securityLog, 200), str(s.photoRef || s.photoSrc, 300).replace(/^link:/, ''), kst().key
        );
      }
    }
    const counts = {};
    for (const r of this.sql.exec('SELECT cls, COUNT(*) AS c FROM submissions GROUP BY cls').toArray()) counts[r.cls] = Number(r.c);
    return json({
      ok: true,
      classes: Number(this.sql.exec('SELECT COUNT(*) AS c FROM classes').one().c) || 0,
      submissions: Number(this.sql.exec('SELECT COUNT(*) AS c FROM submissions').one().c) || 0,
      byClass: counts
    });
  }

  exportAll() {
    const classes = this.sql.exec('SELECT * FROM classes ORDER BY sort').toArray();
    const subs = this.sql.exec('SELECT id, cls, num, name, grade, school, ts, summary, detail, security_log, preview, photo_key, photo_src, created_at FROM submissions ORDER BY cls, id').toArray();
    return json({ ok: true, classes: classes, submissions: subs });
  }

  stats() {
    const rows = this.sql.exec('SELECT cls, COUNT(*) AS c FROM submissions GROUP BY cls ORDER BY cls').toArray();
    return json({ ok: true, stats: rows });
  }
}
