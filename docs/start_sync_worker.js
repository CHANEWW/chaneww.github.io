/* ============================================================================
   svl-start-sync — 「오늘의 관제실」(dashboard/ · 예전 start/) 상태 동기화 Worker
   ----------------------------------------------------------------------------
   화면: https://chaneww.github.io/dashboard/
   카드 배치·오늘의 쪽지·D-Day·자유 메모장·내 링크 모음을 KV 한 칸에 저장해
   여러 기기(맥북·아이폰·학교 PC)에서 같은 화면을 보게 합니다.

   ■ 바인딩
       START_KV   KV namespace  (예: svl-start-sync-kv)
     Secret
       START_PIN  = 4자리 이상 PIN   (없으면 /auth 는 503)
       ALLOW_ORIGIN (선택) = https://chaneww.github.io

   ■ 엔드포인트
     GET  /timetable?grade=1&class=2   오늘의 시간표 (나이스, 6시간 캐시)
     GET  /news                         교육 뉴스 헤드라인 (30분 캐시)
     GET  /science-history?date=1205    오늘의 과학사 (한국어 위키백과 'M월 D일' 사건, 하루 캐시)
     GET  /activity  (별칭 /repo-activity)  저장소 주간 커밋 활동 (GitHub, 6시간 캐시)
     GET  /school-calendar?year=2026  학교 학사일정 · 공휴일 (공개, 연도별 캐시)
                                     · HOLIDAY_KEY가 없으면 date.nager.at 무료 공휴일 API로 대체
     GET  /ping              상태 확인
     POST /auth  {pin}       PIN 확인 → {token}  (실패 10회/10분 제한)
     GET  /state             저장된 상태 읽기  (헤더 X-Start-Token)
     PUT  /state             상태 통째로 저장 (헤더 X-Start-Token, 마지막 저장이 이김)
     GET  /absence           결석계 누가기록 암호문 읽기   (헤더 X-Start-Token)
     PUT  /absence           결석계 누가기록 암호문 저장  (헤더 X-Start-Token, 최대 1.5MB)
                             · 내용은 {v, savedAt, iv, ct} 뿐이며 서버는 풀지 않습니다.
                             · 학생 이름·사유는 기기에서 PIN으로 AES-GCM 암호화한 뒤에만 옵니다.

   ■ 토큰 = SHA-256("svl-start:" + PIN). PIN 평문은 HTML/JS/저장소 어디에도 없습니다.
   ■ 배포: 이 파일은 찬우 선생님이 Cloudflare 대시보드(svl-start-sync)에 직접 붙여넣어
     재배포합니다. 재배포 전에는 앱이 /ping(version 1)을 보고 로컬 모드로 조용히 동작합니다.
     (안내: docs/start_sync_deploy.md)
   ========================================================================== */

const SERVICE = 'svl-start-sync';
const DEFAULT_ORIGIN = 'https://chaneww.github.io';
const MAX_BYTES = 256 * 1024;
const ABSENCE_MAX_BYTES = 1.5 * 1024 * 1024;   // 결석계 누가기록 암호문 상한
const FAIL_LIMIT = 10;
const FAIL_WINDOW = 600;
const KV_KEY = 'state:v1';
const ABSENCE_KEY = 'absence:v1';
// 쓸 수 있는 카드 종류 — 대시보드(WIDGET_DEFS)의 모든 종류가 여기 있어야 서버에 저장됩니다.
// (2026-12-13) 'geo'(국가별 접속 로그)가 빠져 있어, 이 카드를 추가해도 서버 상태에서 지워져 사라졌습니다.
const TYPES = ['hero', 'health', 'quick', 'log', 'geo', 'todo', 'timer', 'calendar', 'dday', 'note', 'links', 'timetable', 'news', 'history', 'activity', 'attendance'];

/* 출결 위젯의 cfg — 학생 실명·사유가 들어가므로 길이를 꼭 잘라 서 저장한다.
   (화면(dashboard/index.html)의 sanitizeAttendance 와 같은 규칙) */
