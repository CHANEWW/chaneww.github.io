/* ============================================================
   피클로드 (Picklaude) — 화면 스크립트 (빌드 없음, 순수 JS)
   · 탭 3개: ① 작업 창구 ② 공유 대화방 ③ 커밋 로그
   · 모든 글자는 textContent 로 그려 저장된 HTML 이 실행되지 않습니다.
   · 작업·대화는 Cloudflare Worker(KV)에만 저장하고, PIN 은 이 기기에만 둡니다.
   ============================================================ */
(function () {
  'use strict';

  var DEFAULT_API = 'https://svl-pickle-desk.lovesyat.workers.dev';
  var COMMITS_API = 'https://api.github.com/repos/CHANEWW/chaneww.github.io/commits?per_page=20';
  var WORKLOG_URL = '../WORKLOG.md';
  var KEY = {
    pin: 'pickle-desk.pin.v1',
    api: 'pickle-desk.api.v1',
    auto: 'pickle-desk.auto.v1',
    interval: 'pickle-desk.interval.v1',
    tab: 'picklaude.tab.v1',
    filters: 'picklaude.filters.v1'
  };
  var STATUS_LABEL = { pending: '대기', running: '진행 중', blocked: '막힘', done: '완료', failed: '실패' };
  var STALE_AFTER_MS = 30 * 60 * 1000; /* 30분 넘게 업데이트 없으면 미진전 표시 */
  var PULSE_FRESH_MS = 25 * 60 * 1000; /* 최근 25분 안에 /pulse 를 부른 피클 = 초록불(Worker 가 20분에 한 번만 기록) */
  var PULSE_WARM_MS = 30 * 60 * 1000;  /* 25~30분 = 노랑불, 그 뒤는 회색불 */
  var AGE_TICK_MS = 20000;             /* 경과 시간·게이지를 20초마다 다시 계산 */
  var UNDO_MS = 5000;                  /* 지운 작업을 되살릴 수 있는 시간 */
  var TARGET_LABEL = { blue: '블루젤리', red: '레드젤리', claude: '클로드', cloud: '구름젤리', ricecake: '찰떡젤리' };
  var TARGET_EMOJI = { blue: '🔵', red: '🔴', claude: '🟠', cloud: '☁️', ricecake: '🍡' };
  var TARGETS = ['blue', 'red', 'claude', 'cloud', 'ricecake'];
  var SENDER_LABEL = { chanwoo: '찬우님', red: '레드젤리', blue: '블루젤리', claude: '클로드', cloud: '구름젤리', ricecake: '찰떡젤리' };
  var SENDER_AVATAR = { chanwoo: '찬', red: '🔴', blue: '🔵', claude: '✳', cloud: '☁️', ricecake: '🍡' };
  var MENTION_LABEL = { chanwoo: '@찬우님', red: '@레드젤리', blue: '@블루젤리', claude: '@클로드', cloud: '@구름젤리', ricecake: '@찰떡젤리' };
  var NAME_TO_ID = { '찬우님': 'chanwoo', '레드젤리': 'red', '블루젤리': 'blue', '클로드': 'claude', '구름젤리': 'cloud', '찰떡젤리': 'ricecake' };
  var CATEGORY_LABEL = {
    general: '일반', class: '수업', site: '사이트', life: '생활',
    task: '작업', briefing: '브리핑', idea: '아이디어', quick_action: '퀵 액션'
  };
  var CATEGORIES = ['general', 'class', 'site', 'life'];
  var TABS = ['work', 'chat', 'commits', 'rules'];
  var URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
  var MENTION_RE = /@(클로드|레드젤리|블루젤리|구름젤리|찰떡젤리|찬우님)/g;

  /* ── 작은 도구 ─────────────────────────────────────────── */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function storageSet(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* 사생활 모드 */ } }
  function storageDel(key) { try { localStorage.removeItem(key); } catch (e) { /* 무시 */ } }
  function saveFilters() {
    storageSet(KEY.filters, JSON.stringify({ ft: S.ft, fs: S.fs, fc: S.fc, query: S.query, sort: S.sort }));
  }
  function loadFilters() {
    try {
      var f = JSON.parse(storageGet(KEY.filters) || '{}') || {};
      if (['all'].concat(TARGETS).indexOf(f.ft) >= 0) S.ft = f.ft;
      if (['all', 'pending', 'running', 'blocked', 'stale', 'done', 'failed'].indexOf(f.fs) >= 0) S.fs = f.fs;
      if (['all'].concat(CATEGORIES).indexOf(f.fc) >= 0) S.fc = f.fc;
      if (typeof f.query === 'string') S.query = f.query.slice(0, 200);
      if (f.sort === 'oldest' || f.sort === 'newest') S.sort = f.sort;
    } catch (e) { /* 깨진 저장값은 무시 */ }
  }
  function isDevHost() {
    var h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  }
  function trimSlash(v) { return String(v || '').replace(/\/+$/, ''); }
  function dateOf(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? null : d; }
  function timeLabel(iso) {
    var d = dateOf(iso);
    if (!d) return '';
    return d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  }
  function fullLabel(iso) {
    var d = dateOf(iso);
    if (!d) return '';
    return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '. ' +
      d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  }
  function dayKey(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function dayLabel(iso, now) {
    var d = dateOf(iso);
    if (!d) return '';
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    var diff = Math.round((today - that) / 86400000);
    if (diff === 0) return '오늘';
    if (diff === 1) return '어제';
    return d.toLocaleDateString('ko-KR', {
      month: 'long', day: 'numeric', weekday: 'short',
      year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
    });
  }
  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function svgIcon(paths, size) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size || 16);
    svg.setAttribute('height', size || 16);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    paths.forEach(function (d) {
      var p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  /* 안전한 글자 붙이기: http(s) 주소만 <a>, @멘션만 강조하고 나머지는 글자 그대로. */
  function appendRich(parent, text) {
    var s = text == null ? '' : String(text);
    var re = /https?:\/\/[^\s<>"')\]]+|@(클로드|레드젤리|블루젤리|구름젤리|찰떡젤리|찬우님)/g;
    var last = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
      if (m[0].charAt(0) === '@') {
        parent.appendChild(make('span', 'mention-tag', m[0]));
      } else {
        var a = document.createElement('a');
        a.href = m[0];
        a.textContent = m[0];
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        parent.appendChild(a);
      }
      last = m.index + m[0].length;
    }
    if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
  }

  /* 안전한 마크다운 부분집합: 굵게·목록·코드 블록·링크만.
     전부 createElement + textContent 로 조립하고, 링크는 http(s)만 허용한다. */
  function appendInline(parent, text) {
    var s = String(text == null ? '' : text);
    var re = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`|https?:\/\/[^\s<>"')\]]+|@(클로드|레드젤리|블루젤리|구름젤리|찰떡젤리|찬우님)/g;
    var last = 0; var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
      if (m[1] !== undefined) {
        var a = document.createElement('a');
        a.href = m[2]; a.target = '_blank'; a.rel = 'noopener noreferrer';
        appendInline(a, m[1]); parent.appendChild(a);
      } else if (m[3] !== undefined) {
        var b = make('strong'); appendInline(b, m[3]); parent.appendChild(b);
      } else if (m[4] !== undefined) {
        parent.appendChild(make('code', 'md-code', m[4]));
      } else if (m[0].charAt(0) === '@') {
        parent.appendChild(make('span', 'mention-tag', m[0]));
      } else {
        var link = document.createElement('a');
        link.href = m[0]; link.textContent = m[0];
        link.target = '_blank'; link.rel = 'noopener noreferrer';
        parent.appendChild(link);
      }
      last = m.index + m[0].length;
    }
    if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
  }

  function appendMarkdown(parent, text) {
    var lines = String(text == null ? '' : text).split('\n');
    var list = null; var listTag = '';
    function closeList() { list = null; listTag = ''; }
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (/^\s*```/.test(line)) {
        closeList();
        var codeLines = [];
        i += 1;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { codeLines.push(lines[i]); i += 1; }
        var pre = make('pre', 'md-pre');
        pre.appendChild(make('code', null, codeLines.join('\n')));
        parent.appendChild(pre);
        continue;
      }
      var ul = /^\s*[-*·]\s+(.*)$/.exec(line);
      var ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (ul || ol) {
        var tag = ul ? 'ul' : 'ol';
        if (!list || listTag !== tag) { list = make(tag, 'md-list'); listTag = tag; parent.appendChild(list); }
        var li = make('li'); appendInline(li, (ul || ol)[1]); list.appendChild(li);
        continue;
      }
      closeList();
      if (!line.trim()) continue;
      var head = /^\s{0,3}(#{1,3})\s+(.*)$/.exec(line);
      var p = make(head ? 'p' : 'p', head ? 'md-head' : 'md-p');
      appendInline(p, head ? head[2] : line);
      parent.appendChild(p);
    }
  }

  /* 1,000자 넘는 글은 5줄만 보여주고 펼치기/접기. 펼침 상태는 새로고침에도 유지. */
  function appendTextBlock(parent, text, key) {
    var body = make('div', 'md');
    appendMarkdown(body, text);
    parent.appendChild(body);
    if (String(text || '').length <= 1000) return;
    var open = S.expandedTexts.has(key);
    body.classList.add('md-long');
    if (!open) body.classList.add('md-collapsed');
    var btn = make('button', 'md-toggle', open ? '접기' : '펼치기');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.addEventListener('click', function () {
      var nowOpen = body.classList.toggle('md-collapsed') === false;
      if (nowOpen) S.expandedTexts.add(key); else S.expandedTexts.delete(key);
      btn.textContent = nowOpen ? '접기' : '펼치기';
      btn.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
    });
    parent.appendChild(btn);
  }

  /* ── 상태 ─────────────────────────────────────────────── */
  var S = {
    api: '',
    pin: '',
    tab: 'work',
    tasks: [],
    prev: new Map(),
    fresh: new Map(),
    openResults: new Set(),
    ft: 'all',
    fs: 'all',
    fc: 'all',
    query: '',
    sort: 'newest',
    target: 'blue',
    category: 'general',
    auto: true,
    interval: 12000,
    conn: 'idle',
    lastSync: null,
    loading: false,
    sending: false,
    authBusy: false,
    timer: 0,
    view: 'lock',
    toastTimer: 0,
    error: '',
    chat: [],
    chatLoading: false,
    chatSending: false,
    chatState: 'idle',
    chatUnread: 0,
    chatSeenId: '',
    chatPinned: [],
    commits: [],
    commitsLoading: false,
    commitsState: 'idle',
    commitsLabel: '',
    commitsAt: null,
    pulse: {},
    agentPulse: null,
    summaryLoading: false,
    chatFocusId: '',
    expandedTexts: new Set(),
    pinnedOpen: true,
    ageTimer: 0,
    undo: null,
    undoTimer: 0,
    undoTick: 0
  };

  var el = {};

  function cacheDom() {
    el.lock = $('#lock');
    el.app = $('#app');
    el.lockForm = $('#lock-form');
    el.pin = $('#pin');
    el.unlock = $('#unlock');
    el.lockMsg = $('#lock-msg');
    el.conn = $('#conn');
    el.connText = $('#conn-text');
    el.sync = $('#sync');
    el.refresh = $('#refresh');
    el.openSettings = $('#open-settings');
    el.logout = $('#logout');
    el.tabbar = $('#tabbar');
    el.summaryBar = $('#summary-bar');
    el.viewWork = $('#view-work');
    el.viewChat = $('#view-chat');
    el.viewCommits = $('#view-commits');
    el.viewRules = $('#view-rules');
    el.targetSeg = $('#target-seg');
    el.catRow = $('#cat-row');
    el.input = $('#task-input');
    el.send = $('#send');
    el.targetFilters = $('#target-filters');
    el.statusFilters = $('#status-filters');
    el.categoryFilters = $('#category-filters');
    el.taskSearch = $('#task-search');
    el.taskSort = $('#task-sort');
    el.banner = $('#banner');
    el.bannerText = $('#banner-text');
    el.bannerRetry = $('#banner-retry');
    el.skeleton = $('#skeleton');
    el.list = $('#list');
    el.empty = $('#empty');
    el.emptyTitle = $('#empty-title');
    el.emptyBody = $('#empty-body');
    el.listCount = $('#list-count');
    el.fab = $('#fab');
    el.toast = $('#toast');
    el.undo = $('#undo');
    el.undoText = $('#undo-text');
    el.undoTime = $('#undo-time');
    el.undoBtn = $('#undo-btn');
    el.undoProgress = $('#undo-progress');
    el.dialog = $('#settings-dialog');
    el.apiInput = $('#api-input');
    el.autoToggle = $('#auto-toggle');
    el.intervalSelect = $('#interval-select');
    el.saveSettings = $('#save-settings');
    el.closeSettings = $('#close-settings');
    el.dialogLogout = $('#dialog-logout');
    el.chatList = $('#chat-list');
    el.chatPinned = $('#chat-pinned');
    el.chatEmpty = $('#chat-empty');
    el.chatCount = $('#chat-count');
    el.chatLive = $('#chat-live');
    el.chatForm = $('#chat-form');
    el.chatInput = $('#chat-input');
    el.chatSend = $('#chat-send');
    el.mentionRow = $('#mention-row');
    el.toggleGuide = $('#toggle-guide');
    el.chatGuide = $('#chat-guide');
    el.commitsList = $('#commits-list');
    el.commitsEmpty = $('#commits-empty');
    el.commitsSkeleton = $('#commits-skeleton');
    el.commitsSub = $('#commits-sub');
    el.commitsSource = $('#commits-source');
    el.commitsRefresh = $('#commits-refresh');
    el.commitsGithub = $('#commits-github');
  }

  /* ── API ──────────────────────────────────────────────── */
  function resolveApi() {
    var qs = new URLSearchParams(location.search);
    var override = qs.get('api');
    if (override && isDevHost() && /^https?:\/\/[^\s]+$/i.test(override)) {
      var cleaned = trimSlash(override);
      storageSet(KEY.api, cleaned);
      return cleaned;
    }
    return trimSlash(storageGet(KEY.api) || DEFAULT_API);
  }

  async function request(path, opts) {
    opts = opts || {};
    var headers = {};
    if (S.pin) headers['X-Desk-Pin'] = S.pin;
    var init = { method: opts.method || 'GET', headers: headers, cache: 'no-store' };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    var res;
    try {
      res = await fetch(S.api + path, init);
    } catch (e) {
      var net = new Error('network');
      net.status = 0;
      throw net;
    }
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var err = new Error((data && data.error) || 'http_' + res.status);
      err.status = res.status;
      err.code = data && data.error;
      throw err;
    }
    return data || {};
  }

  /* ── 보기 전환 ────────────────────────────────────────── */
  function setView(view) {
    S.view = view;
    el.lock.hidden = view !== 'lock';
    el.app.hidden = view !== 'app';
  }

  function showLock(message, tone) {
    setView('lock');
    stopTimer();
    stopAgeTicker();
    setLockMsg(message || '', tone);
    setTitle(0);
    window.setTimeout(function () { try { el.pin.focus(); } catch (e) { /* 무시 */ } }, 60);
  }

  function setLockMsg(message, tone) {
    el.lockMsg.textContent = message || '';
    el.lockMsg.className = 'lock-msg' + (tone ? ' ' + tone : '');
  }

  function showApp() {
    setView('app');
    setTab(initialTab(), true);
    startTimer();
    startAgeTicker();
  }

  function initialTab() {
    var hash = (location.hash || '').replace('#', '');
    if (TABS.indexOf(hash) >= 0) return hash;
    var saved = storageGet(KEY.tab);
    return TABS.indexOf(saved) >= 0 ? saved : 'work';
  }

  function setTitle(active) {
    document.title = active > 0 ? '(' + active + ') 피클로드' : '피클로드 (Picklaude)';
  }

  /* ── 탭 ──────────────────────────────────────────────── */
  function setTab(tab, silent) {
    if (TABS.indexOf(tab) < 0) tab = 'work';
    S.tab = tab;
    storageSet(KEY.tab, tab);
    if (history.replaceState) history.replaceState(null, '', '#' + tab);

    $$('#tabbar [data-tab]').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    });
    el.viewWork.hidden = tab !== 'work';
    el.viewChat.hidden = tab !== 'chat';
    el.viewCommits.hidden = tab !== 'commits';
    if (el.viewRules) el.viewRules.hidden = tab !== 'rules';

    if (tab === 'chat') {
      S.chatUnread = 0;
      renderTabBadges();
      if (!silent) refreshChat(false);
      /* 최신 글이 위에 있으므로 방을 열면 맨 위에서 시작합니다. */
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (tab === 'commits') {
      if (!silent || !S.commits.length) loadCommits();
    } else if (tab === 'rules') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      updateAges();
      if (!silent) refresh(true);
    }
    hideFabIfNeeded();
    el.fab.hidden = !(window.scrollY > 420);
  }

  function loadActiveTab(force) {
    if (S.tab === 'chat') refreshChat(!!force);
    else if (S.tab === 'commits') loadCommits();
    else refresh(!!force);
  }

  /* ── 경과 시간 · 30분 미진전 게이지 ──────────────────────
     대기 작업은 등록 시각부터, 진행 중·막힘 작업은 시작(마지막 상태 변경)
     시각부터 잽니다. 게이지 끝(100%)이 Worker v5 의 stale 기준 30분입니다. */
  function ageBase(task) {
    var created = dateOf(task.createdAt);
    if (task.status === 'pending') return created;
    var updated = dateOf(task.updatedAt);
    if (updated && (!created || updated.getTime() > created.getTime())) return updated;
    return created;
  }

  function ageSpan(ms) {
    var mins = Math.floor(ms / 60000);
    if (mins < 60) return mins + '분';
    var hours = Math.floor(mins / 60);
    var rest = mins % 60;
    if (hours < 24) return hours + '시간' + (rest ? ' ' + rest + '분' : '');
    return Math.floor(hours / 24) + '일 ' + (hours % 24) + '시간';
  }

  function ageText(kind, ms) {
    var verb = kind === 'pending' ? '등록' : '시작';
    if (ms < 60000) return '방금 ' + verb;
    var body = verb + ' 후 ' + ageSpan(ms);
    return ms >= STALE_AFTER_MS ? '⏰ ' + body + ' · 30분 초과' : '⏱ ' + body;
  }

  function ageState(ms) {
    if (ms >= STALE_AFTER_MS) return 'over';
    if (ms >= STALE_AFTER_MS * 0.6) return 'near';
    return 'calm';
  }

  function writeAge(node, kind, ms) {
    var state = ageState(ms);
    node.dataset.ageState = state;
    var label = node.querySelector('.age-label');
    if (label) label.textContent = ageText(kind, ms);
    var fill = node.querySelector('.age-fill');
    if (fill) fill.style.width = Math.min(100, Math.round((ms / STALE_AFTER_MS) * 100)) + '%';
    var limit = node.querySelector('.age-limit');
    if (limit) limit.textContent = state === 'over' ? '초과' : '30분';
    var track = node.querySelector('.age-track');
    if (track) {
      var mins = Math.max(0, Math.min(30, Math.floor(ms / 60000)));
      track.setAttribute('aria-valuenow', String(mins));
      track.setAttribute('aria-valuetext', ageText(kind, ms).replace(/^[⏱⏰]\s*/, ''));
    }
  }

  function buildAge(task) {
    var base = ageBase(task);
    if (!base) return null;
    var kind = task.status === 'pending' ? 'pending' : 'running';
    var wrap = make('div', 'task-age');
    wrap.dataset.ageBase = base.toISOString();
    wrap.dataset.ageKind = kind;
    var label = make('span', 'age-label');
    var track = make('span', 'age-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '30');
    track.title = '30분이 지나도 그대로면 미진전으로 표시돼요';
    var fill = make('span', 'age-fill');
    track.appendChild(fill);
    wrap.appendChild(label);
    wrap.appendChild(track);
    wrap.appendChild(make('span', 'age-limit', '30분'));
    writeAge(wrap, kind, Math.max(0, Date.now() - base.getTime()));
    return wrap;
  }

  function startAgeTicker() {
    stopAgeTicker();
    S.ageTimer = window.setInterval(function () {
      if (document.visibilityState !== 'visible' || S.view !== 'app') return;
      /* 접속 생존 표시('방금 · N분 전')는 탭과 상관없이 다시 계산한다. */
      updatePulseLabels();
      if (S.tab === 'work') updateAges();
    }, AGE_TICK_MS);
  }

  function stopAgeTicker() {
    if (S.ageTimer) window.clearInterval(S.ageTimer);
    S.ageTimer = 0;
  }

  /* 화면을 다시 그리지 않고 경과 시간만 갱신합니다. 30분을 넘어서면
     미진전 칩·필터 개수를 맞추기 위해 목록을 한 번 다시 그립니다. */
  function updateAges() {
    if (S.view !== 'app') return;
    var crossed = false;
    $$('#list .task-age').forEach(function (node) {
      var base = Date.parse(node.dataset.ageBase || '');
      if (!base) return;
      var before = node.dataset.ageState;
      writeAge(node, node.dataset.ageKind || 'pending', Math.max(0, Date.now() - base));
      if (before !== 'over' && node.dataset.ageState === 'over') crossed = true;
    });
    if (crossed) {
      renderConn();
      renderFilters();
      renderList();
    }
  }

  function isStaleTask(task, now) {
    if (task.stale === true) return true;
    if (task.status !== 'pending' && task.status !== 'running' && task.status !== 'blocked') return false;
    var at = dateOf(task.updatedAt || task.createdAt);
    return !!at && ((now || Date.now()) - at.getTime() > STALE_AFTER_MS);
  }

  /* 상단 상태 요약 바: 담당별 대기·막힘·미진전·미확인 멘션을 상시 표시한다.
     숫자는 /pulse(내용 없이 개수만) 기준이고, 아직 못 받았으면 지금 가진
     작업·대화 데이터로 계산해 먼저 보여준다. */
  function summaryCounts(target) {
    var p = S.pulse[target];
    if (p) {
      return {
        pending: p.pending || 0,
        blocked: p.blocked || 0,
        stale: p.stale || 0,
        mention: p.unacked_mentions || 0
      };
    }
    var out = { pending: 0, blocked: 0, stale: 0, mention: 0 };
    S.tasks.forEach(function (t) {
      if (t.target !== target) return;
      if (t.status === 'pending') out.pending += 1;
      if (t.status === 'blocked') out.blocked += 1;
      if (isStaleTask(t)) out.stale += 1;
    });
    var lastMineAt = 0;
    S.chat.forEach(function (m) {
      if (m.sender === target) lastMineAt = Math.max(lastMineAt, Date.parse(m.createdAt) || 0);
    });
    S.chat.forEach(function (m) {
      if (Array.isArray(m.mentions) && m.mentions.indexOf(target) >= 0
        && (Date.parse(m.createdAt) || 0) > lastMineAt) out.mention += 1;
    });
    return out;
  }

  /* 최근 /pulse 접속 상태 — 초록(25분 안) · 노랑(30분 안) · 회색(그 뒤·기록 없음).
     Worker v6 이전(agent_pulse 없음)이면 단정하지 않고 '—'로 둔다. */
  function pulseOf(target) {
    var name = TARGET_LABEL[target] || target;
    if (!S.agentPulse) {
      return {
        state: 'unknown', text: '—',
        title: name + ' · 접속 상태는 Worker v6 배포 뒤에 표시됩니다'
      };
    }
    var iso = S.agentPulse[target];
    var d = iso ? dateOf(iso) : null;
    if (!d) {
      return { state: 'off', text: '미접속', title: name + ' · /pulse 를 부른 기록이 아직 없습니다' };
    }
    var ms = Math.max(0, Date.now() - d.getTime());
    var text = ms < 60000 ? '방금' : ageSpan(ms) + ' 전';
    var state = ms <= PULSE_FRESH_MS ? 'fresh' : ms <= PULSE_WARM_MS ? 'warm' : 'off';
    return {
      state: state, text: text,
      title: name + ' · 최근 접속 ' + text + ' (' + fullLabel(iso) + ')'
    };
  }

  /* 화면을 다시 그리지 않고 생존 표시의 시간·색만 다시 계산합니다. */
  function updatePulseLabels() {
    if (!el.summaryBar) return;
    $$('.summary-live', el.summaryBar).forEach(function (chip) {
      var alive = pulseOf(chip.dataset.target);
      chip.dataset.state = alive.state;
      chip.title = alive.title;
      chip.setAttribute('aria-label', alive.title);
      var text = chip.querySelector('.live-text');
      if (text) text.textContent = alive.text;
    });
  }

  function renderSummary() {
    if (!el.summaryBar) return;
    var kinds = [
      ['pending', '대기'], ['blocked', '막힘'], ['stale', '미진전'], ['mention', '멘션']
    ];
    var frag = document.createDocumentFragment();
    TARGETS.forEach(function (target) {
      var countsFor = summaryCounts(target);
      var group = make('div', 'summary-group');
      group.dataset.target = target;
      var av = make('span', 'summary-av', TARGET_EMOJI[target]);
      av.setAttribute('aria-hidden', 'true');
      group.appendChild(av);
      group.appendChild(make('span', 'summary-name', TARGET_LABEL[target]));
      /* 최근 /pulse 접속 생존 표시: 25분 안 = 초록, 30분 안 = 노랑, 그 뒤·기록 없음 = 회색 */
      var alive = pulseOf(target);
      var live = make('span', 'summary-live');
      live.dataset.target = target;
      live.dataset.state = alive.state;
      live.title = alive.title;
      live.setAttribute('aria-label', alive.title);
      live.appendChild(make('i', 'live-dot'));
      live.appendChild(make('span', 'live-text', alive.text));
      group.appendChild(live);
      kinds.forEach(function (pair) {
        var kind = pair[0];
        var n = countsFor[kind] || 0;
        var btn = make('button', 'summary-badge is-' + kind + (n ? '' : ' is-zero'), pair[1] + ' ' + n);
        btn.type = 'button';
        btn.dataset.summaryTarget = target;
        btn.dataset.summaryKind = kind;
        var label = TARGET_LABEL[target] + ' ' + pair[1] + ' ' + n + '개' + (kind === 'mention' ? ' 대화방에서 보기' : ' 작업만 보기');
        btn.setAttribute('aria-label', label);
        btn.title = label;
        group.appendChild(btn);
      });
      frag.appendChild(group);
    });
    el.summaryBar.textContent = '';
    el.summaryBar.appendChild(frag);
  }

  async function refreshSummary() {
    if (S.summaryLoading || S.view !== 'app') return;
    S.summaryLoading = true;
    try {
      /* &ui=1: 화면이 스스로 부른 조회라 Worker 가 접속 기록으로 남기지 않는다. */
      var results = await Promise.all(TARGETS.map(function (target) {
        return request('/pulse?target=' + encodeURIComponent(target) + '&ui=1')
          .then(function (data) { return [target, data]; })
          .catch(function () { return [target, null]; });
      }));
      results.forEach(function (pair) {
        if (pair[1]) S.pulse[pair[0]] = pair[1];
      });
      renderSummary();
    } finally {
      S.summaryLoading = false;
    }
  }

  function focusChatMessage() {
    if (!S.chatFocusId) return;
    var node = document.querySelector('.msg[data-id="' + S.chatFocusId + '"]');
    if (!node) return;
    S.chatFocusId = '';
    node.classList.add('focus-flash');
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(function () { node.classList.remove('focus-flash'); }, 2600);
  }

  function openSummary(target, kind) {
    if (kind === 'mention') {
      var p = S.pulse[target];
      S.chatFocusId = (p && p.latest_unacked_mention_id) || '';
      setTab('chat');
      refreshChat(false).then(focusChatMessage);
      return;
    }
    S.ft = target;
    S.fs = kind;
    saveFilters();
    setTab('work');
    renderFilters();
    renderList();
    var y = el.list.getBoundingClientRect().top + window.scrollY - topbarHeight() - 8;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  }

  function renderTabBadges() {
    var pending = S.tasks.filter(function (t) { return t.status === 'pending'; }).length;
    var workBadge = $('[data-tab-count="work"]');
    workBadge.textContent = pending ? String(pending) : '';
    workBadge.classList.toggle('show', pending > 0);

    var chatBadge = $('[data-tab-count="chat"]');
    chatBadge.textContent = S.chatUnread ? String(S.chatUnread > 99 ? '99+' : S.chatUnread) : '';
    chatBadge.classList.toggle('show', S.chatUnread > 0);
  }

  /* ── 인증 ────────────────────────────────────────────── */
  async function submitPin(event) {
    if (event) event.preventDefault();
    if (S.authBusy) return;
    var pin = el.pin.value.trim();
    if (!pin) {
      setLockMsg('PIN을 입력해 주세요.', 'error');
      shake(el.pin);
      return;
    }
    S.authBusy = true;
    el.unlock.disabled = true;
    el.unlock.textContent = '확인 중…';
    setLockMsg('');
    try {
      S.api = resolveApi();
      S.pin = pin;
      await request('/auth', { method: 'POST', body: { pin: pin } });
      storageSet(KEY.pin, pin);
      el.pin.value = '';
      showApp();
      setLockMsg('');
      await refresh(true);
      loadActiveTab(true);
    } catch (err) {
      S.pin = '';
      storageDel(KEY.pin);
      if (err.status === 401) {
        setLockMsg('PIN이 맞지 않아요. 다시 확인해 주세요.', 'error');
        shake(el.pin);
        try { el.pin.select(); } catch (e) { /* 무시 */ }
      } else if (err.status === 0) {
        setLockMsg('서버에 연결할 수 없어요. Worker 주소를 확인해 주세요.', 'error');
      } else {
        setLockMsg('잠금을 풀지 못했어요 (' + (err.code || err.status) + ').', 'error');
      }
    } finally {
      S.authBusy = false;
      el.unlock.disabled = false;
      el.unlock.textContent = '잠금 해제';
    }
  }

  function clearPin() {
    S.pin = '';
    storageDel(KEY.pin);
  }

  function resetData() {
    S.tasks = [];
    S.prev = new Map();
    S.fresh = new Map();
    S.chat = [];
    S.chatUnread = 0;
    S.chatSeenId = '';
    S.conn = 'idle';
    S.lastSync = null;
    S.pulse = {};
    S.agentPulse = null;
    if (S.undo) { S.undo = null; hideUndo(); }
  }

  function requireReauth() {
    clearPin();
    resetData();
    showLock('PIN이 맞지 않아요. 다시 입력해 주세요.', 'error');
  }

  function doLogout() {
    if (S.undo) commitUndo(); /* 지우기 실행취소가 남아 있으면 서버에 반영하고 나갑니다 */
    clearPin();
    resetData();
    S.openResults = new Set();
    S.commits = [];
    if (el.dialog.open) el.dialog.close();
    showLock('로그아웃했어요. PIN을 다시 입력해 주세요.', 'ok');
  }

  /* ── 새로고침 (작업) ──────────────────────────────────── */
  async function refresh(silent) {
    if (S.loading || S.view !== 'app') return;
    S.loading = true;
    if (!silent) {
      S.conn = 'connecting';
      renderConn();
      renderList();
    }
    try {
      var data = await request('/tasks?target=all&status=all&limit=500');
      setTasks(Array.isArray(data.tasks) ? data.tasks : []);
      /* Worker v6 부터 /tasks 응답에 피클별 최근 접속 시각이 함께 온다.
         아직 v5 면 항목이 없어 null 로 남고, 화면은 조용히 '—' 로 둔다. */
      S.agentPulse = data.agent_pulse && typeof data.agent_pulse === 'object' ? data.agent_pulse : null;
      S.conn = 'online';
      S.lastSync = new Date();
      S.error = '';
    } catch (err) {
      if (err.status === 401) {
        requireReauth();
        return;
      }
      S.conn = 'error';
      S.error = err.status === 0 ? 'offline' : 'server';
    } finally {
      S.loading = false;
      renderAll();
      refreshSummary();
    }
  }

  function setTasks(tasks) {
    /* 실행취소 대기 중인 작업은 서버에 아직 남아 있으므로 목록에서 빼 둡니다. */
    var pendingUndoId = S.undo && S.undo.task ? S.undo.task.id : '';
    if (pendingUndoId) tasks = tasks.filter(function (t) { return t.id !== pendingUndoId; });
    var fresh = new Map();
    if (S.prev.size) {
      tasks.forEach(function (t) {
        var before = S.prev.get(t.id);
        if (before && (before.status !== t.status || before.reply !== t.reply || before.result !== t.result)) {
          fresh.set(t.id, Date.now() + 2600);
        }
      });
    }
    S.prev = new Map(tasks.map(function (t) { return [t.id, t]; }));
    S.tasks = tasks;
    if (fresh.size) {
      S.fresh = fresh;
      window.setTimeout(function () {
        var now = Date.now();
        S.fresh.forEach(function (until, id) { if (until <= now) S.fresh.delete(id); });
        renderList();
      }, 2750);
    }
  }

  function startTimer() {
    stopTimer();
    if (!S.auto) return;
    S.timer = window.setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      if (S.tab === 'work') refresh(true);
      else if (S.tab === 'chat') refreshChat(true);
      else refreshSummary();
    }, S.interval);
  }

  function stopTimer() {
    if (S.timer) window.clearInterval(S.timer);
    S.timer = 0;
  }

  /* ── 보내기 · 지우기 · 복사 (작업) ────────────────────── */
  async function sendTask() {
    var text = el.input.value.trim();
    if (!text || S.sending || S.view !== 'app') return;
    S.sending = true;
    updateSendButton();
    try {
      var data = await request('/tasks', {
        method: 'POST',
        body: { target: S.target, task: text, category: S.category }
      });
      el.input.value = '';
      autoGrow(el.input);
      if (data.task) {
        S.tasks = [data.task].concat(S.tasks);
        S.prev.set(data.task.id, data.task);
        S.fresh.set(data.task.id, Date.now() + 2600);
      }
      S.ft = 'all';
      S.fs = 'all';
      S.fc = 'all';
      S.query = '';
      if (el.taskSearch) el.taskSearch.value = '';
      saveFilters();
      S.conn = 'online';
      S.lastSync = new Date();
      renderAll();
      toast(TARGET_LABEL[S.target] + '에게 맡겼어요');
      var card = data.task ? el.list.querySelector('[data-id="' + data.task.id + '"]') : null;
      if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      if (err.status === 401) {
        requireReauth();
        return;
      }
      toast(err.status === 0 ? '서버에 연결할 수 없어요. 연결을 확인해 주세요.' : '보내지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
    } finally {
      S.sending = false;
      updateSendButton();
      try { el.input.focus(); } catch (e) { /* 무시 */ }
    }
  }

  /* ── 지우기 · 실행취소 (작업) ───────────────────────────
     지운 카드는 곧바로 화면에서 빼되 서버에는 5초 뒤에 지웁니다.
     그 사이 [실행취소](Ctrl/⌘+Z)를 누르면 서버를 건드리지 않고 되살아납니다. */
  function hideUndo() {
    window.clearTimeout(S.undoTimer);
    window.clearInterval(S.undoTick);
    S.undoTimer = 0;
    S.undoTick = 0;
    el.undo.hidden = true;
  }

  function updateUndoTick() {
    if (!S.undo) return;
    var left = Math.max(0, S.undo.until - Date.now());
    el.undoTime.textContent = Math.ceil(left / 1000) + '초';
    if (el.undoProgress) el.undoProgress.style.width = Math.round((left / UNDO_MS) * 100) + '%';
  }

  function startUndo(task) {
    S.undo = { task: task, until: Date.now() + UNDO_MS };
    el.undoText.textContent = '작업을 지웠어요';
    el.undo.hidden = false;
    updateUndoTick();
    window.clearTimeout(S.undoTimer);
    window.clearInterval(S.undoTick);
    S.undoTimer = window.setTimeout(commitUndo, UNDO_MS);
    S.undoTick = window.setInterval(updateUndoTick, 200);
  }

  function putBackTask(task) {
    S.tasks = S.tasks.filter(function (t) { return t.id !== task.id; });
    S.tasks.unshift(task);
    S.prev.set(task.id, task);
    S.fresh.set(task.id, Date.now() + 2600);
  }

  function undoDelete() {
    if (!S.undo) return;
    var task = S.undo.task;
    S.undo = null;
    hideUndo();
    putBackTask(task);
    renderAll();
    toast('되살렸어요');
  }

  function commitUndo() {
    if (!S.undo) return;
    var task = S.undo.task;
    S.undo = null;
    hideUndo();
    request('/tasks/' + encodeURIComponent(task.id), { method: 'DELETE' }).catch(function (err) {
      if (err.status === 404) return;
      if (err.status === 401) { requireReauth(); return; }
      putBackTask(task);
      renderAll();
      toast('지우지 못했어요. 연결을 확인해 주세요.', true);
    });
  }

  /* 창을 닫거나 다른 곳으로 나가면 남은 실행취소는 곧바로 서버에 반영합니다. */
  function flushUndoOnExit() {
    if (!S.undo) return;
    var task = S.undo.task;
    S.undo = null;
    hideUndo();
    try {
      var sent = fetch(S.api + '/tasks/' + encodeURIComponent(task.id), {
        method: 'DELETE',
        keepalive: true,
        cache: 'no-store',
        headers: S.pin ? { 'X-Desk-Pin': S.pin } : {}
      });
      if (sent && sent.catch) sent.catch(function () { /* 창을 닫으며 실패하면 작업은 서버에 그대로 남습니다 */ });
    } catch (e) { /* 무시 */ }
  }

  function deleteTask(id) {
    var task = S.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task || S.view !== 'app') return;
    if (S.undo) commitUndo(); /* 앞서 지운 작업이 있으면 먼저 서버에 반영 */
    S.tasks = S.tasks.filter(function (t) { return t.id !== id; });
    S.prev.delete(id);
    S.fresh.delete(id);
    S.openResults.delete(id);
    renderAll();
    startUndo(task);
  }

  async function copyTask(id, button) {
    var task = S.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task) return;
    var text = (task.result && task.result.trim()) || (task.reply && task.reply.trim()) || task.task || '';
    var ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
    }
    toast(ok ? '복사했어요' : '복사하지 못했어요. 길게 눌러 선택해 주세요.', !ok);
    if (ok && button) {
      var label = button.querySelector('.copy-label');
      if (label) {
        var old = label.textContent;
        label.textContent = '복사됨';
        window.setTimeout(function () { label.textContent = old; }, 1400);
      }
    }
  }

  /* ── 그리기 (작업) ───────────────────────────────────── */
  function renderAll() {
    renderConn();
    renderFilters();
    renderList();
    renderTabBadges();
    renderSummary();
  }

  function renderConn() {
    var label = { online: '연결됨', connecting: '연결 중', error: '연결 끊김', idle: '연결 안 됨' }[S.conn] || '연결 안 됨';
    el.conn.dataset.state = S.conn;
    el.connText.textContent = label;

    var active = 0;
    S.tasks.forEach(function (t) { if (t.status === 'pending' || t.status === 'running' || t.status === 'blocked') active += 1; });
    var parts = [];
    if (S.lastSync && S.conn === 'online') parts.push('· ' + timeLabel(S.lastSync.toISOString()) + ' 동기화');
    if (active > 0) parts.push('· ' + active + '개 남음');
    el.sync.textContent = parts.join(' ');
    setTitle(active);

    var showBanner = S.conn === 'error';
    el.banner.hidden = !showBanner;
    if (showBanner) {
      el.bannerText.textContent = S.error === 'offline'
        ? '오프라인 상태예요. 연결되면 다시 불러올게요.'
        : '서버에 연결할 수 없어요. 자동으로 다시 시도하고 있어요.';
    }
  }

  function counts() {
    var byStatus = { all: S.tasks.length, pending: 0, running: 0, blocked: 0, stale: 0, done: 0, failed: 0 };
    var byTarget = { all: S.tasks.length, blue: 0, red: 0, claude: 0, cloud: 0, ricecake: 0 };
    S.tasks.forEach(function (t) {
      if (byStatus[t.status] != null) byStatus[t.status] += 1;
      if (isStaleTask(t)) byStatus.stale += 1;
      if (byTarget[t.target] != null) byTarget[t.target] += 1;
    });
    return { status: byStatus, target: byTarget };
  }

  function renderFilters() {
    var c = counts();
    $$('[data-ft]', el.targetFilters).forEach(function (btn) {
      var on = btn.getAttribute('data-ft') === S.ft;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var badge = btn.querySelector('.ccount');
      var n = c.target[btn.getAttribute('data-ft')] || 0;
      if (badge) badge.textContent = n ? String(n) : '';
    });
    $$('[data-fs]', el.statusFilters).forEach(function (btn) {
      var on = btn.getAttribute('data-fs') === S.fs;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var badge = btn.querySelector('.ccount');
      var n = c.status[btn.getAttribute('data-fs')] || 0;
      if (badge) badge.textContent = n ? String(n) : '';
    });
    if (el.categoryFilters) $$('[data-fc]', el.categoryFilters).forEach(function (btn) {
      var on = btn.getAttribute('data-fc') === S.fc;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function visibleTasks() {
    var q = S.query.trim().toLowerCase();
    var out = S.tasks.filter(function (t) {
      if (S.ft !== 'all' && t.target !== S.ft) return false;
      if (S.fs === 'stale') { if (!isStaleTask(t)) return false; }
      else if (S.fs !== 'all' && t.status !== S.fs) return false;
      if (S.fc !== 'all' && t.category !== S.fc) return false;
      if (q) {
        var hay = [t.task, t.reply, t.result, TARGET_LABEL[t.target], CATEGORY_LABEL[t.category]]
          .join('\n').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    out.sort(function (a, b) {
      var diff = (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
      return S.sort === 'oldest' ? diff : -diff;
    });
    return out;
  }
  function filtersActive() {
    return S.ft !== 'all' || S.fs !== 'all' || S.fc !== 'all' || !!S.query.trim();
  }

  function renderList() {
    var visible = visibleTasks();
    var loadingFirst = !S.tasks.length && (S.loading || S.conn === 'connecting');
    el.skeleton.hidden = !loadingFirst;
    el.list.hidden = loadingFirst;

    if (loadingFirst) {
      el.empty.hidden = true;
      el.listCount.textContent = '작업을 불러오는 중…';
      el.list.textContent = '';
      return;
    }

    el.listCount.textContent = visible.length + '개 작업' + (filtersActive() ? ' · 필터 적용' : '') + (S.sort === 'oldest' ? ' · 오래된 순' : '');
    var isFiltered = filtersActive();
    var isEmpty = visible.length === 0;
    el.empty.hidden = !isEmpty;
    el.list.hidden = isEmpty;
    if (isEmpty) {
      var failed = !isFiltered && S.conn === 'error';
      el.emptyTitle.textContent = failed ? '작업을 불러오지 못했어요' : isFiltered ? '조건에 맞는 작업이 없어요' : '아직 작업이 없어요';
      el.emptyBody.textContent = failed
        ? '연결되면 자동으로 다시 시도해요. 위의 다시 시도 버튼을 눌러도 돼요.'
        : isFiltered
          ? '필터를 전체로 바꿔 보세요.'
          : '위 입력창에서 담당을 골라 첫 작업을 맡겨 보세요.';
    }

    el.list.textContent = '';
    if (!visible.length) return;

    var frag = document.createDocumentFragment();
    var now = new Date();
    var lastDay = null;
    visible.forEach(function (task) {
      var d = dateOf(task.createdAt) || now;
      var key = dayKey(d);
      if (key !== lastDay) {
        var sep = make('div', 'day-sep');
        sep.appendChild(make('span', null, dayLabel(task.createdAt, now)));
        frag.appendChild(sep);
        lastDay = key;
      }
      frag.appendChild(buildCard(task));
    });
    el.list.appendChild(frag);
  }

  function buildCard(task) {
    var target = TARGET_LABEL[task.target] ? task.target : 'blue';
    var card = make('article', 'task');
    card.dataset.id = task.id;
    card.dataset.target = target;
    if ((S.fresh.get(task.id) || 0) > Date.now()) card.classList.add('fresh');

    var head = make('div', 'task-head');
    var who = make('span', 'who who-' + target);
    who.appendChild(make('i', 'ag'));
    who.appendChild(document.createTextNode(TARGET_LABEL[target]));
    head.appendChild(who);

    var badge = make('span', 'badge badge-' + (STATUS_LABEL[task.status] ? task.status : 'pending'));
    if (task.status === 'running') badge.appendChild(make('span', 'pulse'));
    badge.appendChild(document.createTextNode(STATUS_LABEL[task.status] || task.status));
    head.appendChild(badge);

    var isStale = isStaleTask(task);
    if (isStale) head.appendChild(make('span', 'stale-chip', '⏰ 30분+ 미진전'));

    var cat = CATEGORY_LABEL[task.category] || task.category;
    if (cat) head.appendChild(make('span', 'cat', cat));

    var time = make('time', 'task-time', timeLabel(task.createdAt));
    time.dateTime = task.createdAt || '';
    time.title = fullLabel(task.createdAt);
    head.appendChild(time);

    var del = make('button', 'task-menu');
    del.type = 'button';
    del.dataset.action = 'delete';
    del.setAttribute('aria-label', '이 작업 지우기');
    del.title = '지우기';
    del.appendChild(svgIcon(['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'], 15));
    head.appendChild(del);
    card.appendChild(head);

    if (task.status === 'pending' || task.status === 'running' || task.status === 'blocked') {
      var age = buildAge(task);
      if (age) card.appendChild(age);
    }

    if (task.task) {
      var text = make('div', 'task-text');
      appendTextBlock(text, task.task, 'task:' + task.id);
      card.appendChild(text);
    }

    var reply = (task.reply || '').trim();
    if (reply) {
      var bubble = make('div', 'reply' + (task.status === 'failed' ? ' failed' : task.status === 'blocked' ? ' blocked' : ''));
      appendTextBlock(bubble, reply, 'reply:' + task.id);
      card.appendChild(bubble);
    } else if (task.status === 'pending' || task.status === 'running' || task.status === 'blocked') {
      var wait = make('div', 'reply waiting');
      var dots = make('span', 'typing');
      dots.setAttribute('aria-hidden', 'true');
      dots.appendChild(make('i'));
      dots.appendChild(make('i'));
      dots.appendChild(make('i'));
      wait.appendChild(dots);
      wait.appendChild(document.createTextNode(task.status === 'running' ? '작업하고 있어요' : task.status === 'blocked' ? '막혀 있어요 — 확인이 필요해요' : '아직 확인하지 않았어요'));
      card.appendChild(wait);
    }

    var result = (task.result || '').trim();
    if (result) {
      var details = document.createElement('details');
      details.className = 'result';
      details.open = S.openResults.has(task.id);
      var summary = document.createElement('summary');
      summary.appendChild(document.createTextNode('결과 보기'));
      summary.appendChild(svgIcon(['m6 9 6 6 6-6'], 14)).classList.add('arrow');
      details.appendChild(summary);

      var body = make('div', 'result-body');
      var tools = make('div', 'result-tools');
      var copy = make('button', 'copy-btn');
      copy.type = 'button';
      copy.dataset.action = 'copy';
      copy.appendChild(svgIcon(['M9 9h10v10H9z', 'M5 15V5h10'], 13));
      var copyLabel = make('span', 'copy-label', '복사');
      copy.appendChild(copyLabel);
      tools.appendChild(copy);
      body.appendChild(tools);
      var bodyText = make('div');
      appendTextBlock(bodyText, result, 'result:' + task.id);
      body.appendChild(bodyText);
      details.appendChild(body);
      details.addEventListener('toggle', function () {
        if (details.open) S.openResults.add(task.id);
        else S.openResults.delete(task.id);
      });
      card.appendChild(details);
    }

    if (task.updatedAt && task.updatedAt !== task.createdAt) {
      card.appendChild(make('p', 'task-meta', timeLabel(task.updatedAt) + ' 업데이트'));
    }
    return card;
  }

  /* ── 입력 · 필터 동작 (작업) ──────────────────────────── */
  function autoGrow(node) {
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = Math.min(node.scrollHeight, 160) + 'px';
  }

  function updateSendButton() {
    el.send.disabled = S.sending || !el.input.value.trim();
    el.send.classList.toggle('sending', S.sending);
    el.send.setAttribute('aria-label', S.sending ? '보내는 중' : '전송');
  }

  function setTarget(target) {
    S.target = TARGETS.indexOf(target) >= 0 ? target : 'blue';
    $$('[data-target]', el.targetSeg).forEach(function (btn) {
      var on = btn.getAttribute('data-target') === S.target;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    el.input.placeholder = TARGET_LABEL[S.target] + '에게 맡길 일';
  }

  function setCategory(category) {
    S.category = CATEGORIES.indexOf(category) >= 0 ? category : 'general';
    $$('[data-cat]', el.catRow).forEach(function (btn) {
      var on = btn.getAttribute('data-cat') === S.category;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function setFilterTarget(value) {
    S.ft = ['all'].concat(TARGETS).indexOf(value) >= 0 ? value : 'all';
    saveFilters();
    renderFilters();
    renderList();
  }

  function setFilterStatus(value) {
    S.fs = ['all', 'pending', 'running', 'blocked', 'stale', 'done', 'failed'].indexOf(value) >= 0 ? value : 'all';
    saveFilters();
    renderFilters();
    renderList();
  }

  function setFilterCategory(value) {
    S.fc = ['all'].concat(CATEGORIES).indexOf(value) >= 0 ? value : 'all';
    saveFilters();
    renderFilters();
    renderList();
  }

  function toast(message, isError) {
    el.toast.textContent = message;
    el.toast.className = 'toast' + (isError ? ' error' : '');
    el.toast.hidden = false;
    window.clearTimeout(S.toastTimer);
    S.toastTimer = window.setTimeout(function () { el.toast.hidden = true; }, 2600);
  }

  function shake(node) {
    node.classList.remove('shake');
    void node.offsetWidth;
    node.classList.add('shake');
    window.setTimeout(function () { node.classList.remove('shake'); }, 500);
  }

  /* ── 공유 대화방 ──────────────────────────────────────── */
  /* 최신 글이 목록 맨 위에 쌓입니다. 위쪽(최신)이 보이는지만 보고,
     아래로 내려 옛 글을 읽는 중에는 화면을 건드리지 않습니다. */
  function topbarHeight() {
    var bar = document.querySelector('.topbar');
    return bar ? bar.getBoundingClientRect().height : 0;
  }

  function chatTopVisible() {
    var rect = el.chatList.getBoundingClientRect();
    return rect.top >= topbarHeight() - 8 && rect.top < window.innerHeight - 120;
  }

  function scrollChatTop(smooth) {
    if (S.tab !== 'chat') return;
    var y = el.chatList.getBoundingClientRect().top + window.scrollY - topbarHeight() - 10;
    window.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
  }

  async function refreshChat(silent) {
    if (S.chatLoading || S.view !== 'app') return;
    S.chatLoading = true;
    if (!silent) {
      S.chatState = 'loading';
      renderChatState();
      if (!S.chat.length) renderChat();
    }
    try {
      var data = await request('/chat?limit=100');
      S.chatPinned = Array.isArray(data.pinned) ? data.pinned : [];
      setChat(Array.isArray(data.messages) ? data.messages : []);
      S.chatState = 'online';
    } catch (err) {
      if (err.status === 401) { requireReauth(); return; }
      S.chatState = 'error';
    } finally {
      S.chatLoading = false;
      renderChatState();
      renderChat();
      refreshSummary();
    }
  }

  function setChat(messages) {
    var newest = messages.length ? messages[messages.length - 1] : null;
    var newestId = newest ? newest.id : '';
    if (!S.chatSeenId) S.chatSeenId = newestId;
    if (S.tab !== 'chat' && newestId && newestId !== S.chatSeenId) {
      var known = {};
      S.chat.forEach(function (m) { known[m.id] = true; });
      var added = messages.filter(function (m) { return !known[m.id]; }).length;
      if (added) S.chatUnread += added;
    }
    if (S.tab === 'chat') S.chatSeenId = newestId;
    S.chat = messages;
    renderTabBadges();
  }

  function renderChatState() {
    var map = {
      idle: ['대기', 'idle'],
      loading: ['확인 중', 'loading'],
      online: ['연결됨', 'online'],
      error: ['끊김', 'error']
    };
    var m = map[S.chatState] || map.idle;
    el.chatLive.dataset.state = m[1];
    el.chatLive.querySelector('span').textContent = m[0];
  }

  function supersededByMap() {
    var map = {};
    S.chat.concat(S.chatPinned).forEach(function (m) {
      if (m.supersedes_id) map[m.supersedes_id] = m.id;
      if (m.superseded_by) map[m.id] = m.superseded_by;
    });
    return map;
  }

  function renderPinned() {
    if (!el.chatPinned) return;
    var sup = supersededByMap();
    var pinned = S.chatPinned.filter(function (m) { return !sup[m.id]; });
    /* 서버가 pinned 를 안 주는 구버전이면 목록 안에서 고정 글을 찾는다. */
    if (!pinned.length) pinned = S.chat.filter(function (m) { return m.pinned && !sup[m.id]; });
    el.chatPinned.hidden = !pinned.length;
    el.chatPinned.textContent = '';
    if (!pinned.length) return;
    var pinnedHead = make('div', 'pinned-head');
    pinnedHead.appendChild(make('p', 'pinned-title', '📌 고정된 규약 (' + pinned.length + '개)'));
    var pinnedToggle = make('button', 'md-toggle', S.pinnedOpen ? '접기' : '펼치기');
    pinnedToggle.type = 'button';
    pinnedToggle.setAttribute('aria-expanded', S.pinnedOpen ? 'true' : 'false');
    pinnedToggle.addEventListener('click', function () { S.pinnedOpen = !S.pinnedOpen; renderPinned(); });
    pinnedHead.appendChild(pinnedToggle);
    el.chatPinned.appendChild(pinnedHead);
    if (S.pinnedOpen) pinned.slice().reverse().forEach(function (m) { el.chatPinned.appendChild(buildMessage(m)); });
  }

  function renderChat() {
    renderPinned();
    el.chatCount.textContent = S.chat.length + '개';
    el.chatEmpty.hidden = S.chat.length > 0 || S.chatState === 'loading';
    el.chatList.hidden = false;

    if (!S.chat.length) {
      el.chatList.textContent = '';
      return;
    }
    var frag = document.createDocumentFragment();
    /* 최신 글이 위: 서버는 오래된 순으로 주므로 뒤에서부터 그립니다. */
    for (var i = S.chat.length - 1; i >= 0; i -= 1) frag.appendChild(buildMessage(S.chat[i]));
    el.chatList.textContent = '';
    el.chatList.appendChild(frag);
    focusChatMessage();
  }

  function buildMessage(msg) {
    var sender = SENDER_LABEL[msg.sender] ? msg.sender : 'chanwoo';
    var row = make('article', 'msg');
    row.dataset.sender = sender;
    row.dataset.id = msg.id;

    row.appendChild(make('div', 'msg-av', SENDER_AVATAR[sender] || '·'));

    var body = make('div', 'msg-body');
    var head = make('div', 'msg-head');
    head.appendChild(make('span', 'msg-name', SENDER_LABEL[sender]));
    var time = make('time', 'msg-time', timeLabel(msg.createdAt));
    time.dateTime = msg.createdAt || '';
    time.title = fullLabel(msg.createdAt);
    head.appendChild(time);

    var sup = supersededByMap();
    if (msg.pinned && !sup[msg.id]) head.appendChild(make('span', 'msg-badge pinned', '📌 고정'));
    if (msg.supersedes_id) head.appendChild(make('span', 'msg-badge correction', '정정 글'));
    if (sup[msg.id]) {
      row.classList.add('superseded');
      head.appendChild(make('span', 'msg-badge old', '구버전 — 정정됨'));
    }
    var pin = make('button', 'msg-pin' + (msg.pinned ? ' on' : ''));
    pin.type = 'button';
    pin.dataset.action = 'pin-chat';
    pin.setAttribute('aria-label', msg.pinned ? '고정 해제' : '이 글 고정');
    pin.title = msg.pinned ? '고정 해제' : '고정';
    pin.textContent = '📌';
    head.appendChild(pin);

    var del = make('button', 'msg-del');
    del.type = 'button';
    del.dataset.action = 'delete-chat';
    del.setAttribute('aria-label', '이 메시지 지우기');
    del.title = '지우기';
    del.appendChild(svgIcon(['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'], 13));
    body.appendChild(head);
    row.appendChild(body);
    head.appendChild(del);

    var text = make('div', 'msg-text');
    appendTextBlock(text, msg.text, 'msg:' + msg.id);
    body.appendChild(text);
    return row;
  }

  function insertMention(who) {
    var label = MENTION_LABEL[who] || '';
    if (!label) return;
    var node = el.chatInput;
    var start = node.selectionStart != null ? node.selectionStart : node.value.length;
    var end = node.selectionEnd != null ? node.selectionEnd : node.value.length;
    var before = node.value.slice(0, start);
    var after = node.value.slice(end);
    var needSpace = before.length > 0 && !/\s$/.test(before);
    var insert = (needSpace ? ' ' : '') + label + ' ';
    node.value = before + insert + after;
    var pos = (before + insert).length;
    try { node.focus(); node.setSelectionRange(pos, pos); } catch (e) { /* 무시 */ }
    updateChatSend();
    autoGrow(node);
  }

  function updateChatSend() {
    el.chatSend.disabled = S.chatSending || !el.chatInput.value.trim();
    el.chatSend.classList.toggle('sending', S.chatSending);
  }

  function extractMentions(text) {
    var out = [];
    MENTION_RE.lastIndex = 0;
    var m;
    while ((m = MENTION_RE.exec(text)) !== null) {
      var who = NAME_TO_ID[m[1]] || 'chanwoo';
      if (out.indexOf(who) < 0) out.push(who);
    }
    return out;
  }

  async function sendChat(event) {
    if (event) event.preventDefault();
    var text = el.chatInput.value.trim();
    if (!text || S.chatSending || S.view !== 'app') return;
    S.chatSending = true;
    updateChatSend();
    try {
      var data = await request('/chat', {
        method: 'POST',
        body: { sender: 'chanwoo', text: text, mentions: extractMentions(text) }
      });
      el.chatInput.value = '';
      autoGrow(el.chatInput);
      if (data.message) {
        S.chat = S.chat.concat([data.message]);
        S.chatSeenId = data.message.id;
      }
      S.chatState = 'online';
      renderChatState();
      renderChat();
      renderTabBadges();
      if (!chatTopVisible()) scrollChatTop(true);
    } catch (err) {
      if (err.status === 401) { requireReauth(); return; }
      toast(err.status === 0 ? '서버에 연결할 수 없어요.' : '메시지를 보내지 못했어요.', true);
    } finally {
      S.chatSending = false;
      updateChatSend();
      try { el.chatInput.focus(); } catch (e) { /* 무시 */ }
    }
  }

  async function deleteChat(id) {
    var msg = S.chat.filter(function (m) { return m.id === id; })[0];
    if (!msg) return;
    var ok = window.confirm('이 메시지를 대화방에서 지울까요?\n되돌릴 수 없어요.');
    if (!ok) return;
    try {
      await request('/chat/' + encodeURIComponent(id), { method: 'DELETE' });
    } catch (err) {
      if (err.status !== 404) {
        toast('지우지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
        return;
      }
    }
    S.chat = S.chat.filter(function (m) { return m.id !== id; });
    S.chatPinned = S.chatPinned.filter(function (m) { return m.id !== id; });
    renderChat();
    toast('지웠어요');
  }

  async function togglePinChat(id) {
    var msg = S.chat.concat(S.chatPinned).filter(function (m) { return m.id === id; })[0];
    if (!msg) return;
    try {
      var data = await request('/chat/' + encodeURIComponent(id), {
        method: 'PATCH', body: { pinned: !msg.pinned }
      });
      var next = data.message || msg;
      S.chat = S.chat.map(function (m) { return m.id === id ? Object.assign({}, m, next) : m; });
      S.chatPinned = next.pinned
        ? S.chatPinned.filter(function (m) { return m.id !== id; }).concat([next])
        : S.chatPinned.filter(function (m) { return m.id !== id; });
      renderChat();
      toast(next.pinned ? '고정했어요' : '고정을 풀었어요');
    } catch (err) {
      if (err.status === 401) { requireReauth(); return; }
      toast(err.code === 'too_many_pinned' ? '고정은 최대 10개까지예요.'
        : '고정하지 못했어요. Worker 재배포(v5)가 됐는지 확인해 주세요.', true);
    }
  }

  function toggleGuide() {
    var open = el.chatGuide.hidden;
    el.chatGuide.hidden = !open;
    el.toggleGuide.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* ── 커밋 로그 ────────────────────────────────────────── */
  async function fetchJson(url) {
    var res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!res.ok) throw new Error('http_' + res.status);
    return res.json();
  }

  /* WORKLOG.md 에 아직 없는 커밋은 GitHub 커밋 API 로 변경 파일을 받아 6시간 캐시한다. */
  var FILES_CACHE_KEY = 'picklaude.commitfiles.v1';
  var FILES_TTL = 6 * 3600 * 1000;

  function readFilesCache() {
    try { return JSON.parse(storageGet(FILES_CACHE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function fileCacheGet(sha) {
    var c = readFilesCache()[sha];
    return c && typeof c.at === 'number' && (Date.now() - c.at < FILES_TTL) ? c.files : null;
  }

  function fileCacheSet(sha, files) {
    var cache = readFilesCache();
    cache[sha] = { files: files, at: Date.now() };
    var keys = Object.keys(cache);
    if (keys.length > 60) {
      keys.sort(function (a, b) { return cache[a].at - cache[b].at; });
      keys.slice(0, keys.length - 60).forEach(function (k) { delete cache[k]; });
    }
    try { storageSet(FILES_CACHE_KEY, JSON.stringify(cache)); } catch (e) { /* 무시 */ }
  }

  function commitUrl(sha) {
    return 'https://api.github.com/repos/CHANEWW/chaneww.github.io/commits/' + sha;
  }

  function fillMissingFiles(items) {
    var missing = items.filter(function (c) { return c.sha && !(c.files && c.files.length); }).slice(0, 8);
    if (!missing.length) return;
    Promise.all(missing.map(function (c) {
      var cached = fileCacheGet(c.sha);
      if (cached) return Promise.resolve(cached);
      return fetchJson(commitUrl(c.sha))
        .then(function (d) { return (d.files || []).map(function (f) { return f.filename; }); })
        .catch(function () { return null; });
    })).then(function (results) {
      var changed = false;
      missing.forEach(function (c, i) {
        if (results[i]) {
          c.files = results[i];
          fileCacheSet(c.sha, results[i]);
          changed = true;
        }
      });
      if (changed) renderCommits();
    });
  }

  function parseWorklog(text) {
    var entries = [];
    var lines = String(text || '').split('\n');
    var cur = null;
    lines.forEach(function (line) {
      var m = /^###\s+(\d{4}-\d{2}-\d{2} [0-9:]{4,5})\s+·\s+([0-9a-f]{7,40})\s+·\s+(.+?)\s*$/.exec(line);
      if (m) {
        cur = { when: m[1], short: m[2].slice(0, 7), sha: m[2], author: m[3], subject: '', files: [] };
        entries.push(cur);
        return;
      }
      if (!cur) return;
      var f = /^-\s+`(.+)`\s*$/.exec(line);
      if (f) { cur.files.push(f[1]); return; }
      if (!cur.subject && line.trim() && !/^<!--/.test(line.trim())) cur.subject = line.trim();
    });
    return entries;
  }

  async function loadCommits() {
    if (S.commitsLoading) return;
    S.commitsLoading = true;
    el.commitsSkeleton.hidden = false;
    el.commitsEmpty.hidden = true;
    el.commitsSource.textContent = '불러오는 중';

    var api = null;
    var log = null;
    var results = await Promise.all([
      fetchJson(COMMITS_API).catch(function () { return null; }),
      fetch(WORKLOG_URL + '?t=' + Date.now(), { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.text() : null; })
        .then(function (t) { return t ? parseWorklog(t) : null; })
        .catch(function () { return null; })
    ]);
    api = results[0];
    log = results[1];

    var byHash = {};
    (log || []).forEach(function (e) { byHash[e.short] = e; });

    var list = [];
    if (Array.isArray(api) && api.length) {
      list = api.map(function (c) {
        var short = String(c.sha || '').slice(0, 7);
        var extra = byHash[short] || {};
        return {
          short: short,
          sha: c.sha,
          when: (c.commit && c.commit.author && c.commit.author.date) || '',
          author: (c.commit && c.commit.author && c.commit.author.name) || extra.author || '',
          subject: String((c.commit && c.commit.message) || extra.subject || '').split('\n')[0],
          url: c.html_url || ('https://github.com/CHANEWW/chaneww.github.io/commit/' + c.sha),
          files: extra.files || []
        };
      });
      S.commitsLabel = log ? 'GitHub + WORKLOG.md' : 'GitHub API';
    } else if (log && log.length) {
      list = log.slice(0, 20).map(function (e) {
        return {
          short: e.short,
          sha: e.sha,
          when: e.when,
          author: e.author,
          subject: e.subject,
          url: 'https://github.com/CHANEWW/chaneww.github.io/commit/' + e.sha,
          files: e.files,
          stamp: e.when
        };
      });
      S.commitsLabel = 'WORKLOG.md';
    } else {
      S.commitsLabel = '불러오지 못함';
    }

    S.commits = list;
    S.commitsState = list.length ? 'ok' : 'error';
    S.commitsAt = new Date();
    S.commitsLoading = false;
    el.commitsSkeleton.hidden = true;
    renderCommits();
    fillMissingFiles(list);
  }

  function commitWhen(item) {
    if (item.stamp) return item.stamp + ' KST';
    var d = dateOf(item.when);
    if (!d) return '';
    var now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    var opts = { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' };
    if (!sameDay) {
      opts.month = 'numeric';
      opts.day = 'numeric';
    }
    return d.toLocaleString('ko-KR', opts);
  }

  function renderCommits() {
    el.commitsList.textContent = '';
    var empty = !S.commits.length;
    el.commitsEmpty.hidden = !(empty && S.commitsState === 'error');
    el.commitsList.hidden = empty;
    if (empty) {
      el.commitsSource.textContent = S.commitsLabel || '아직 없음';
      return;
    }

    var frag = document.createDocumentFragment();
    S.commits.forEach(function (c) {
      var card = make('article', 'commit');
      var top = make('div', 'commit-top');

      var hash = document.createElement('a');
      hash.className = 'commit-hash';
      hash.href = c.url || '#';
      hash.target = '_blank';
      hash.rel = 'noopener noreferrer';
      hash.textContent = c.short;
      hash.title = 'GitHub에서 이 커밋 보기';
      top.appendChild(hash);

      if (c.author) top.appendChild(make('span', 'commit-who', c.author));
      var when = make('span', 'commit-when', commitWhen(c));
      top.appendChild(when);
      card.appendChild(top);

      card.appendChild(make('p', 'commit-subject', c.subject || '(메시지 없음)'));

      if (c.files && c.files.length) {
        var files = make('div', 'commit-files');
        c.files.slice(0, 8).forEach(function (f) {
          var chip = make('span', 'file-chip', f);
          chip.title = f;
          files.appendChild(chip);
        });
        if (c.files.length > 8) files.appendChild(make('span', 'file-chip more', '+' + (c.files.length - 8)));
        card.appendChild(files);
      }
      frag.appendChild(card);
    });
    el.commitsList.appendChild(frag);

    var stamp = S.commitsAt ? timeLabel(S.commitsAt.toISOString()) : '';
    el.commitsSource.textContent = (S.commitsLabel || '') + (stamp ? ' · ' + stamp + ' 기준' : '');
    el.commitsList.appendChild(make(
      'p',
      'commit-note',
      'WORKLOG.md 에 기록된 커밋은 변경 파일까지 바로 보이고, 아직 없는 커밋은 GitHub 에서 받아 옵니다.'
    ));
  }

  /* ── 설정 ────────────────────────────────────────────── */
  function openSettings() {
    el.apiInput.value = S.api;
    el.autoToggle.checked = S.auto;
    el.intervalSelect.value = String(S.interval);
    if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
    else el.dialog.setAttribute('open', '');
  }

  function closeSettings() {
    if (el.dialog.open) el.dialog.close();
    else el.dialog.removeAttribute('open');
  }

  function normalizeApi(value) {
    var v = trimSlash(String(value || '').trim());
    if (/^https:\/\/[^\s/]+/i.test(v)) return v;
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(v)) return v;
    return null;
  }

  function saveSettings() {
    var api = normalizeApi(el.apiInput.value);
    if (!api) {
      toast('Worker 주소는 https:// 로 시작해야 해요', true);
      el.apiInput.focus();
      return;
    }
    var changed = api !== S.api;
    S.api = api;
    storageSet(KEY.api, api);
    S.auto = !!el.autoToggle.checked;
    storageSet(KEY.auto, S.auto ? '1' : '0');
    var interval = parseInt(el.intervalSelect.value, 10);
    S.interval = interval >= 5000 && interval <= 120000 ? interval : 12000;
    storageSet(KEY.interval, String(S.interval));
    closeSettings();
    startTimer();
    if (changed) verifyConnection();
    else refresh(false);
    toast('설정을 저장했어요');
  }

  async function verifyConnection() {
    S.conn = 'connecting';
    renderConn();
    try {
      await request('/auth', { method: 'POST', body: { pin: S.pin } });
      await refresh(true);
      loadActiveTab(true);
    } catch (err) {
      if (err.status === 401) requireReauth();
      else {
        S.conn = 'error';
        S.error = err.status === 0 ? 'offline' : 'server';
        renderAll();
      }
    }
  }

  /* ── 이벤트 ──────────────────────────────────────────── */
  function hideFabIfNeeded() {
    el.fab.hidden = true;
  }

  function bindEvents() {
    el.lockForm.addEventListener('submit', submitPin);

    el.tabbar.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-tab]');
      if (btn) setTab(btn.getAttribute('data-tab'));
    });
    el.tabbar.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var i = TABS.indexOf(S.tab) + (e.key === 'ArrowRight' ? 1 : -1);
      if (i < 0) i = TABS.length - 1;
      if (i >= TABS.length) i = 0;
      setTab(TABS[i]);
      var next = $('#tab-' + TABS[i]);
      if (next) next.focus();
    });

    if (el.summaryBar) el.summaryBar.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-summary-kind]');
      if (btn) openSummary(btn.dataset.summaryTarget, btn.dataset.summaryKind);
    });
    el.refresh.addEventListener('click', function () {
      if (S.tab === 'chat') refreshChat(false);
      else if (S.tab === 'commits') loadCommits();
      else refresh(false);
    });
    el.logout.addEventListener('click', function () {
      if (window.confirm('로그아웃할까요? 저장된 PIN을 이 기기에서 지워요.')) doLogout();
    });
    el.openSettings.addEventListener('click', openSettings);
    el.closeSettings.addEventListener('click', closeSettings);
    el.saveSettings.addEventListener('click', saveSettings);
    el.dialogLogout.addEventListener('click', function () {
      if (window.confirm('로그아웃할까요? 저장된 PIN을 이 기기에서 지워요.')) doLogout();
    });
    el.dialog.addEventListener('click', function (e) {
      if (e.target === el.dialog) closeSettings();
    });

    el.targetFilters.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-ft]');
      if (btn) setFilterTarget(btn.getAttribute('data-ft'));
    });
    el.statusFilters.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-fs]');
      if (btn) setFilterStatus(btn.getAttribute('data-fs'));
    });
    if (el.categoryFilters) el.categoryFilters.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-fc]');
      if (btn) setFilterCategory(btn.getAttribute('data-fc'));
    });
    if (el.taskSearch) el.taskSearch.addEventListener('input', function () {
      S.query = el.taskSearch.value.slice(0, 200);
      saveFilters();
      renderList();
    });
    if (el.taskSort) el.taskSort.addEventListener('change', function () {
      S.sort = el.taskSort.value === 'oldest' ? 'oldest' : 'newest';
      saveFilters();
      renderList();
    });
    el.targetSeg.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-target]');
      if (btn) setTarget(btn.getAttribute('data-target'));
    });
    el.catRow.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cat]');
      if (btn) setCategory(btn.getAttribute('data-cat'));
    });

    el.input.addEventListener('input', function () {
      autoGrow(el.input);
      updateSendButton();
    });
    el.input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      sendTask();
    });
    el.send.addEventListener('click', sendTask);

    el.bannerRetry.addEventListener('click', function () {
      if (S.tab === 'chat') refreshChat(false);
      else refresh(false);
    });

    el.list.addEventListener('click', function (e) {
      var del = e.target.closest('[data-action="delete"]');
      if (del) {
        var card = del.closest('.task');
        if (card) deleteTask(card.dataset.id);
        return;
      }
      var copy = e.target.closest('[data-action="copy"]');
      if (copy) {
        var c = copy.closest('.task');
        if (c) copyTask(c.dataset.id, copy);
      }
    });

    if (el.undoBtn) el.undoBtn.addEventListener('click', undoDelete);
    document.addEventListener('keydown', function (e) {
      if (!S.undo || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if ((e.key || '').toLowerCase() !== 'z') return;
      var node = e.target;
      if (node && (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable)) return;
      e.preventDefault();
      undoDelete();
    });
    window.addEventListener('pagehide', flushUndoOnExit);

    /* 대화방 */
    el.mentionRow.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-mention]');
      if (btn) insertMention(btn.getAttribute('data-mention'));
    });
    el.chatInput.addEventListener('input', function () {
      autoGrow(el.chatInput);
      updateChatSend();
    });
    el.chatInput.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      sendChat();
    });
    el.chatForm.addEventListener('submit', sendChat);
    el.toggleGuide.addEventListener('click', toggleGuide);
    function chatClick(e) {
      var pinBtn = e.target.closest('[data-action="pin-chat"]');
      if (pinBtn) {
        var pinMsg = pinBtn.closest('.msg');
        if (pinMsg) togglePinChat(pinMsg.dataset.id);
        return;
      }
      var del = e.target.closest('[data-action="delete-chat"]');
      if (del) {
        var msg = del.closest('.msg');
        if (msg) deleteChat(msg.dataset.id);
      }
    }
    el.chatList.addEventListener('click', chatClick);
    if (el.chatPinned) el.chatPinned.addEventListener('click', chatClick);

    /* 커밋 로그 */
    el.commitsRefresh.addEventListener('click', loadCommits);

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || S.view !== 'app') return;
      if (S.tab === 'work') refresh(true);
      else if (S.tab === 'chat') refreshChat(true);
    });
    window.addEventListener('online', function () {
      if (S.view === 'app') {
        if (S.tab === 'chat') refreshChat(true);
        else refresh(true);
      }
      if (S.view === 'lock') setLockMsg('');
    });
    window.addEventListener('hashchange', function () {
      var hash = (location.hash || '').replace('#', '');
      if (S.view === 'app' && TABS.indexOf(hash) >= 0 && hash !== S.tab) setTab(hash);
    });
    window.addEventListener('scroll', function () {
      if (S.view !== 'app') return;
      el.fab.hidden = !(window.scrollY > 420);
    }, { passive: true });
    el.fab.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (S.tab === 'work') window.setTimeout(function () { try { el.input.focus(); } catch (e) { /* 무시 */ } }, 240);
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && !isDevHost()) return;
    navigator.serviceWorker.register('sw.js').catch(function () { /* 설치 실패는 조용히 */ });
  }

  /* ── 시작 ────────────────────────────────────────────── */
  function init() {
    cacheDom();
    S.api = resolveApi();
    S.auto = storageGet(KEY.auto) !== '0';
    var savedInterval = parseInt(storageGet(KEY.interval), 10);
    S.interval = savedInterval >= 5000 && savedInterval <= 120000 ? savedInterval : 12000;

    loadFilters();
    if (el.taskSearch) el.taskSearch.value = S.query;
    if (el.taskSort) el.taskSort.value = S.sort;
    bindEvents();
    setTarget('blue');
    setCategory('general');
    updateSendButton();
    updateChatSend();
    renderChatState();
    renderSummary();
    registerServiceWorker();

    var pin = storageGet(KEY.pin);
    if (!pin) {
      showLock('');
      return;
    }
    S.pin = pin;
    showApp();
    verifyConnection();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
