/* ============================================================
   Pickle Desk — 화면 스크립트 (빌드 없음, 순수 JS)
   · 모든 글자는 textContent 로 그려 저장된 HTML 이 실행되지 않습니다.
   · 작업은 Cloudflare Worker(KV)에만 저장하고, PIN 은 이 기기에만 둡니다.
   ============================================================ */
(function () {
  'use strict';

  var DEFAULT_API = 'https://svl-pickle-desk.lovesyat.workers.dev';
  var KEY = {
    pin: 'pickle-desk.pin.v1',
    api: 'pickle-desk.api.v1',
    auto: 'pickle-desk.auto.v1',
    interval: 'pickle-desk.interval.v1'
  };
  var STATUS_LABEL = { pending: '대기', running: '진행 중', done: '완료', failed: '실패' };
  var TARGET_LABEL = { blue: '블루젤리', red: '레드젤리' };
  var CATEGORY_LABEL = {
    general: '일반', class: '수업', site: '사이트', life: '생활',
    task: '작업', briefing: '브리핑', idea: '아이디어', quick_action: '퀵 액션'
  };
  var CATEGORIES = ['general', 'class', 'site', 'life'];
  var URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

  /* ── 작은 도구 ─────────────────────────────────────────── */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function storageGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function storageSet(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* 사생활 모드 */ } }
  function storageDel(key) { try { localStorage.removeItem(key); } catch (e) { /* 무시 */ } }
  function isDevHost() {
    var h = location.hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  }
  function trimSlash(v) { return String(v || '').replace(/\/+$/, ''); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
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

  /* 안전한 링크 붙이기: http(s) 주소만 <a> 로 만들고 나머지는 글자 그대로. */
  function appendRich(parent, text) {
    var s = text == null ? '' : String(text);
    var last = 0;
    var m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(s)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
      var url = m[0];
      var a = document.createElement('a');
      a.href = url;
      a.textContent = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      parent.appendChild(a);
      last = m.index + url.length;
    }
    if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
  }

  /* ── 상태 ─────────────────────────────────────────────── */
  var S = {
    api: '',
    pin: '',
    tasks: [],
    prev: new Map(),
    fresh: new Map(),
    openResults: new Set(),
    ft: 'all',
    fs: 'all',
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
    error: ''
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
    el.targetTabs = $('#target-tabs');
    el.targetSeg = $('#target-seg');
    el.catRow = $('#cat-row');
    el.input = $('#task-input');
    el.send = $('#send');
    el.statusFilters = $('#status-filters');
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
    el.dialog = $('#settings-dialog');
    el.apiInput = $('#api-input');
    el.autoToggle = $('#auto-toggle');
    el.intervalSelect = $('#interval-select');
    el.saveSettings = $('#save-settings');
    el.closeSettings = $('#close-settings');
    el.dialogLogout = $('#dialog-logout');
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
    startTimer();
  }

  function setTitle(active) {
    document.title = active > 0 ? '(' + active + ') Pickle Desk' : 'Pickle Desk';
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

  function requireReauth() {
    clearPin();
    S.tasks = [];
    S.prev = new Map();
    S.fresh = new Map();
    showLock('PIN이 맞지 않아요. 다시 입력해 주세요.', 'error');
  }

  function doLogout() {
    clearPin();
    S.tasks = [];
    S.prev = new Map();
    S.fresh = new Map();
    S.openResults = new Set();
    S.conn = 'idle';
    S.lastSync = null;
    if (el.dialog.open) el.dialog.close();
    showLock('로그아웃했어요. PIN을 다시 입력해 주세요.', 'ok');
  }

  /* ── 새로고침 ─────────────────────────────────────────── */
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
    }
  }

  function setTasks(tasks) {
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
      if (document.visibilityState === 'visible') refresh(true);
    }, S.interval);
  }

  function stopTimer() {
    if (S.timer) window.clearInterval(S.timer);
    S.timer = 0;
  }

  /* ── 보내기 · 지우기 · 복사 ───────────────────────────── */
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
      autoGrow();
      if (data.task) {
        S.tasks = [data.task].concat(S.tasks);
        S.prev.set(data.task.id, data.task);
        S.fresh.set(data.task.id, Date.now() + 2600);
      }
      S.ft = 'all';
      S.fs = 'all';
      S.conn = 'online';
      S.lastSync = new Date();
      renderAll();
      toast(TARGET_LABEL[S.target] + '에게 맡겼어요');
      var card = data.task ? el.list.querySelector('[data-id="' + data.task.id + '"]') : null;
      if (card && card.scrollIntoView) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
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

  async function deleteTask(id) {
    var task = S.tasks.filter(function (t) { return t.id === id; })[0];
    if (!task) return;
    var ok = window.confirm('이 작업을 목록에서 지울까요?\n되돌릴 수 없어요.');
    if (!ok) return;
    try {
      await request('/tasks/' + encodeURIComponent(id), { method: 'DELETE' });
    } catch (err) {
      if (err.status !== 404) {
        toast('지우지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
        return;
      }
    }
    S.tasks = S.tasks.filter(function (t) { return t.id !== id; });
    S.prev.delete(id);
    S.fresh.delete(id);
    S.openResults.delete(id);
    renderAll();
    toast('지웠어요');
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

  /* ── 그리기 ──────────────────────────────────────────── */
  function renderAll() {
    renderConn();
    renderFilters();
    renderList();
  }

  function renderConn() {
    var label = { online: '연결됨', connecting: '연결 중', error: '연결 끊김', idle: '연결 안 됨' }[S.conn] || '연결 안 됨';
    el.conn.dataset.state = S.conn;
    el.connText.textContent = label;

    var active = 0;
    S.tasks.forEach(function (t) { if (t.status === 'pending' || t.status === 'running') active += 1; });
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
    var byStatus = { all: S.tasks.length, pending: 0, running: 0, done: 0, failed: 0 };
    var byTarget = { all: S.tasks.length, blue: 0, red: 0 };
    S.tasks.forEach(function (t) {
      if (byStatus[t.status] != null) byStatus[t.status] += 1;
      if (byTarget[t.target] != null) byTarget[t.target] += 1;
    });
    return { status: byStatus, target: byTarget };
  }

  function renderFilters() {
    var c = counts();
    el.targetTabs.querySelectorAll('[data-ft]').forEach(function (btn) {
      var on = btn.getAttribute('data-ft') === S.ft;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var badge = btn.querySelector('.tcount');
      var n = c.target[btn.getAttribute('data-ft')] || 0;
      badge.textContent = n ? String(n) : '';
    });
    el.statusFilters.querySelectorAll('[data-fs]').forEach(function (btn) {
      var on = btn.getAttribute('data-fs') === S.fs;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var badge = btn.querySelector('.ccount');
      var n = c.status[btn.getAttribute('data-fs')] || 0;
      badge.textContent = n ? String(n) : '';
    });
  }

  function visibleTasks() {
    return S.tasks.filter(function (t) {
      if (S.ft !== 'all' && t.target !== S.ft) return false;
      if (S.fs !== 'all' && t.status !== S.fs) return false;
      return true;
    });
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

    el.listCount.textContent = visible.length + '개 작업' + (S.ft !== 'all' || S.fs !== 'all' ? ' · 필터 적용' : '');
    var isFiltered = S.ft !== 'all' || S.fs !== 'all';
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
          : '위 입력창에서 젤리를 골라 첫 작업을 맡겨 보세요.';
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
    var card = make('article', 'task');
    card.dataset.id = task.id;
    card.dataset.target = task.target === 'red' ? 'red' : 'blue';
    if ((S.fresh.get(task.id) || 0) > Date.now()) card.classList.add('fresh');

    var head = make('div', 'task-head');
    head.appendChild(make('span', 'who who-' + (task.target === 'red' ? 'red' : 'blue'),
      (task.target === 'red' ? '🔴' : '🔵') + ' ' + TARGET_LABEL[task.target === 'red' ? 'red' : 'blue']));

    var badge = make('span', 'badge badge-' + (STATUS_LABEL[task.status] ? task.status : 'pending'));
    if (task.status === 'running') badge.appendChild(make('span', 'pulse'));
    badge.appendChild(document.createTextNode(STATUS_LABEL[task.status] || task.status));
    head.appendChild(badge);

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

    if (task.task) {
      var text = make('p', 'task-text');
      appendRich(text, task.task);
      card.appendChild(text);
    }

    var reply = (task.reply || '').trim();
    if (reply) {
      var bubble = make('div', 'reply' + (task.status === 'failed' ? ' failed' : ''));
      appendRich(bubble, reply);
      card.appendChild(bubble);
    } else if (task.status === 'pending' || task.status === 'running') {
      var wait = make('div', 'reply waiting');
      var dots = make('span', 'typing');
      dots.setAttribute('aria-hidden', 'true');
      dots.appendChild(make('i'));
      dots.appendChild(make('i'));
      dots.appendChild(make('i'));
      wait.appendChild(dots);
      wait.appendChild(document.createTextNode(task.status === 'running' ? '젤리가 작업하고 있어요' : '아직 확인하지 않았어요'));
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
      appendRich(bodyText, result);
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

  /* ── 입력 · 필터 동작 ─────────────────────────────────── */
  function autoGrow() {
    el.input.style.height = 'auto';
    el.input.style.height = Math.min(el.input.scrollHeight, 160) + 'px';
  }

  function updateSendButton() {
    el.send.disabled = S.sending || !el.input.value.trim();
    el.send.classList.toggle('sending', S.sending);
    el.send.setAttribute('aria-label', S.sending ? '보내는 중' : '전송');
  }

  function setTarget(target) {
    S.target = target === 'red' ? 'red' : 'blue';
    el.targetSeg.querySelectorAll('[data-target]').forEach(function (btn) {
      var on = btn.getAttribute('data-target') === S.target;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    el.input.placeholder = TARGET_LABEL[S.target] + '에게 맡길 일';
  }

  function setCategory(category) {
    S.category = CATEGORIES.indexOf(category) >= 0 ? category : 'general';
    el.catRow.querySelectorAll('[data-cat]').forEach(function (btn) {
      var on = btn.getAttribute('data-cat') === S.category;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function setFilterTarget(value) {
    S.ft = ['all', 'blue', 'red'].indexOf(value) >= 0 ? value : 'all';
    renderFilters();
    renderList();
  }

  function setFilterStatus(value) {
    S.fs = ['all', 'pending', 'running', 'done', 'failed'].indexOf(value) >= 0 ? value : 'all';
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
    if (changed) {
      verifyConnection();
    } else {
      refresh(false);
    }
    toast('설정을 저장했어요');
  }

  async function verifyConnection() {
    S.conn = 'connecting';
    renderConn();
    try {
      await request('/auth', { method: 'POST', body: { pin: S.pin } });
      await refresh(true);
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
  function bindEvents() {
    el.lockForm.addEventListener('submit', submitPin);

    el.refresh.addEventListener('click', function () { refresh(false); });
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

    el.targetTabs.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-ft]');
      if (btn) setFilterTarget(btn.getAttribute('data-ft'));
    });
    el.statusFilters.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-fs]');
      if (btn) setFilterStatus(btn.getAttribute('data-fs'));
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
      autoGrow();
      updateSendButton();
    });
    el.input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      sendTask();
    });
    el.send.addEventListener('click', sendTask);

    el.bannerRetry.addEventListener('click', function () { refresh(false); });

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

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && S.view === 'app') refresh(true);
    });
    window.addEventListener('online', function () {
      if (S.view === 'app') refresh(true);
      if (S.view === 'lock') setLockMsg('');
    });
    window.addEventListener('scroll', function () {
      if (S.view !== 'app') return;
      var show = window.scrollY > 420;
      el.fab.hidden = !show;
    }, { passive: true });
    el.fab.addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(function () { try { el.input.focus(); } catch (e) { /* 무시 */ } }, 240);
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

    bindEvents();
    setTarget('blue');
    setCategory('general');
    updateSendButton();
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