function sanitizeAttendance(cfg) {
  cfg = (cfg && typeof cfg === 'object') ? cfg : {};
  const num = (v) => Math.min(99, Math.max(0, parseInt(v, 10) || 0));
  const dateOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const students = (Array.isArray(cfg.students) ? cfg.students : []).slice(0, 60)
    .map((s) => ({ no: num(s && s.no), name: String((s && s.name) || '').slice(0, 20) }))
    .filter((s) => s.no > 0);
  const kinds = { absent: 1, late: 1, early: 1, result: 1 };
  const reasons = { '질병': 1, '인정': 1, '미인정': 1, '기타': 1 };
  const records = (Array.isArray(cfg.records) ? cfg.records : []).slice(-800).map((r) => {
    if (!r || typeof r !== 'object') return null;
    const from = String(r.from || '').slice(0, 10);
    let to = String(r.to || '').slice(0, 10);
    if (!dateOk(from)) return null;
    if (!dateOk(to) || to < from) to = from;
    const kind = kinds[String(r.kind)] ? String(r.kind) : 'absent';
    const reason = reasons[String(r.reason)] ? String(r.reason) : '기타';
    const s = (Array.isArray(r.s) ? r.s : []).map(num).filter((n) => n > 0);
    if (!s.length) return null;
    return {
      id: String(r.id || '').slice(0, 40) || ('r' + from + s[0]),
      s: s.slice(0, 60), from, to, kind, reason,
      memo: String(r.memo || '').slice(0, 120),
    };
  }).filter(Boolean);
  return {
    school: String(cfg.school || '').slice(0, 40),
    grade: num(cfg.grade), cls: num(cfg.cls),
    teacher: String(cfg.teacher || '').slice(0, 20),
    students, records,
  };
}

/* 결석계 누가기록은 암호문만 받습니다. 서버는 iv·ct 밖의 내용을 읽지 않고,
   모양(길이·base64)만 확인해 저장합니다. */
function sanitizeAbsence(body) {
  if (!body || typeof body !== 'object') return null;
  const iv = String(body.iv || '').slice(0, 120);
  const ct = String(body.ct || '');
  if (!iv || !ct || ct.length > ABSENCE_MAX_BYTES) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(iv) || !/^[A-Za-z0-9+/=]+$/.test(ct)) return null;
  return { v: 1, savedAt: Number(body.savedAt) || Date.now(), iv, ct };
}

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
    if (w.type === 'calendar') out.rows = Math.min(2, Math.max(1, parseInt(w.rows, 10) || 2));
    else { const hr = parseInt(w.rows, 10) || 0; if (hr >= 1 && hr <= 3) out.rows = hr; } // 카드 높이(1~3, 없으면 자동)
    if (w.type === 'attendance') out.cfg = sanitizeAttendance(w.cfg);
    if (w.type === 'note') out.cfg.text = str(w.cfg && w.cfg.text, 4000);
    if (w.type === 'timetable') {
      // 이번 주 시간표(2026-12-07): 학교·교사 번호. 예전 학년·반도 그대로 받아 둔다.
      const school = w.cfg && w.cfg.school;
      out.cfg.school = (school === 'munsan' || school === 'daegok') ? school : '';
      out.cfg.teacher = Math.min(200, Math.max(0, parseInt(w.cfg && w.cfg.teacher, 10) || 0));
      out.cfg.grade = Math.min(3, Math.max(0, parseInt(w.cfg && w.cfg.grade, 10) || 0));
      out.cfg.cls = Math.min(30, Math.max(0, parseInt(w.cfg && w.cfg.cls, 10) || 0));
    }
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
  // 기기 설정 중 서버에 함께 두는 것: 부를 이름 · 테마 (위치는 저장하지 않음)
  let prefs = null;
  if (s.prefs && typeof s.prefs === 'object') {
    prefs = { name: str(s.prefs.name, 12).trim() };
    if (s.prefs.theme === 'dark' || s.prefs.theme === 'light') prefs.theme = s.prefs.theme;
  }
  const out = { updatedAt: Number(s.updatedAt) || 0, lv: Number(s.lv) || 1, widgets, todos, events };
  if (prefs) out.prefs = prefs;
  return out;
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

/* ── 오늘의 시간표 (나이스 중학교 시간표) · 교육 뉴스 (Google 뉴스 RSS) ── */
function kstYmd() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
}

