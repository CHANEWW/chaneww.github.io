/* ============================================================================
   Science Virtual LAB — 「나의 성장 일지」 Worker (svl-growth-log)
   ----------------------------------------------------------------------------
   교실 도구 class/growth_log.html 의 서버 쪽입니다.
   문산중 2학년 5반(20501~20527) 학생이 학번 + PIN 으로 들어와 과목·구분·주제·내용을
   남기면 Durable Object 하나에 영구 저장하고, 선생님은 PIN 하나로 전체를 모아 보고
   고치고(수정) 지울(삭제) 수 있습니다.

   ■ 구성
     · Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
       - 학급 하나 = Durable Object 하나 (idFromName('munsan-2-5'))
     · PIN 은 코드에 두지 않고 Secret 으로만 받습니다.
         STUDENT_PIN (필수) · TEACHER_PIN (필수)
       기본값 폴백은 두지 않았습니다. Secret 이 없으면 로그인이 401 로 막히므로
       배포할 때 두 Secret 을 반드시 넣어야 합니다.

   ■ 바인딩 (Settings → Bindings)
       ROOMS  Durable Object  class_name = GrowthLogRoom

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-growth-log"
     main = "growth_log_worker.js"
     compatibility_date = "2026-11-01"

     [durable_objects]
     bindings = [{ name = "ROOMS", class_name = "GrowthLogRoom" }]

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["GrowthLogRoom"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-growth-log.<계정>.workers.dev
     확인: curl https://svl-growth-log.<계정>.workers.dev/health

   ■ 엔드포인트 (JSON, CORS 전체 허용)
     GET    /health                     { ok, service, version, class, students }
     POST   /auth                       { studentId, pin } 또는 { role:'teacher', pin }
     GET    /entries?studentId=&pin=              학생 본인 기록
     GET    /entries?role=teacher&pin=&subject=&category=&studentId=&q=
     POST   /entries                    { studentId, pin, subject, category, title, content }
     PUT    /entries/{id}               { pin, subject?, category?, title?, content? }  (교사 PIN)
     DELETE /entries/{id}?pin=          (교사 PIN)
     GET    /names?role=teacher&pin=    학생 이름표
     PUT    /names                      { pin, names: { '20501': '이름', ... } }       (교사 PIN)

   ■ 보안 규칙
     · 저장소(GitHub 공개)에는 PIN 평문·학생 실명이 없습니다. 이름표는 비워 두면
       '01번 학생' 으로 내려가고, 선생님이 PUT /names 로 넣을 때만 서버에 남습니다.
     · 수정·삭제·전체 조회는 교사 PIN 으로만 됩니다.
   ========================================================================== */

const SERVICE = 'svl-growth-log';
const VERSION = 1;

const CLS_PREFIX = '205';       // 2학년 5반 학번 앞자리
const STU_COUNT = 27;
const CLASS_LABEL = '문산중 2학년 5반';
const ROOM_NAME = 'munsan-2-5';

const DEFAULT_STUDENT_PIN = '';   // 폴백 없음 — Secret STUDENT_PIN 필수
const DEFAULT_TEACHER_PIN = '';   // 폴백 없음 — Secret TEACHER_PIN 필수

const MAX_TITLE = 80;
const MAX_CONTENT = 2000;
const MAX_SUBJECT = 20;
const MAX_CATEGORY = 24;
const MAX_ENTRIES = 5000;

const CORS_BASE = {
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }, CORS_BASE, extra || {})
  });
}
function corsWrap(res) {
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', '*');
  for (const k in CORS_BASE) h.set(k, CORS_BASE[k]);
  return new Response(res.body, { status: res.status, headers: h });
}
function str(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}
function normPin(v) { return String(v == null ? '' : v).trim(); }

function studentIdOf(no) {
  const n = parseInt(no, 10);
  if (!(n >= 1 && n <= STU_COUNT)) return '';
  return CLS_PREFIX + (n < 10 ? '0' : '') + n;
}
function noOf(id) {
  const m = String(id || '').match(/(\d{2})$/);
  return m ? parseInt(m[1], 10) : 0;
}
function isValidStudentId(id) {
  const s = String(id || '');
  const n = noOf(s);
  return s === studentIdOf(n) && n >= 1 && n <= STU_COUNT;
}
function defaultName(id) {
  const n = noOf(id);
  return n ? (n < 10 ? '0' + n : String(n)) + '번 학생' : '학생';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: Object.assign({ 'Access-Control-Allow-Origin': '*' }, CORS_BASE) });
    }
    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, service: SERVICE, version: VERSION, class: CLASS_LABEL, students: STU_COUNT });
    }
    if (!env.ROOMS) {
      return json({ ok: false, error: 'no_binding', message: 'Durable Object 바인딩(ROOMS)이 없습니다.' }, 500);
    }
    const id = env.ROOMS.idFromName(ROOM_NAME);
    const stub = env.ROOMS.get(id);
    try {
      const res = await stub.fetch(request);
      return corsWrap(res);
    } catch (e) {
      return json({ ok: false, error: 'server', message: String((e && e.message) || e) }, 500);
    }
  }
};