async function timetable(env, grade, cls, ymd) {
  const code = await schoolCode(env);
  if (!code) return null;
  const y = Number(ymd.slice(0, 4));
  const mo = Number(ymd.slice(4, 6));
  const ay = mo >= 3 ? y : y - 1;               // 학년도는 3월에 시작
  const sem = mo >= 3 && mo <= 7 ? 1 : 2;
  const url = 'https://open.neis.go.kr/hub/misTimetable?KEY=' + encodeURIComponent(env.NEIS_KEY)
    + '&Type=json&pIndex=1&pSize=100&ATPT_OFCDC_SC_CODE=' + encodeURIComponent(code.office)
    + '&SD_SCHUL_CODE=' + encodeURIComponent(code.school)
    + '&AY=' + ay + '&SEM=' + sem + '&ALL_TI_YMD=' + ymd
    + '&GRADE=' + grade + '&CLASS_NM=' + cls;
  const j = await fetchJSON(url);
  const rows = (j && j.misTimetable && j.misTimetable[1] && j.misTimetable[1].row) || [];
  return rows.map((r) => ({ perio: Number(r.PERIO) || 0, subject: String(r.ITRT_CNTNT || '').slice(0, 30) }))
    .filter((r) => r.subject)
    .sort((a, b) => a.perio - b.perio);
}