export class GrowthLogRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  studentPin() { return normPin(this.env.STUDENT_PIN || DEFAULT_STUDENT_PIN); }
  teacherPin() { return normPin(this.env.TEACHER_PIN || DEFAULT_TEACHER_PIN); }
  isTeacher(pin) {
    const t = this.teacherPin();
    return !!t && normPin(pin) === t;
  }
  isStudent(pin) { const s = this.studentPin(); return !!s && normPin(pin) === s; }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();

    try {
      if (path === '/auth' && method === 'POST') return await this.auth(request);
      if (path === '/entries' && method === 'GET') return await this.list(url);
      if (path === '/entries' && method === 'POST') return await this.create(request);
      if (path === '/names' && method === 'GET') return await this.namesGet(url);
      if (path === '/names' && method === 'PUT') return await this.namesPut(request);

      const mEntry = path.match(/^\/entries\/([A-Za-z0-9_-]{4,64})$/);
      if (mEntry && method === 'PUT') return await this.update(mEntry[1], request);
      if (mEntry && method === 'DELETE') return await this.remove(mEntry[1], url, request);

      return json({ ok: false, error: 'not_found' }, 404);
    } catch (e) {
      return json({ ok: false, error: 'server', message: String((e && e.message) || e) }, 500);
    }
  }

  /* ---------- 저장소 도우미 ---------- */
  async readBody(request) {
    try {
      const t = await request.text();
      return t ? JSON.parse(t) : {};
    } catch (e) { return {}; }
  }
  async allEntries() {
    const map = await this.state.storage.list({ prefix: 'e:' });
    const out = [];
    for (const [, v] of map) if (v && v.id) out.push(v);
    return out;
  }
  async nameMap() {
    return (await this.state.storage.get('names')) || {};
  }
  nameOf(names, id) {
    const n = names[id];
    return n && String(n).trim() ? String(n).trim().slice(0, 20) : defaultName(id);
  }
  sortDesc(list) {
    return list.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  }
  trim(e) {
    return {
      id: e.id, studentId: e.studentId, studentNo: e.studentNo, name: e.name,
      subject: e.subject, category: e.category, title: e.title, content: e.content,
      createdAt: e.createdAt, updatedAt: e.updatedAt
    };
  }

  /* ---------- 인증 ---------- */
  async auth(request) {
    const body = await this.readBody(request);
    const pin = normPin(body.pin);
    if (normPin(body.role) === 'teacher' || body.role === 'teacher' || body.teacher) {
      if (!this.isTeacher(pin)) return json({ ok: false, error: 'pin', message: '선생님 PIN이 맞지 않아요.' }, 401);
      return json({ ok: true, role: 'teacher', class: CLASS_LABEL, students: STU_COUNT });
    }
    const sid = str(body.studentId || body.hakbun, 8);
    if (!isValidStudentId(sid)) return json({ ok: false, error: 'student', message: '학번을 확인해 주세요.' }, 400);
    if (!this.isStudent(pin)) return json({ ok: false, error: 'pin', message: 'PIN이 맞지 않아요. 선생님께 확인해 주세요.' }, 401);
    const names = await this.nameMap();
    const no = noOf(sid);
    return json({ ok: true, role: 'student', studentId: sid, studentNo: no, name: this.nameOf(names, sid), class: CLASS_LABEL });
  }

  /* ---------- 목록 ---------- */
  async list(url) {
    const q = url.searchParams;
    const pin = normPin(q.get('pin'));
    const role = str(q.get('role'), 12);
    const sid = str(q.get('studentId') || q.get('hakbun'), 8);
    const subject = str(q.get('subject'), MAX_SUBJECT);
    const category = str(q.get('category') || q.get('kind'), MAX_CATEGORY);
    const text = str(q.get('q'), 60).toLowerCase();

    let rows;
    const teacher = role === 'teacher' || (!sid && this.isTeacher(pin));
    if (teacher) {
      if (!this.isTeacher(pin)) return json({ ok: false, error: 'pin', message: '선생님 PIN이 맞지 않아요.' }, 401);
      rows = await this.allEntries();
    } else {
      if (!isValidStudentId(sid)) return json({ ok: false, error: 'student', message: '학번을 확인해 주세요.' }, 400);
      if (!this.isStudent(pin)) return json({ ok: false, error: 'pin', message: 'PIN이 맞지 않아요.' }, 401);
      const map = await this.state.storage.list({ prefix: 'e:' });
      rows = [];
      for (const [, v] of map) if (v && v.studentId === sid) rows.push(v);
    }

    rows = rows.filter(function (e) {
      if (subject && e.subject !== subject) return false;
      if (category && e.category !== category) return false;
      if (teacher && sid && e.studentId !== sid) return false;
      if (text && (String(e.title) + ' ' + String(e.content)).toLowerCase().indexOf(text) < 0) return false;
      return true;
    });

    const limit = Math.min(Math.max(parseInt(q.get('limit'), 10) || 3000, 1), 5000);
    this.sortDesc(rows);
    const total = rows.length;
    const items = rows.slice(0, limit).map((e) => this.trim(e));
    return json({ ok: true, role: teacher ? 'teacher' : 'student', total: total, entries: items, rows: items });
  }

  /* ---------- 새 기록 ---------- */
  async create(request) {
    const body = await this.readBody(request);
    const sid = str(body.studentId || body.hakbun, 8);
    if (!isValidStudentId(sid)) return json({ ok: false, error: 'student', message: '학번을 확인해 주세요.' }, 400);
    if (!this.isStudent(normPin(body.pin))) return json({ ok: false, error: 'pin', message: 'PIN이 맞지 않아요.' }, 401);

    const title = str(body.title || body.topic, MAX_TITLE);
    const content = str(body.content, MAX_CONTENT);
    const subject = str(body.subject, MAX_SUBJECT);
    const category = str(body.category || body.kind, MAX_CATEGORY);
    if (!title) return json({ ok: false, error: 'title', message: '활동 주제를 적어 주세요.' }, 400);
    if (content.length < 2) return json({ ok: false, error: 'content', message: '내용을 조금 더 적어 주세요.' }, 400);
    if (!subject) return json({ ok: false, error: 'subject', message: '과목을 골라 주세요.' }, 400);

    const cnt = (await this.state.storage.list({ prefix: 'e:' })).size;
    if (cnt >= MAX_ENTRIES) return json({ ok: false, error: 'full', message: '기록이 너무 많아요. 선생님께 알려 주세요.' }, 429);

    const names = await this.nameMap();
    const now = new Date().toISOString();
    const id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const entry = {
      id: id,
      studentId: sid,
      studentNo: noOf(sid),
      name: this.nameOf(names, sid),
      subject: subject,
      category: category,
      title: title,
      content: content,
      createdAt: now,
      updatedAt: now
    };
    await this.state.storage.put('e:' + id, entry);
    return json({ ok: true, entry: this.trim(entry) }, 201);
  }

  /* ---------- 수정 (교사 PIN) ---------- */
  async update(id, request) {
    const body = await this.readBody(request);
    if (!this.isTeacher(normPin(body.pin))) return json({ ok: false, error: 'pin', message: '선생님 PIN이 맞지 않아요.' }, 401);
    const key = 'e:' + id;
    const cur = await this.state.storage.get(key);
    if (!cur) return json({ ok: false, error: 'missing', message: '기록을 찾을 수 없어요.' }, 404);

    const next = Object.assign({}, cur);
    if (body.subject !== undefined) {
      const s = str(body.subject, MAX_SUBJECT);
      if (!s) return json({ ok: false, error: 'subject', message: '과목을 골라 주세요.' }, 400);
      next.subject = s;
    }
    if (body.category !== undefined || body.kind !== undefined) {
      const c = str(body.category !== undefined ? body.category : body.kind, MAX_CATEGORY);
      if (!c) return json({ ok: false, error: 'category', message: '구분을 골라 주세요.' }, 400);
      next.category = c;
    }
    if (body.title !== undefined || body.topic !== undefined) {
      const t = str(body.title !== undefined ? body.title : body.topic, MAX_TITLE);
      if (!t) return json({ ok: false, error: 'title', message: '활동 주제를 적어 주세요.' }, 400);
      next.title = t;
    }
    if (body.content !== undefined) {
      const c = str(body.content, MAX_CONTENT);
      if (c.length < 2) return json({ ok: false, error: 'content', message: '내용을 조금 더 적어 주세요.' }, 400);
      next.content = c;
    }
    next.updatedAt = new Date().toISOString();
    await this.state.storage.put(key, next);
    return json({ ok: true, entry: this.trim(next) });
  }

  /* ---------- 삭제 (교사 PIN) ---------- */
  async remove(id, url, request) {
    let pin = normPin(url.searchParams.get('pin'));
    if (!pin) {
      const body = await this.readBody(request);
      pin = normPin(body.pin);
    }
    if (!this.isTeacher(pin)) return json({ ok: false, error: 'pin', message: '선생님 PIN이 맞지 않아요.' }, 401);
    const key = 'e:' + id;
    const cur = await this.state.storage.get(key);
    if (!cur) return json({ ok: false, error: 'missing', message: '이미 지운 기록이에요.' }, 404);
    await this.state.storage.delete(key);
    return json({ ok: true, id: id, deleted: this.trim(cur) });
  }

  /* ---------- 이름표 (교사 설정) ---------- */
  async namesGet(url) {
    const pin = normPin(url.searchParams.get('pin'));
    if (!this.isTeacher(pin)) return json({ ok: false, error: 'pin', message: '선생님 PIN이 맞지 않아요.' }, 401);
    const names = await this.nameMap();
    const out = {};
    for (let n = 1; n <= STU_COUNT; n++) {
      const id = studentIdOf(n);
      out[id] = this.nameOf(names, id);
    }
    return json({ ok: true, names: out });
  }

  async namesPut(request) {
    const body = await this.readBody(request);
    if (!this.isTeacher(normPin(body.pin))) return json({ ok: false, error: 'pin', message: '선생님 PIN이 맞지 않아요.' }, 401);
    const src = body.names && typeof body.names === 'object' ? body.names : body;
    const names = await this.nameMap();
    Object.keys(src).forEach((k) => {
      if (!isValidStudentId(k)) return;
      const v = str(src[k], 20);
      if (v) names[k] = v; else delete names[k];
    });
    await this.state.storage.put('names', names);
    return json({ ok: true, count: Object.keys(names).length });
  }
}