function rssPick(block, tag) {
  const m = block.match(new RegExp('<' + tag + '>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</' + tag + '>'));
  return m ? m[1].trim() : '';
}
function xmlDecode(s) {
  return s.replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
/* 교육 뉴스: 구글 뉴스 RSS가 데이터센터 IP에서 503을 돌려주는 경우가 있어(2026-12-05 실측)
   여러 무료 피드를 차례로 시도하고, 검색 피드가 아닐 때는 교육 키워드로 걸러 냅니다. */
const NEWS_KEY = /교육|학교|학생|교사|교원|수업|입시|수능|대학|급식|방학|과학|SW|AI|인공지능/;
// 발행 시각을 한국 시간 기준 '12.01' 모양으로 짧게 보냅니다.
function newsDate(s) {
  const t = Date.parse(s);
  if (!t) return String(s || '').slice(0, 16);
  const d = new Date(t + 9 * 3600 * 1000);
  return String(d.getUTCMonth() + 1).padStart(2, '0') + '.' + String(d.getUTCDate()).padStart(2, '0');
}
function newsFeeds() {
  const q = encodeURIComponent('교육 학교 과학교육');
  return [
    { name: 'google', url: 'https://news.google.com/rss/search?q=' + q + '&hl=ko&gl=KR&ceid=KR:ko', filter: false },
    { name: 'google-edu', url: 'https://news.google.com/rss/headlines/section/topic/EDUCATION?hl=ko&gl=KR&ceid=KR:ko', filter: false },
    { name: 'bing', url: 'https://www.bing.com/news/search?q=' + q + '&format=RSS&setlang=ko&cc=KR', filter: false },
    { name: 'yonhap', url: 'https://www.yna.co.kr/rss/news.xml', filter: true },
    { name: 'khan', url: 'https://www.khan.co.kr/rss/rssdata/total_news.xml', filter: true },
  ];
}
async function readFeed(feed) {
  const res = await fetch(feed.url, {
    headers: { 'User-Agent': NEWS_UA, Accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.8' },
  });
  if (!res.ok) throw new Error(feed.name + ' HTTP ' + res.status);
  const xml = await res.text();
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) && out.length < 8) {
    const title = xmlDecode(rssPick(m[1], 'title'));
    let link = xmlDecode(rssPick(m[1], 'link'));
    if (/bing\.com\/news\/apiclick/.test(link)) {      // Bing은 리다이렉트 주소를 주므로 원문 링크로 바꿉니다.
      const u = link.match(/[?&]url=([^&]+)/);
      if (u) { try { link = decodeURIComponent(u[1]); } catch (e) { /* 그대로 둡니다 */ } }
    }
    if (!title || !/^https?:\/\//.test(link)) continue;
    if (feed.filter && !NEWS_KEY.test(title)) continue;
    out.push({ title: title.slice(0, 120), link, date: newsDate(rssPick(m[1], 'pubDate')) });
  }
  if (!out.length) throw new Error(feed.name + ' empty');
  return out;
}
async function news() {
  const tried = [];
  for (const feed of newsFeeds()) {
    try {
      const items = await readFeed(feed);
      return { items, source: feed.name };
    } catch (e) {
      tried.push(String((e && e.message) || e));
    }
  }
  throw new Error(tried.join(' / ').slice(0, 160));
}

/* ── 오늘의 과학사 (한국어 위키백과 '오늘의 역사') · 저장소 주간 활동 (GitHub) ── */
const UA = 'svl-start-sync/1.0 (education start page)';
const NEWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const SCI_KEYS = /과학|발명|발견|물리|화학|생물|우주|천문|수학|의학|원자|로켓|실험|이론|망원경|위성|백신|컴퓨터/;

// 한국어 위키백과는 REST feed/onthisday를 아직 지원하지 않습니다(404 not_found — 2026-12-05 실측).
// 그래서 'M월 D일' 문서의 '사건·탄생·사망' 절에서 하루 기록을 뽑고, 과학 관련 항목을 먼저 골라 씁니다.
function wikiSection(html, id) {
  const head = html.search(new RegExp('<h2[^>]*id="' + id + '"'));
  if (head < 0) return '';
  const body = html.slice(head);
  const next = body.slice(1).search(/<h2[^>]*id="/);
  return next >= 0 ? body.slice(0, next + 1) : body;
}

async function scienceHistory(mmdd) {
  const page = Number(mmdd.slice(0, 2)) + '월 ' + Number(mmdd.slice(2, 4)) + '일';
  const url = 'https://ko.wikipedia.org/w/api.php?action=parse&page=' + encodeURIComponent(page)
    + '&prop=text&format=json&formatversion=2';
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const j = await res.json();
  const html = (j && j.parse && j.parse.text) || '';
  const EVENTS = [['사건', ''], ['탄생', '출생 · '], ['사망', '별세 · ']];
  const items = [];
  for (const [id, tag] of EVENTS) {
    const lis = wikiSection(html, id).match(/<li>[\s\S]*?<\/li>/g) || [];
    for (const raw of lis) {
      const text = xmlDecode(raw.replace(/<[^>]*>/g, '')).replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim();
      const lead = text.match(/^(?:기원전\s*)?\d{1,4}년/);
      if (!lead) continue;
      const body = text.slice(lead[0].length).replace(/^\s*[-–—]\s*/, '').trim();
      if (!body) continue;
      const hrefs = [...raw.matchAll(/href="\/wiki\/([^"#]+)"/g)].map((m) => m[1]);
      const pick = hrefs.find((h) => { try { return !/년$/.test(decodeURIComponent(h)); } catch (e) { return false; } });
      items.push({
        year: lead[0].replace(/년$/, '').trim(),
        text: (tag + body).slice(0, 120),
        link: 'https://ko.wikipedia.org/wiki/' + (pick || encodeURIComponent(page)),
        kind: id,
      });
    }
  }
  const sci = items.filter((e) => SCI_KEYS.test(e.text));
  const pick = sci.length ? sci : items.filter((e) => e.kind === '사건');
  return {
    date: mmdd,
    science: sci.length > 0,
    items: pick.slice(0, 5).map((e) => ({ year: e.year, text: e.text, link: e.link })),
  };
}

async function repoActivity() {
  const url = 'https://api.github.com/repos/CHANEWW/chaneww.github.io/stats/commit_activity';
  const headers = { 'User-Agent': UA, Accept: 'application/vnd.github+json' };
  let res = await fetch(url, { headers });
  if (res.status === 202) {                 // GitHub이 통계를 새로 계산 중이면 잠깐 뒤 한 번 더
    await new Promise((r) => setTimeout(r, 2000));
    res = await fetch(url, { headers });
  }
  if (res.status === 202) return { pending: true, weeks: [] };
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const j = await res.json();
  return { pending: false, weeks: (Array.isArray(j) ? j : []).map((w) => ({ total: w.total, week: w.week })) };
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
        return reply({ ok: true, service: SERVICE, version: 3, pinSet: !!env.START_PIN, absence: true, prefs: true });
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

      if (path === '/absence') {
        if (!env.START_PIN) return reply({ error: 'pin_unset' }, 503);
        const token = request.headers.get('X-Start-Token') || '';
        if (!safeEq(token, await tokenFor(env.START_PIN))) return reply({ error: 'unauthorized' }, 401);

        if (request.method === 'GET') {
          const raw = await env.START_KV.get(ABSENCE_KEY);
          return reply({ payload: raw ? JSON.parse(raw) : null });
        }
        if (request.method === 'PUT') {
          const text = await request.text();
          if (text.length > ABSENCE_MAX_BYTES) return reply({ error: 'too_large' }, 413);
          let body;
          try { body = JSON.parse(text); } catch (e) { return reply({ error: 'bad_json' }, 400); }
          const clean = sanitizeAbsence(body);
          if (!clean) return reply({ error: 'bad_body' }, 400);
          await env.START_KV.put(ABSENCE_KEY, JSON.stringify(clean));
          return reply({ ok: true, size: JSON.stringify(clean).length, savedAt: clean.savedAt });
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

      if (path === '/timetable' && request.method === 'GET') {
        if (!env.NEIS_KEY) return reply({ error: 'neis_key_unset' }, 503);
        const grade = parseInt(url.searchParams.get('grade'), 10);
        const cls = parseInt(url.searchParams.get('class'), 10);
        const ymd = String(url.searchParams.get('date') || kstYmd());
        if (!(grade >= 1 && grade <= 3) || !(cls >= 1 && cls <= 30) || !/^\d{8}$/.test(ymd)) {
          return reply({ error: 'bad_params' }, 400);
        }
        const cacheKey = 'tt:v2:' + ymd + ':' + grade + ':' + cls;
        const cached = await env.START_KV.get(cacheKey, 'json');
        if (cached) return reply(cached);
        try {
          const rows = await timetable(env, grade, cls, ymd);
          if (rows === null) return reply({ error: 'school_not_found' }, 404);
          // 나이스는 토요휴업일·방학 같은 날을 과목 자리에 그대로 넣어 보냅니다. 그건 수업이 아니므로
          // 목록에서 빼고, `note`로 사유만 전합니다(예: 토요휴업일).
          const NON_CLASS = /휴업일|공휴일|방학|재량휴업|수업없음/;
          const lessons = rows.filter((r) => !NON_CLASS.test(r.subject));
          const out = lessons.length ? { rows: lessons } : { rows: [], note: (rows[0] && rows[0].subject) || '' };
          if (lessons.length) await env.START_KV.put(cacheKey, JSON.stringify(out), { expirationTtl: 60 * 60 * 6 });
          return reply(out);
        } catch (e) {
          return reply({ error: 'neis_error' }, 502);
        }
      }

      if (path === '/news' && request.method === 'GET') {
        const cached = await env.START_KV.get('news:v5', 'json');
        if (cached) return reply(cached);
        try {
          const out = await news();
          if (out.items.length) await env.START_KV.put('news:v5', JSON.stringify(out), { expirationTtl: 60 * 30 });
          return reply(out);
        } catch (e) {
          return reply({ error: 'news_error', detail: String((e && e.message) || e).slice(0, 80) }, 502);
        }
      }

      if (path === '/science-history' && request.method === 'GET') {
        const mmdd = String(url.searchParams.get('date') || kstYmd().slice(4, 8));
        if (!/^\d{4}$/.test(mmdd)) return reply({ error: 'bad_date' }, 400);
        const key = 'sci:' + mmdd;
        const cached = await env.START_KV.get(key, 'json');
        if (cached) return reply(cached);
        try {
          const out = await scienceHistory(mmdd);
          if (out.items.length) await env.START_KV.put(key, JSON.stringify(out), { expirationTtl: 60 * 60 * 24 });
          return reply(out);
        } catch (e) {
          return reply({ error: 'history_error' }, 502);
        }
      }

      if ((path === '/activity' || path === '/repo-activity') && request.method === 'GET') {
        const cached = await env.START_KV.get('act:v1', 'json');
        if (cached) return reply(cached);
        try {
          const out = await repoActivity();
          if (!out.pending) await env.START_KV.put('act:v1', JSON.stringify(out), { expirationTtl: 60 * 60 * 6 });
          return reply(out);
        } catch (e) {
          return reply({ error: 'activity_error' }, 502);
        }
      }

      return reply({ error: 'not_found' }, 404);
    } catch (e) {
      return reply({ error: 'server' }, 500);
    }
  },
};
