/* ============================================================================
   Science Virtual LAB — 수업 슬라이드 교사용 인라인 편집 모듈
   file: class/lessons/slide_editor.js   (공용 · 두 슬라이드에 같은 파일 사용)

   ■ 무엇을 하나
     수업 슬라이드(resistor_connection_slides.html, milky_way_slides.html)에
     PPT처럼 쓰는 '교사용 편집 모드'를 붙입니다.
       · 글자 인라인 수정 · 글자 크기 · 강조 색
       · 장 순서 이동 · 장 숨기기 · 장 복제 · 추가한 장 삭제
       · 카드/블록 드래그 이동(translate) · 형제 순서 바꾸기
       · 되돌리기 · 이 장/전체 원본 초기화
       · 기기 저장(localStorage) + 서버 저장(Cloudflare Worker, PIN 검증)
       · 수정본 HTML 내려받기(단일 파일 백업)

   ■ 넣는 방법 (슬라이드 HTML 쪽)
     각 슬라이드 파일의 '마지막 인라인 <script>'(슬라이드 넘기기 로직) 바로 앞에
       <script src="slide_editor.js"></script>
     한 줄만 넣으면 됩니다. 편집 모듈이 장 순서·숨김을 먼저 적용한 뒤에
     원래 슬라이드 스크립트가 실행되므로 페이지 번호·점 표시가 어긋나지 않습니다.
     구조(순서·숨김·복제·삭제)를 바꾸면 저장 후 페이지를 다시 읽습니다.

   ■ 저장소
     localStorage  'svl_se_state_<deck>'  : 기기 임시 백업(항상)
     Worker        GET  /?deck=<deck>     : 서버 최신본
                   PUT  /?deck=<deck>     : 저장 (X-Pin 헤더 필요)
                   GET  /?auth=1          : PIN 확인 (X-Pin)
     PIN 은 이 파일에 적지 않습니다. 서버가 판단하고, 성공한 PIN 만
     sessionStorage('svl_se_pin_<deck>')에 세션 동안 보관합니다.

   ■ 성능
     편집 UI 는 반투명 backdrop-filter / blur / 큰 drop-shadow 를 쓰지 않습니다.
     편집 모드는 평소 DOM 을 건드리지 않고, 저장된 값이 있을 때만 인라인
     스타일을 얹습니다(윈도우 60Hz 최적화 유지).
   ========================================================================== */
(function () {
  'use strict';
  if (window.__SVL_SLIDE_EDITOR__) return;
  window.__SVL_SLIDE_EDITOR__ = true;

  var VERSION = '1.0.0';
  /* 저장 서버 주소 — window.SVL_SLIDES_WORKER 로 바꿀 수 있습니다(테스트·자체 서버용) */
  var WORKER = String(window.SVL_SLIDES_WORKER || 'https://svl-lessons-editor.lovesyat.workers.dev').replace(/\/+$/, '');
  var m = location.pathname.match(/([A-Za-z0-9_\-]+)_slides\.html$/);
  var DECK = (m && m[1] ? m[1] : 'deck').toLowerCase();

  var K = {
    state: 'svl_se_state_' + DECK,
    auth: 'svl_se_auth_' + DECK,
    editing: 'svl_se_editing_' + DECK,
    pin: 'svl_se_pin_' + DECK,
    pos: 'svl_se_pos_' + DECK,
    synced: 'svl_se_synced_' + DECK
  };

  /* 글자를 고칠 수 있는 요소 — 슬라이드 안에서만 적용 */
  var EDITABLE_SEL = 'h1,h2,h3,h4,p,li,td,th,figcaption,blockquote,.lede,.quote,.qtext,.opt,.explain,.badge,.chip,.eyebrow,.tx,.readout,.num-big,.cover-meta,.galaxy-cap';
  /* 블록(위치·순서 조정) 후보 — 실제로는 computed display 로 한 번 더 거릅니다 */
  var BLOCK_SEL = '.wrap,.wrap>*,.cover>*,.split>*,.cards-2>*,.cards-3>*,.sumrow>*,.stack>*,.head,.card,.quiz,.tablewrap,.fbox,.vbar,.steps,.ohmbox,figure,svg,.status,.checkline,.figure';

  var COLORS = [
    { n: '하늘', c: '#0284C7' },
    { n: '진하늘', c: '#075985' },
    { n: '잉크', c: '#0F2233' },
    { n: '청록', c: '#0E8A7D' },
    { n: '회색', c: '#64748B' },
    { n: '파랑', c: '#1F6FEB' },
    { n: '빨강', c: '#C0392B' }
  ];

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function mk(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function sget(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function sset(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) {} }
  function lget(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lset(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function nowTime(t) {
    var d = new Date(t || Date.now());
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  var STATE = emptyState();
  var PIN = sget(K.pin) || '';
  var editing = false;
  var moveMode = false;
  var selectedBlock = null;
  var undoStack = [];
  var redoStack = [];
  var ORIG = new WeakMap();
  var connected = null;      /* false = Worker 연결 실패 */
  var serverRev = 0;
  var bar = null, panel = null, bubble = null, pinModal = null, toastEl = null, statusEl = null;
  var commitTimer = null;
  var drag = null;

  /* ------------------------------------------------------------------ state */
  function emptyState() {
    return { v: 1, rev: 0, order: [], hidden: [], custom: [], slides: {}, items: {}, blocks: {}, blockOrder: {}, notes: {} };
  }
  function normalize(s) {
    var o = emptyState();
    if (!s || typeof s !== 'object') return o;
    o.rev = +s.rev || 0;
    if (Array.isArray(s.order)) o.order = s.order.filter(function (x) { return typeof x === 'string'; });
    if (Array.isArray(s.hidden)) o.hidden = s.hidden.filter(function (x) { return typeof x === 'string'; });
    if (Array.isArray(s.custom)) o.custom = s.custom.filter(function (c) { return c && c.id && typeof c.html === 'string'; });
    if (s.slides && typeof s.slides === 'object') o.slides = s.slides;
    if (s.items && typeof s.items === 'object') o.items = s.items;
    if (s.blocks && typeof s.blocks === 'object') o.blocks = s.blocks;
    if (s.blockOrder && typeof s.blockOrder === 'object') o.blockOrder = s.blockOrder;
    if (s.notes && typeof s.notes === 'object') o.notes = s.notes;
    return o;
  }
  function structKey(st) {
    return JSON.stringify({
      o: st.order, h: st.hidden, c: st.custom.map(function (x) { return x.id; }),
      b: st.blockOrder, s: st.slides
    });
  }
  function snapshot() { return JSON.stringify(STATE); }

  /* -------------------------------------------------------------- sanitize */
  var BAD = { SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1, BASE: 1, FORM: 1, INPUT: 1, BUTTON: 1, TEXTAREA: 1, SELECT: 1, VIDEO: 1, AUDIO: 1, SOURCE: 1, TRACK: 1 };
  function cleanNode(root) {
    each(root.querySelectorAll('*'), function (n) {
      if (BAD[n.tagName]) { if (n.parentNode) n.parentNode.removeChild(n); return; }
      each(Array.prototype.slice.call(n.attributes || []), function (a) {
        var nm = String(a.name).toLowerCase();
        if (nm.indexOf('on') === 0) n.removeAttribute(a.name);
        else if ((nm === 'href' || nm === 'src' || nm === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value)) n.removeAttribute(a.name);
        else if (nm === 'style' && /expression|javascript:/i.test(a.value)) n.removeAttribute('style');
      });
    });
    return root.innerHTML;
  }
  function sanitize(html) {
    if (typeof html !== 'string') return '';
    var s = html.length > 6000 ? html.slice(0, 6000) : html;
    var d = document.createElement('div');
    d.innerHTML = s;
    return cleanNode(d);
  }
  function sanitizeState(st) {
    var o = emptyState();
    o.rev = st.rev;
    o.order = st.order.slice();
    o.hidden = st.hidden.slice();
    o.blocks = st.blocks;
    o.blockOrder = st.blockOrder;
    o.slides = st.slides;
    o.notes = {};
    Object.keys(st.notes || {}).forEach(function (k) {
      var v = String(st.notes[k] == null ? '' : st.notes[k]).slice(0, 2000);
      if (v.trim()) o.notes[k] = v;
    });
    st.custom.forEach(function (c) { o.custom.push({ id: c.id, after: c.after || '', html: sanitize(c.html) }); });
    Object.keys(st.items).forEach(function (k) {
      var it = st.items[k] || {}, n = {}, any = false;
      if (typeof it.h === 'string') { n.h = sanitize(it.h); any = true; }
      if (it.fs) { n.fs = Math.round(it.fs); any = true; }
      if (it.c) { n.c = String(it.c); any = true; }
      if (any) o.items[k] = n;
    });
    return o;
  }

  /* ------------------------------------------------------------------ stage */
  function stage() { return $('.stage') || $('main'); }
  function slidesNow() { var st = stage(); return st ? $$('.slide', st) : []; }
  function slideById(id) { var st = stage(); return st ? st.querySelector('.slide[data-se-id="' + id + '"]') : null; }
  function slideOf(node) { return node && node.closest ? node.closest('.slide') : null; }
  function idOf(s) { return s ? s.getAttribute('data-se-id') : ''; }

  function initIds() {
    slidesNow().forEach(function (s, i) {
      if (!s.getAttribute('data-se-id')) s.setAttribute('data-se-id', 'o' + i);
    });
  }

  function applyState(st) {
    var stg = stage();
    if (!stg) return;

    /* 1) 사용자 추가 장 */
    st.custom.forEach(function (c) {
      var old = stg.querySelector('.slide[data-se-id="' + c.id + '"]');
      if (old) old.parentNode.removeChild(old);
      var tmp = document.createElement('div');
      tmp.innerHTML = c.html;
      var sec = tmp.firstElementChild;
      if (!sec || !sec.classList || !sec.classList.contains('slide')) return;
      sec.setAttribute('data-se-id', c.id);
      sec.setAttribute('data-se-custom', '1');
      var ref = c.after ? stg.querySelector('.slide[data-se-id="' + c.after + '"]') : null;
      if (ref) stg.insertBefore(sec, ref.nextSibling);
      else stg.appendChild(sec);
    });

    /* 2) 장 순서 */
    var order = (st.order && st.order.length) ? st.order : slidesNow().map(idOf);
    /* 원본 파일에 새로 추가된 장(저장된 순서에 없는 장)은 원래 있던 자리에 그대로 둡니다.
       그대로 두지 않으면 저장된 순서만 다시 붙여서 새 장이 맨 앞으로 밀려납니다. */
    var known = {};
    order.forEach(function (id) { known[id] = 1; });
    if (st.order && st.order.length) {
      slidesNow().forEach(function (s) {
        var id = idOf(s);
        if (!id || known[id]) return;
        var prev = s.previousElementSibling;
        while (prev && !idOf(prev)) prev = prev.previousElementSibling;
        var at = prev ? order.indexOf(idOf(prev)) : -1;
        var seen = 0;
        slidesNow().forEach(function (n) {
          if (n === s) return;
          if (n.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) seen++;
        });
        if (at >= 0) order.splice(at + 1, 0, id);
        else order.splice(Math.min(seen, order.length), 0, id);
        known[id] = 1;
      });
    }
    order.forEach(function (id) {
      var s = slideById(id);
      if (s) stg.appendChild(s);
    });

    /* 3) 숨긴 장 — 수업 화면에서 제외 (원본 파일은 그대로) */
    st.hidden.forEach(function (id) {
      var s = slideById(id);
      if (s && s.parentNode) s.parentNode.removeChild(s);
    });

    /* 4) 장 제목/부제 */
    Object.keys(st.slides).forEach(function (id) {
      var s = slideById(id), mm = st.slides[id] || {};
      if (!s) return;
      if (typeof mm.title === 'string') s.setAttribute('data-title', mm.title);
      if (typeof mm.sub === 'string') s.setAttribute('data-sub', mm.sub);
    });
  }

  function assignKeys() {
    slidesNow().forEach(function (s) {
      var sid = idOf(s), n = 0, b = 0;
      each(s.querySelectorAll(EDITABLE_SEL), function (e) {
        if (e.getAttribute('data-se-k') == null) e.setAttribute('data-se-k', sid + '.' + n);
        n++;
      });
      each(s.querySelectorAll(BLOCK_SEL), function (e) {
        if (e.getAttribute('data-se-bk') == null) e.setAttribute('data-se-bk', sid + '#' + b);
        b++;
      });
    });
  }

  function remember(e) { if (!ORIG.has(e)) ORIG.set(e, e.innerHTML); }

  function applyItems() {
    $$('[data-se-k]').forEach(function (e) {
      remember(e);
      var it = STATE.items[e.getAttribute('data-se-k')];
      if (!it) return;
      if (typeof it.h === 'string') {
        var h = sanitize(it.h);
        if (e.innerHTML !== h) e.innerHTML = h;
      }
      if (it.fs) e.style.fontSize = it.fs + 'px';
      if (it.c) e.style.color = it.c;
    });
  }

  var HAS_TRANSLATE = (function () {
    try { return !!(window.CSS && CSS.supports && (CSS.supports('translate', '1px 1px') || CSS.supports('translate: 1px 1px'))); }
    catch (e) { return false; }
  })();
  function setTranslate(e, x, y) {
    if (HAS_TRANSLATE) e.style.translate = x + 'px ' + y + 'px';
    else e.style.transform = (x || y) ? 'translate(' + x + 'px,' + y + 'px)' : '';
  }
  function applyBlocks() {
    $$('[data-se-bk]').forEach(function (e) {
      var b = STATE.blocks[e.getAttribute('data-se-bk')];
      if (b && (b.x || b.y)) setTranslate(e, b.x || 0, b.y || 0);
    });
    Object.keys(STATE.blockOrder || {}).forEach(function (pk) {
      var parent = document.querySelector('[data-se-bk="' + pk + '"]');
      if (!parent) return;
      STATE.blockOrder[pk].forEach(function (k) {
        var kd = document.querySelector('[data-se-bk="' + k + '"]');
        if (kd && kd.parentElement === parent) parent.appendChild(kd);
      });
    });
  }

  function reapplyAll() {
    $$('[data-se-k]').forEach(function (e) {
      if (ORIG.has(e)) e.innerHTML = ORIG.get(e);
      e.style.fontSize = '';
      e.style.color = '';
    });
    applyItems();
    $$('[data-se-bk]').forEach(function (e) { setTranslate(e, 0, 0); });
    applyBlocks();
  }

  function readLocal() {
    var raw = lget(K.state);
    if (!raw) return null;
    try {
      var j = JSON.parse(raw);
      if (!j || !j.data) return null;
      return { rev: +j.rev || 0, ts: +j.ts || 0, data: normalize(j.data) };
    } catch (e) { return null; }
  }
  function saveLocal() {
    try {
      lset(K.state, JSON.stringify({ rev: STATE.rev, ts: Date.now(), data: sanitizeState(STATE) }));
      return true;
    } catch (e) {
      toast('이 기기에 저장하지 못했어요 (저장 공간 부족)');
      return false;
    }
  }

  /* ------------------------------------------------------------------ styles */
  function injectCSS() {
    if ($('#se-style')) return;
    var css = [
      'html.se-editing{-webkit-tap-highlight-color:transparent}',
      /* 편집 중에는 단계 공개를 모두 펼쳐 PPT처럼 보이게 (원래 상태는 그대로 보존) */
      'html.se-editing .slide [data-step]{opacity:1!important;transform:none!important;pointer-events:auto!important}',
      'html.se-editing .slide [contenteditable="true"]{outline:1px dashed transparent;outline-offset:3px;border-radius:4px;cursor:text}',
      'html.se-editing .slide [contenteditable="true"]:hover{outline-color:rgba(2,132,199,.5)}',
      'html.se-editing .slide [contenteditable="true"]:focus{outline:2px solid rgba(2,132,199,.85);background:rgba(255,255,255,.55)}',
      /* 편집 버튼(수업 모드에서도 아주 작게) */
      '.se-entry{display:inline-flex;align-items:center;gap:6px;height:42px;padding:0 13px;border-radius:999px;border:1px dashed #D5E6F2;background:rgba(255,255,255,.9);color:#587084;font-size:13px;font-weight:800;cursor:pointer;font-family:inherit;flex:none}',
      '.se-entry:hover{border-style:solid;color:#075985;background:#F4FBFF}',
      '.se-entry.on{background:#0F2233;border-color:#0F2233;color:#fff}',
      '@media(max-width:860px){.se-entry{height:38px;padding:0 10px;font-size:12px} .se-entry .se-entry-t{display:none}}',
      /* 편집 도구 막대 */
      '#seBar{position:relative;z-index:7;flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:7px clamp(14px,4vw,54px) 9px;border-bottom:1px solid rgba(214,231,243,.85);background:#F8FCFF}',
      '#seBar .se-tag{font-size:12px;font-weight:900;color:#075985;letter-spacing:.01em;margin-right:2px;white-space:nowrap}',
      '#seBar button{height:34px;padding:0 11px;border-radius:9px;border:1px solid #A9C7DB;background:#fff;color:#37506A;font-size:12.5px;font-weight:800;font-family:inherit;cursor:pointer;white-space:nowrap}',
      '#seBar button:hover{background:#EAF6FE;border-color:#E3BFA6}',
      '#seBar button.on{background:#0F2233;border-color:#0F2233;color:#fff}',
      '#seBar .se-st{margin-left:auto;font-size:11.5px;font-weight:800;color:#6B8093;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:38vw}',
      '@media(max-width:640px){#seBar{gap:5px;padding:6px 10px 8px}#seBar button{height:32px;padding:0 9px;font-size:11.5px}#seBar .se-st{max-width:100%;order:9;margin:2px 0 0}}',
      /* 글자 도구 말풍선 */
      '#seBub{position:fixed;z-index:95;display:flex;align-items:center;gap:4px;padding:5px 6px;border-radius:12px;background:#0F2233;color:#fff;font-size:12px;font-weight:800;box-shadow:0 6px 18px rgba(15,34,51,.28)}',
      '#seBub button{min-width:30px;height:28px;padding:0 7px;border-radius:8px;border:0;background:#2A3F52;color:#fff;font-size:13px;font-weight:800;font-family:inherit;cursor:pointer}',
      '#seBub button:hover{background:#3C5568}',
      '#seBub .se-sw{width:20px;height:20px;min-width:20px;border-radius:50%;border:2px solid rgba(255,255,255,.7);padding:0}',
      '#seBub .se-sw.on{box-shadow:0 0 0 2px #fff}',
      '#seBub .se-bubttl{font-size:11px;color:#B6C9D8;padding:0 3px;font-variant-numeric:tabular-nums}',
      /* 장 목록 패널 */
      '#sePanel{position:fixed;top:0;right:0;bottom:0;z-index:85;width:min(344px,94vw);display:flex;flex-direction:column;background:#FAFDFF;border-left:1px solid #CDE3F1;box-shadow:-8px 0 22px rgba(12,74,110,.12)}',
      '#sePanel[hidden]{display:none}',
      '#seBar[hidden],#sePin[hidden],#seBub[hidden],#seMoveTip[hidden],#sePanel[hidden],#seToast[hidden]{display:none!important}',
      '#sePanel .se-ph{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;border-bottom:1px solid #E3F1FA;font-size:14px;font-weight:900;color:#3B332B}',
      '#sePanel .se-ph .se-x{width:30px;height:30px;border-radius:9px;border:1px solid #E4F0F9;background:#fff;cursor:pointer;font-family:inherit;font-size:13px}',
      '#seList{flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:8px}',
      '#sePanel .se-row{display:flex;align-items:center;gap:8px;padding:8px 9px;border:1px solid #D6E7F3;border-radius:12px;background:#fff}',
      '#sePanel .se-row.cur{border-color:#0284C7;box-shadow:0 0 0 2px rgba(2,132,199,.14)}',
      '#sePanel .se-row.hid{opacity:.7}',
      '#sePanel .se-n{width:20px;font-size:11.5px;font-weight:900;color:#8AA0B4;font-variant-numeric:tabular-nums;flex:none}',
      '#sePanel .se-ttl{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '#sePanel .se-ttl input{width:100%;border:0;border-bottom:1px dashed transparent;background:transparent;font-family:inherit;font-size:12.5px;font-weight:900;color:#152A3B;padding:1px 0}',
      '#sePanel .se-ttl input:hover{border-bottom-color:#D8E8F3}',
      '#sePanel .se-ttl input:focus{outline:none;border-bottom-color:#0284C7}',
      '#sePanel .se-ttl small{font-size:10.5px;color:#7A8FA3;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '#sePanel .se-acts{display:flex;gap:2px;flex:none}',
      '#sePanel .se-acts button{width:26px;height:26px;border-radius:7px;border:1px solid #E6F2FB;background:#fff;font-size:11.5px;font-family:inherit;cursor:pointer;color:#46596B;padding:0}',
      '#sePanel .se-acts button:hover{background:#EAF6FE}',
      '#sePanel .se-acts button.del:hover{background:#EAF6FE;color:#075985}',
      '#sePanel .se-pf{padding:10px 12px calc(12px + env(safe-area-inset-bottom));border-top:1px solid #E3F1FA;display:flex;gap:6px;flex-wrap:wrap}',
      '#sePanel .se-pf button{flex:1 1 auto;height:36px;border-radius:10px;border:1px solid #A9C7DB;background:#fff;font-family:inherit;font-size:12.5px;font-weight:800;cursor:pointer;color:#37506A}',
      '#sePanel .se-pf button:hover{background:#EAF6FE}',
      '#sePanel .se-sub2{padding:8px 12px 0;font-size:11px;font-weight:800;color:#7A8FA3}',
      /* PIN */
      '#sePin{position:fixed;inset:0;z-index:120;display:grid;place-items:center;padding:16px;background:rgba(15,34,51,.62)}',
      '#sePin .se-card{width:min(360px,94vw);background:#FAFDFF;border:1px solid #E1F0FA;border-radius:18px;padding:20px 20px 16px;box-shadow:0 18px 44px rgba(15,34,51,.32)}',
      '#sePin h2{font-size:16px;font-weight:900;margin:0 0 6px;color:#152A3B}',
      '#sePin .se-sub{font-size:12px;line-height:1.6;color:#607789;font-weight:700;margin:0 0 12px}',
      '#sePin .se-pin{width:100%;height:48px;border-radius:12px;border:2px solid #CDE3F1;background:#fff;text-align:center;font-size:22px;font-weight:900;letter-spacing:.5em;padding-left:.5em;font-family:inherit;color:#152A3B}',
      '#sePin .se-pin:focus{outline:none;border-color:#0284C7}',
      '#sePin .se-msg{min-height:18px;font-size:11.5px;font-weight:800;color:#075985;margin:8px 0 2px}',
      '#sePin .se-msg.ok{color:#3F7B69}',
      '#sePin .se-row{display:flex;gap:8px;margin-top:8px}',
      '#sePin .se-b{flex:1;height:40px;border-radius:10px;border:1px solid #A9C7DB;background:#fff;font-family:inherit;font-size:13px;font-weight:800;cursor:pointer;color:#37506A}',
      '#sePin .se-b.go{background:#0284C7;border-color:#0284C7;color:#fff}',
      '#sePin .se-note{font-size:10.5px;color:#8AA0B4;font-weight:700;margin:10px 0 0;line-height:1.5}',
      /* 위치 조정 */
      'html.se-move .slide [data-se-bk]{cursor:grab}',
      'html.se-move .slide [data-se-bk]:hover{outline:1px dashed rgba(2,132,199,.65);outline-offset:2px}',
      'html.se-move .slide .se-sel,html.se-move .slide .se-sel:hover{outline:2px solid #0284C7;outline-offset:2px;cursor:move}',
      '#seMoveTip{position:fixed;left:50%;transform:translateX(-50%);bottom:84px;z-index:90;display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;background:#0F2233;color:#fff;font-size:11.5px;font-weight:800;box-shadow:0 6px 16px rgba(15,34,51,.24);max-width:92vw;flex-wrap:wrap;justify-content:center}',
      '#seMoveTip button{height:26px;padding:0 8px;border-radius:7px;border:0;background:#4A3E36;color:#fff;font-family:inherit;font-size:11.5px;font-weight:800;cursor:pointer}',
      '#seMoveTip button:hover{background:#3F5668}',
      /* 토스트 */
      '#seToast{position:fixed;left:50%;transform:translateX(-50%);bottom:22px;z-index:130;max-width:min(90vw,460px);padding:10px 16px;border-radius:12px;background:#0F2233;color:#fff;font-size:12.5px;font-weight:800;line-height:1.5;text-align:center;box-shadow:0 8px 20px rgba(15,34,51,.3);opacity:0;transition:opacity .22s ease;pointer-events:none}',
      '#seToast.on{opacity:1}',
      'html.se-move #seToast{bottom:132px}',
      '.se-note{display:none;flex:0 0 auto;margin-top:10px;padding:10px 12px;border-radius:14px;background:#FFF8E6;border:1.5px dashed #E6C27A}',
      'html.se-editing .se-note{display:block}',
      '.se-note label{display:block;font-size:13px;font-weight:800;color:#8A6A1F;margin-bottom:4px}',
      '.se-note-ta{width:100%;min-height:54px;resize:vertical;border:1px solid #EADBB9;border-radius:10px;background:#fff;padding:8px 10px;font:inherit;font-size:15px;line-height:1.5;color:#152A3B;box-sizing:border-box}',
      '.se-note-ta:focus{outline:2px solid rgba(2,132,199,.6)}',
      '#seList[hidden],#seReq[hidden]{display:none!important}',
      '#sePanel .se-tabs{display:flex;gap:6px;padding:8px 12px 0}',
      '#sePanel .se-tabs button{flex:1;height:34px;border-radius:10px;border:1px solid #A9C7DB;background:#fff;font-family:inherit;font-size:13px;font-weight:800;color:#4C6275;cursor:pointer}',
      '#sePanel .se-tabs button.on{background:#0284C7;border-color:#0284C7;color:#fff}',
      '#seReq{flex:1;display:flex;flex-direction:column;gap:8px;padding:10px;min-height:0}',
      '#seReq .se-hint{margin:0;font-size:12.5px;line-height:1.5;color:#587084}',
      '#seReqText{flex:1;min-height:220px;width:100%;border:1px solid #EADBB9;border-radius:12px;background:#fff;padding:10px;font:inherit;font-size:14px;line-height:1.5;color:#152A3B;resize:none;box-sizing:border-box}',
      '#seReq .se-reqbtns{display:flex;align-items:center;gap:8px}',
      '#seReq .se-reqbtns button{height:38px;padding:0 16px;border-radius:10px;border:0;background:#0284C7;color:#fff;font-family:inherit;font-size:14px;font-weight:800;cursor:pointer}',
      '#seReq .se-reqbtns span{font-size:12.5px;color:#7A8FA3}',
      '@media print{#seBar,#sePanel,#seBub,#seMoveTip,#seToast,#sePin,.se-entry{display:none!important}}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'se-style';
    st.setAttribute('data-se-style', '');
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* --------------------------------------------------------------- apply/init */
  function boot() {
    if (!stage()) return;
    initIds();
    var rec = readLocal();
    if (rec && rec.data) {
      STATE = rec.data;
      try { applyState(STATE); } catch (e) { STATE = emptyState(); }
    }
    assignKeys();
    applyItems();
    applyBlocks();
    ensureNotes();
    if (!boot._n) { boot._n = true; document.addEventListener('input', onNoteInput); }
    if (rec) serverRev = 0;
  }

  /* ------------------------------------------------------------------ toast */
  function toast(msg, ms) {
    if (!toastEl) {
      toastEl = mk('div', '', '');
      toastEl.id = 'seToast';
      toastEl.setAttribute('data-se-ui', '');
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.remove('on'); }, ms || 2400);
  }
  function paintStatus(text) {
    if (!statusEl) return;
    if (text) { statusEl.textContent = text; statusEl.dataset.txt = text; return; }
    statusEl.textContent = statusEl.dataset.txt || (PIN ? '편집 중' : '기기 저장');
  }
  function setStatus(text) { paintStatus(text); }

  /* -------------------------------------------------------------------- save */
  function syncOrder() {
    var dom = slidesNow().map(idOf);
    var base = (STATE.order && STATE.order.length) ? STATE.order : dom;
    var out = [];
    base.forEach(function (id) { if (dom.indexOf(id) >= 0 && out.indexOf(id) < 0) out.push(id); });
    dom.forEach(function (id) { if (out.indexOf(id) < 0) out.push(id); });
    /* 아직 화면에 없는 사용자 추가 장은 기준 장(after) 바로 아래 자리를 지킨다 */
    STATE.custom.forEach(function (c) {
      if (!c || out.indexOf(c.id) >= 0) return;
      var i = out.indexOf(c.after);
      if (i >= 0) out.splice(i + 1, 0, c.id); else out.push(c.id);
    });
    STATE.hidden.forEach(function (id) {
      if (out.indexOf(id) < 0) out.push(id);
    });
    STATE.order = out;
  }

  function saveAll(opts) {
    opts = opts || {};
    try { syncOrder(); } catch (e) {}
    STATE.rev = Date.now();
    var ok = saveLocal();
    if (!ok) return Promise.resolve(false);
    if (!PIN) { setStatus('이 기기에만 저장됨'); return Promise.resolve(false); }
    setStatus('서버에 저장 중…');
    return fetch(WORKER + '/?deck=' + encodeURIComponent(DECK), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Pin': PIN },
      body: JSON.stringify({ rev: STATE.rev, data: sanitizeState(STATE) })
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) { PIN = ''; sset(K.pin, null); throw new Error('pin'); }
      if (r.status === 429) throw new Error('locked');
      if (!r.ok) throw new Error('http' + r.status);
      return r.json();
    }).then(function (j) {
      connected = true;
      serverRev = j.rev || STATE.rev;
      setStatus('서버 저장 완료 · ' + nowTime(j.ts || Date.now()));
      return true;
    }).catch(function (err) {
      connected = false;
      setStatus(err && err.message === 'pin' ? 'PIN 확인이 만료됐어요 · 편집을 다시 열어 주세요'
        : err && err.message === 'locked' ? 'PIN 잠김 · 잠시 후 다시 · 기기에만 저장됨'
        : '서버 저장 실패 · 기기에만 저장됨');
      return false;
    });
  }
  var serverTimer = null;
  function saveSoon(serverTo) {
    saveLocal();
    clearTimeout(serverTimer);
    serverTimer = setTimeout(function () { saveAll(); }, serverTo || 2200);
  }
  function saveNow() {
    clearTimeout(serverTimer);
    return saveAll();
  }

  function pushUndo() {
    undoStack.push(snapshot());
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    paintBar();
  }

  function structuresMatch(a, b) { return structKey(a) === structKey(b); }

  function reloadTo(id) {
    if (id) sset(K.pos, id);
    sset(K.editing, '1');
    location.reload();
  }

  /* -------------------------------------------------------------------- undo */
  function undo() {
    if (!undoStack.length) { toast('되돌릴 내용이 없어요'); return; }
    var before = snapshot();
    var prev = undoStack.pop();
    redoStack.push(before);
    var st = normalize(JSON.parse(prev));
    var structural = !structuresMatch(st, STATE);
    STATE = st;
    saveLocal();
    if (structural) { saveNow(); reloadTo(idOf(currentSlide())); return; }
    reapplyAll();
    paintBar(); renderPanel();
    saveSoon(1200);
    toast('되돌렸어요');
  }
  function redo() {
    if (!redoStack.length) { toast('다시 실행할 내용이 없어요'); return; }
    var before = snapshot();
    var next = redoStack.pop();
    undoStack.push(before);
    var st = normalize(JSON.parse(next));
    var structural = !structuresMatch(st, STATE);
    STATE = st;
    saveLocal();
    if (structural) { saveNow(); reloadTo(idOf(currentSlide())); return; }
    reapplyAll();
    paintBar(); renderPanel();
    toast('다시 적용했어요');
  }

  /* ------------------------------------------------------------------ blocks */
  function isBlockEl(n) {
    if (!n || n.nodeType !== 1) return false;
    var t = n.tagName;
    if (t === 'SVG' || t === 'IMG' || t === 'FIGURE' || t === 'TABLE' || t === 'HR') return true;
    var d = '';
    try { d = getComputedStyle(n).display; } catch (e) {}
    return d === 'block' || d === 'flex' || d === 'grid' || d === 'table' || d === 'list-item' || d === 'flow-root';
  }
  function blockFor(node, slide) {
    var n = node;
    while (n && n !== slide && n.nodeType === 1) {
      if (n.hasAttribute('data-se-bk') && isBlockEl(n)) return n;
      n = n.parentElement;
    }
    return null;
  }
  function blockKey(e) { return e ? e.getAttribute('data-se-bk') : ''; }
  function blockOffset(e) {
    var b = STATE.blocks[blockKey(e)];
    return b ? { x: b.x || 0, y: b.y || 0 } : { x: 0, y: 0 };
  }
  function setBlockOffset(e, x, y) {
    var k = blockKey(e);
    if (!k) return;
    if (!x && !y) { delete STATE.blocks[k]; setTranslate(e, 0, 0); }
    else { STATE.blocks[k] = { x: Math.round(x), y: Math.round(y) }; setTranslate(e, x, y); }
  }
  function selectBlock(node) {
    var sl = slideOf(node);
    if (!sl) return;
    var b = blockFor(node, sl);
    if (!b) { deselectBlock(); return; }
    if (selectedBlock === b) return;
    deselectBlock();
    selectedBlock = b;
    b.classList.add('se-sel');
    showMoveTip();
  }
  function deselectBlock() {
    if (selectedBlock) selectedBlock.classList.remove('se-sel');
    selectedBlock = null;
    var tip = $('#seMoveTip');
    if (tip) tip.hidden = true;
  }

  /* --------------------------------------------------------------------- UI */
  function buildEntry() {
    var controls = $('.topbar .controls') || $('.topbar');
    if (!controls || $('#seEntry')) return;
    var b = mk('button', 'se-entry');
    b.id = 'seEntry';
    b.type = 'button';
    b.setAttribute('data-se-ui', '');
    b.title = '교사용 편집 모드 (PIN)';
    b.innerHTML = '<span aria-hidden="true">✏️</span><span class="se-entry-t">편집</span>';
    b.addEventListener('click', function () { b.blur(); if (editing) exitEdit(); else askPin(); });
    controls.insertBefore(b, controls.firstChild);
  }

  function paintBar() {
    if (!bar) return;
    var u = bar.querySelector('[data-cmd="undo"]');
    if (u) u.disabled = !undoStack.length;
  }

  function buildBar() {
    if (bar) { bar.hidden = false; return; }
    var header = $('.topbar');
    bar = mk('div', '', '');
    bar.id = 'seBar';
    bar.setAttribute('data-se-ui', '');
    bar.innerHTML =
      '<span class="se-tag">✏️ 편집 모드</span>' +
      '<button type="button" data-cmd="slides">🗂 장 목록</button>' +
      '<button type="button" data-cmd="move">✥ 위치 조정</button>' +
      '<button type="button" data-cmd="undo">↩ 되돌리기</button>' +
      '<button type="button" data-cmd="save">💾 저장</button>' +
      '<button type="button" data-cmd="export">⤓ HTML 내려받기</button>' +
      '<button type="button" data-cmd="reset">↺ 전체 원본</button>' +
      '<span class="se-st" id="seSt"></span>' +
      '<button type="button" data-cmd="exit">🔓 편집 종료</button>';
    header.parentNode.insertBefore(bar, header.nextSibling);
    statusEl = bar.querySelector('#seSt');
    bar.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-cmd]') : null;
      if (!b) return;
      var cmd = b.getAttribute('data-cmd');
      if (cmd === 'slides') togglePanel();
      else if (cmd === 'move') toggleMove();
      else if (cmd === 'undo') undo();
      else if (cmd === 'save') saveNow().then(function (ok) { toast(ok ? '서버에 저장했어요' : '이 기기에 저장했어요'); });
      else if (cmd === 'export') exportHTML();
      else if (cmd === 'reset') resetAll();
      else if (cmd === 'exit') exitEdit();
      b.blur();
    });
    paintBar();
    setStatus(PIN ? '편집 중' : '오프라인 편집');
  }

  function toggleMove() {
    moveMode = !moveMode;
    document.documentElement.classList.toggle('se-move', moveMode);
    var b = bar && bar.querySelector('[data-cmd="move"]');
    if (b) b.classList.toggle('on', moveMode);
    if (!moveMode) deselectBlock();
    else toast('옮길 카드나 글자를 눌러 드래그하세요 · 방향키로 미세 조정');
  }

  /* 글자 도구 말풍선 */
  function showBubble(el) {
    if (!el) return;
    if (!bubble) {
      bubble = mk('div', '', '');
      bubble.id = 'seBub';
      bubble.setAttribute('data-se-ui', '');
      document.body.appendChild(bubble);
      bubble.addEventListener('mousedown', function (e) { e.preventDefault(); });
      bubble.addEventListener('click', onBubbleClick);
    }
    var fs = Math.round(parseFloat(getComputedStyle(el).fontSize) || 16);
    var cur = el.style.color ? rgbHex(el.style.color) : '';
    bubble.innerHTML =
      '<span class="se-bubttl" data-fs>' + fs + 'px</span>' +
      '<button type="button" data-a="dec" title="글자 작게">A−</button>' +
      '<button type="button" data-a="inc" title="글자 크게">A+</button>' +
      COLORS.map(function (c) {
        return '<button type="button" class="se-sw' + (cur && cur.toLowerCase() === c.c.toLowerCase() ? ' on' : '') + '" data-a="color" data-c="' + c.c + '" title="' + c.n + '" style="background:' + c.c + '"></button>';
      }).join('') +
      '<button type="button" data-a="clr" title="색 지우기">⌫</button>' +
      '<button type="button" data-a="reset" title="이 글자 원본으로">↺</button>';
    bubble.hidden = false;
    bubble._el = el;
    positionBubble(el);
  }
  function positionBubble(el) {
    if (!bubble || bubble.hidden) return;
    var r = el.getBoundingClientRect();
    var w = bubble.offsetWidth || 260, h = bubble.offsetHeight || 36;
    var x = clamp(r.left, 8, Math.max(8, innerWidth - w - 8));
    var y = r.top - h - 8;
    if (y < 8) y = Math.min(innerHeight - h - 8, r.bottom + 8);
    bubble.style.left = x + 'px';
    bubble.style.top = y + 'px';
  }
  function hideBubble() { if (bubble) bubble.hidden = true; if (bubble) bubble._el = null; }
  function rgbHex(v) {
    var m2 = String(v).match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    if (!m2) return v;
    return '#' + [1, 2, 3].map(function (i) { return ('0' + (+m2[i]).toString(16)).slice(-2); }).join('');
  }
  function onBubbleClick(e) {
    e.preventDefault();
    e.stopPropagation();
    var b = e.target.closest ? e.target.closest('[data-a]') : null;
    if (!b || !bubble || !bubble._el) return;
    var el = bubble._el, k = el.getAttribute('data-se-k');
    if (!k) return;
    var a = b.getAttribute('data-a');
    if (a === 'dec' || a === 'inc') {
      pushUndo();
      var fs = parseFloat(getComputedStyle(el).fontSize) || 16;
      var nf = clamp(Math.round(fs + (a === 'inc' ? Math.max(1, fs * 0.12) : -Math.max(1, fs * 0.12))), 9, 160);
      el.style.fontSize = nf + 'px';
      var it = STATE.items[k] || (STATE.items[k] = {});
      it.fs = nf;
      var lbl = bubble.querySelector('[data-fs]');
      if (lbl) lbl.textContent = nf + 'px';
      saveSoon();
    } else if (a === 'color') {
      pushUndo();
      var c = b.getAttribute('data-c');
      el.style.color = c;
      var it2 = STATE.items[k] || (STATE.items[k] = {});
      it2.c = c;
      each(bubble.querySelectorAll('.se-sw'), function (s) { s.classList.toggle('on', s === b); });
      saveSoon();
    } else if (a === 'clr') {
      pushUndo();
      el.style.color = '';
      if (STATE.items[k]) { delete STATE.items[k].c; pruneItem(k); }
      each(bubble.querySelectorAll('.se-sw'), function (s) { s.classList.remove('on'); });
      saveSoon();
    } else if (a === 'reset') {
      pushUndo();
      resetItem(el);
      hideBubble();
      saveNow();
    }
  }
  function pruneItem(k) {
    var it = STATE.items[k];
    if (!it) return;
    if (!it.h && !it.fs && !it.c) delete STATE.items[k];
  }
  function resetItem(el) {
    var k = el.getAttribute('data-se-k');
    if (!k) return;
    if (ORIG.has(el)) el.innerHTML = ORIG.get(el);
    el.style.fontSize = '';
    el.style.color = '';
    delete STATE.items[k];
  }

  /* 편집 모드로 요소 등록/해제 */
  function markEditables(on) {
    $$(EDITABLE_SEL).forEach(function (e) {
      if (!e.closest || !e.closest('.slide')) return;
      if (on) {
        remember(e);
        e.setAttribute('contenteditable', 'true');
        e.setAttribute('spellcheck', 'false');
      } else {
        e.removeAttribute('contenteditable');
        e.removeAttribute('spellcheck');
      }
    });
  }

  /* ------------------------------------------------------------- text commit */
  function commitText(el) {
    if (!el || !el.getAttribute) return;
    var k = el.getAttribute('data-se-k');
    if (!k) return;
    var orig = ORIG.has(el) ? ORIG.get(el) : '';
    var html = el.innerHTML;
    if (html === orig) {
      if (STATE.items[k]) { delete STATE.items[k].h; pruneItem(k); }
    } else {
      var it = STATE.items[k] || (STATE.items[k] = {});
      it.h = html;
    }
    saveSoon();
  }

  /* ------------------------------------------------------------------ panel */
  function togglePanel() {
    if (!panel) { toast('편집 모드에서 장 목록을 열 수 있어요'); return; }
    panel.hidden = !panel.hidden;
    var b = bar && bar.querySelector('[data-cmd="slides"]');
    if (b) b.classList.toggle('on', !panel.hidden);
    if (!panel.hidden) {
      /* 편집 툴바(과 상단바)를 가리지 않도록 그 아래에서 열기 */
      try {
        var bb = bar ? bar.getBoundingClientRect().bottom : 0;
        panel.style.top = Math.max(0, Math.round(bb)) + 'px';
      } catch (e) {}
      renderPanel();
    }
    return panel.hidden;
  }
  /* ------------------------------------------------------- 장별 수정 메모 */
  function ensureNotes() {
    if (!STATE.notes || typeof STATE.notes !== 'object') STATE.notes = {};
    slidesNow().forEach(function (s) {
      each(s.querySelectorAll(':scope > .se-note, .se-note'), function (n) { n.parentNode.removeChild(n); });
      var id = idOf(s);
      if (!id) return;
      var box = mk('div', 'se-note', '');
      box.setAttribute('data-se-ui', '');
      box.innerHTML = '<label>✏️ 수정 메모 (교사용 · 이 장에서 고칠 내용)</label>';
      var ta = mk('textarea', 'se-note-ta', '');
      ta.setAttribute('rows', '2');
      ta.setAttribute('placeholder', '예: 그림 화살표 방향을 바꿔 주세요');
      ta.value = STATE.notes[id] || '';
      box.appendChild(ta);
      var host = s.querySelector(':scope > .wrap') || s;
      host.appendChild(box);
    });
  }
  function onNoteInput(e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('se-note-ta')) return;
    var id = idOf(slideOf(t));
    if (!id) return;
    if (!STATE.notes || typeof STATE.notes !== 'object') STATE.notes = {};
    var v = t.value.slice(0, 2000);
    if (v.trim()) STATE.notes[id] = v; else delete STATE.notes[id];
    saveLocal();
    saveSoon(1200);
    refreshReq();
  }
  function reqText() {
    var title = (document.title || '').replace(/\s*[|·-]\s*.*$/, '').trim() || '전기와 자기 수업';
    var out = [], n = 0;
    slidesNow().forEach(function (s, i) {
      var memo = ((STATE.notes && STATE.notes[idOf(s)]) || '').trim();
      if (!memo) return;
      n++;
      var t = s.getAttribute('data-title') || '';
      out.push('슬라이드 ' + (i + 1) + ' (' + t + '): ' + memo.replace(/\s*\n+\s*/g, ' / '));
    });
    if (!n) return { text: '', count: 0, title: title };
    return {
      text: '「' + title + '」 수업 파일을 아래 장별 수정 사항대로 고쳐 주세요.\n\n' + out.join('\n') + '\n',
      count: n, title: title
    };
  }
  function refreshReq() {
    var ta = $('#seReqText'), cnt = $('#seReqCount');
    if (!ta) return;
    var r = reqText();
    ta.value = r.count ? r.text : '아직 적은 수정 메모가 없어요. 장을 보면서 "수정 메모"에 적어 주세요.';
    if (cnt) cnt.textContent = (r.count ? r.count + '개 장' : '') + (statusEl ? ' · ' + (statusEl.textContent || '') : '');
  }
  function showTab(name) {
    if (!panel) return;
    var list = panel.querySelector('#seList'), req = panel.querySelector('#seReq');
    if (list) list.hidden = name !== 'list';
    if (req) req.hidden = name !== 'req';
    each(panel.querySelectorAll('.se-tabs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === name); });
    if (name === 'req') refreshReq();
  }
  function copyReq() {
    var ta = $('#seReqText');
    if (!ta) return;
    var r = reqText();
    if (!r.count) { toast('먼저 수정 메모를 적어 주세요'); return; }
    var fallback = function () {
      ta.removeAttribute('readonly'); ta.focus(); ta.select(); ta.setSelectionRange(0, 999999);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) {}
      ta.setAttribute('readonly', ''); ta.blur();
      toast(ok ? '수정 요청 글을 복사했어요' : '글을 직접 선택해서 복사해 주세요');
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(r.text).then(function () { toast('수정 요청 글을 복사했어요'); }, fallback);
    } else fallback();
  }

  function buildPanel() {
    if (panel) return;
    panel = mk('aside', '', '');
    panel.id = 'sePanel';
    panel.setAttribute('data-se-ui', '');
    panel.innerHTML =
      '<div class="se-ph"><b>🗂 장 목록</b><button type="button" class="se-x" data-x="close" aria-label="닫기">✕</button></div>' +
      '<div class="se-tabs"><button type="button" data-tab="list" class="on">장 목록</button><button type="button" data-tab="req">수정 요청 모음</button></div>' +
      '<div class="se-list" id="seList"></div>' +
      '<div class="se-req" id="seReq" hidden>' +
        '<p class="se-hint">장마다 적어 둔 수정 메모를 모았어요. 아래 글을 복사해서 Claude에게 붙여넣으면 됩니다.</p>' +
        '<textarea id="seReqText" readonly aria-label="수정 요청 글"></textarea>' +
        '<div class="se-reqbtns"><button type="button" data-x="copy">📋 복사</button><span id="seReqCount"></span></div>' +
      '</div>' +
      '<div class="se-pf"><button type="button" data-x="add">＋ 새 장</button><button type="button" data-x="resetdeck">↺ 전체 원본</button></div>';
    document.body.appendChild(panel);
    panel.hidden = true;
    panel.addEventListener('click', onPanelClick);
    panel.addEventListener('change', onPanelChange);
  }
  function renderPanel() {
    if (!panel) return;
    var list = panel.querySelector('#seList');
    if (!list) return;
    var slides = slidesNow();
    var curId = idOf(currentSlide());
    var html = slides.map(function (s, i) {
      var id = idOf(s);
      var t = s.getAttribute('data-title') || '';
      var sub = s.getAttribute('data-sub') || '';
      var custom = s.hasAttribute('data-se-custom');
      return '<div class="se-row' + (id === curId ? ' cur' : '') + '" data-id="' + id + '">' +
        '<span class="se-n">' + ('0' + (i + 1)).slice(-2) + '</span>' +
        '<span class="se-ttl"><input type="text" data-f="title" value="' + escAttr(t) + '" aria-label="장 제목"><small>' + escAttr(sub) + '</small></span>' +
        '<span class="se-acts">' +
        '<button type="button" data-a="up" title="위로">↑</button>' +
        '<button type="button" data-a="down" title="아래로">↓</button>' +
        '<button type="button" data-a="go" title="이 장으로">→</button>' +
        '<button type="button" data-a="hide" title="숨기기">👁</button>' +
        '<button type="button" data-a="dup" title="복제">⧉</button>' +
        '<button type="button" data-a="sreset" title="이 장 원본으로">↺</button>' +
        (custom ? '<button type="button" class="del" data-a="del" title="삭제">🗑</button>' : '') +
        '</span></div>';
    }).join('');
    var hidden = STATE.hidden.length
      ? '<div class="se-sub2">숨긴 장 (' + STATE.hidden.length + ')</div>' + STATE.hidden.map(function (id) {
        var t = (STATE.slides[id] && STATE.slides[id].title) || id;
        return '<div class="se-row hid" data-id="' + id + '"><span class="se-n">–</span><span class="se-ttl"><input type="text" data-f="title" value="' + escAttr(t) + '"><small>수업에서 건너뜁니다</small></span><span class="se-acts"><button type="button" data-a="unhide" title="되살리기">👁</button></span></div>';
      }).join('')
      : '';
    list.innerHTML = html + hidden;
    refreshReq();
  }
  function escAttr(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }
  function currentSlide() {
    var dots = $$('#dotsRow .dot');
    for (var i = 0; i < dots.length; i++) if (dots[i].classList.contains('active')) return slidesNow()[i] || null;
    var a = $('.slide.active');
    return a || slidesNow()[0] || null;
  }
  function goSlide(id) {
    var slides = slidesNow();
    var idx = -1;
    slides.forEach(function (s, i) { if (idOf(s) === id) idx = i; });
    if (idx < 0) return;
    var dots = $$('#dotsRow .dot');
    if (dots[idx]) { dots[idx].click(); return; }
    var target = slides[idx];
    slides.forEach(function (s) { s.classList.toggle('active', s === target); });
  }

  function onPanelChange(e) {
    var inp = e.target;
    if (!inp || !inp.getAttribute || inp.getAttribute('data-f') !== 'title') return;
    var row = inp.closest('.se-row');
    if (!row) return;
    var id = row.getAttribute('data-id');
    var val = inp.value.slice(0, 60);
    pushUndo();
    var mm = STATE.slides[id] || (STATE.slides[id] = {});
    mm.title = val;
    var s = slideById(id);
    if (s) s.setAttribute('data-title', val);
    var lbl = $('#idxLbl');
    if (s && lbl && s.classList.contains('active')) lbl.textContent = val;
    saveSoon(1500);
  }

  function onPanelClick(e) {
    var b = e.target.closest ? e.target.closest('[data-x],[data-a],[data-tab]') : null;
    if (!b) return;
    if (b.hasAttribute('data-tab')) { showTab(b.getAttribute('data-tab')); return; }
    var x = b.getAttribute('data-x'), a = b.getAttribute('data-a');
    if (x === 'copy') { copyReq(); return; }
    if (x === 'close') { panel.hidden = true; return; }
    if (x === 'add') { addSlide(); return; }
    if (x === 'resetdeck') { resetAll(); return; }
    var row = b.closest('.se-row');
    if (!row) return;
    var id = row.getAttribute('data-id');
    if (a === 'go') { goSlide(id); renderPanel(); return; }
    if (a === 'hide') { hideSlide(id); return; }
    if (a === 'unhide') { unhideSlide(id); return; }
    if (a === 'dup') { dupSlide(id); return; }
    if (a === 'sreset') { resetSlide(id); return; }
    if (a === 'del') { delSlide(id); return; }
    if (a === 'up' || a === 'down') { moveSlide(id, a === 'up' ? -1 : 1); return; }
  }

  function orderList() {
    return slidesNow().map(idOf);
  }
  function moveSlide(id, dir) {
    var list = orderList();
    var i = list.indexOf(id);
    if (i < 0) return;
    var j = i + dir;
    if (j < 0 || j >= list.length) return;
    pushUndo();
    var t = list[i]; list[i] = list[j]; list[j] = t;
    STATE.order = list;
    saveNow();
    reloadTo(id);
  }
  function hideSlide(id) {
    var visible = slidesNow().filter(function (s) { return idOf(s) !== id; });
    if (visible.length < 1) { toast('모든 장을 숨길 수는 없어요'); return; }
    pushUndo();
    var s = slideById(id);
    if (s) {
      var mm = STATE.slides[id] || (STATE.slides[id] = {});
      if (mm.title == null) mm.title = s.getAttribute('data-title') || '';
      if (mm.sub == null) mm.sub = s.getAttribute('data-sub') || '';
    }
    if (STATE.hidden.indexOf(id) < 0) STATE.hidden.push(id);
    saveNow();
    reloadTo(idOf(currentSlide()));
  }
  function unhideSlide(id) {
    pushUndo();
    STATE.hidden = STATE.hidden.filter(function (x) { return x !== id; });
    saveNow();
    reloadTo(id);
  }
  function cleanCloneHTML(sec) {
    var c = sec.cloneNode(true);
    each(c.querySelectorAll('[contenteditable]'), function (n) { n.removeAttribute('contenteditable'); n.removeAttribute('spellcheck'); });
    each(c.querySelectorAll('[data-se-k],[data-se-bk]'), function (n) { n.removeAttribute('data-se-k'); n.removeAttribute('data-se-bk'); });
    each(c.querySelectorAll('.se-note'), function (n) { n.parentNode.removeChild(n); });
    each(c.querySelectorAll('[data-step]'), function (n) { n.classList.remove('on'); n.style.transitionDelay = ''; });
    each(c.querySelectorAll('.quiz'), function (n) { n.classList.remove('answered'); });
    each(c.querySelectorAll('.opt'), function (n) { n.classList.remove('correct', 'wrong'); n.removeAttribute('disabled'); });
    each(c.querySelectorAll('[id]'), function (n) { n.removeAttribute('id'); });
    c.className = (c.getAttribute('class') || '').replace(/\bse-[a-z]+\b/g, '').trim();
    c.removeAttribute('data-se-id');
    c.removeAttribute('data-se-custom');
    return c.outerHTML;
  }
  function resetSlide(id) {
    if (!window.confirm('이 장의 수정을 모두 지우고 원본으로 되돌릴까요?')) return;
    pushUndo();
    var prefix = id + '.';
    Object.keys(STATE.items).forEach(function (k) {
      if (k.indexOf(prefix) === 0) delete STATE.items[k];
    });
    Object.keys(STATE.blocks).forEach(function (k) {
      if (k.indexOf(id + '#') === 0) delete STATE.blocks[k];
    });
    Object.keys(STATE.blockOrder).forEach(function (k) {
      if (k.indexOf(id + '#') === 0) delete STATE.blockOrder[k];
    });
    var mm = STATE.slides[id];
    if (mm) { delete mm.title; delete mm.sub; }
    if (STATE.slides[id] && !Object.keys(STATE.slides[id]).length) delete STATE.slides[id];
    saveNow();
    reloadTo(id);
  }
  function dupSlide(id) {
    var s = slideById(id);
    if (!s) return;
    pushUndo();
    var html = cleanCloneHTML(s);
    var cid = 'c' + Date.now().toString(36);
    STATE.custom.push({ id: cid, after: id, html: html });
    saveNow();
    reloadTo(cid);
  }
  function delSlide(id) {
    if (!window.confirm('이 장을 삭제할까요? (되돌리기로 복구할 수 있습니다)')) return;
    pushUndo();
    var node = slideById(id);
    if (node && node.parentNode) node.parentNode.removeChild(node);
    STATE.custom = STATE.custom.filter(function (c) { return c.id !== id; });
    STATE.order = STATE.order.filter(function (x) { return x !== id; });
    STATE.hidden = STATE.hidden.filter(function (x) { return x !== id; });
    delete STATE.slides[id];
    saveNow();
    reloadTo('');
  }
  function blankSlideHTML() {
    return '<section class="slide" data-title="새 장" data-sub="">' +
      '<div class="wrap"><div class="head"><div class="eyebrow">새 장</div>' +
      '<h2 class="h">제목을 입력하세요</h2></div>' +
      '<div class="cards-2"><div class="card"><h3>소제목</h3><p>내용을 입력하세요.</p></div>' +
      '<div class="card"><h3>소제목</h3><p>내용을 입력하세요.</p></div></div></div></section>';
  }
  function addSlide() {
    pushUndo();
    var cid = 'c' + Date.now().toString(36);
    var after = idOf(currentSlide());
    STATE.custom.push({ id: cid, after: after, html: blankSlideHTML() });
    saveNow();
    reloadTo(cid);
  }

  function resetAll() {
    if (!window.confirm('모든 수정을 지우고 원본 슬라이드로 되돌릴까요?')) return;
    STATE = emptyState();
    STATE.rev = Date.now();
    lset(K.state, null);
    if (PIN) {
      fetch(WORKER + '/?deck=' + encodeURIComponent(DECK), {
        method: 'DELETE', headers: { 'X-Pin': PIN }
      }).catch(function () {});
    }
    toast('원본으로 되돌리는 중…');
    sset(K.pos, null);
    setTimeout(function () { location.reload(); }, 320);
  }

  /* ----------------------------------------------------------------- export */
  function exportHTML() {
    saveLocal();
    var doc = document.documentElement.cloneNode(true);
    each(doc.querySelectorAll('[data-se-ui]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    each(doc.querySelectorAll('script[src*="slide_editor"]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    each(doc.querySelectorAll('style[data-se-style]'), function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    each(doc.querySelectorAll('[contenteditable]'), function (n) { n.removeAttribute('contenteditable'); n.removeAttribute('spellcheck'); });
    each(doc.querySelectorAll('[data-se-k]'), function (n) { n.removeAttribute('data-se-k'); });
    each(doc.querySelectorAll('[data-se-bk]'), function (n) { n.removeAttribute('data-se-bk'); });
    each(doc.querySelectorAll('.se-sel'), function (n) { n.classList.remove('se-sel'); });
    each(doc.querySelectorAll('[data-step]'), function (n) { n.classList.remove('on'); n.style.transitionDelay = ''; });
    each(doc.querySelectorAll('.quiz'), function (n) { n.classList.remove('answered'); });
    each(doc.querySelectorAll('.opt'), function (n) { n.classList.remove('correct', 'wrong'); n.removeAttribute('disabled'); });
    each(doc.querySelectorAll('.hint'), function (n) { n.classList.remove('show'); });
    var dr = doc.querySelector('#dotsRow'); if (dr) dr.innerHTML = '';
    var th = doc.querySelector('#thumbs'); if (th) th.innerHTML = '';
    doc.classList.remove('se-editing');
    doc.classList.remove('se-move');
    if (!doc.getAttribute('class')) doc.removeAttribute('class');
    var html = '<!DOCTYPE html>\n' + doc.outerHTML;
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = DECK + '_slides_edited.html';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) {} if (a.parentNode) a.parentNode.removeChild(a); }, 4000);
    toast('수정본 HTML을 내려받았습니다 · USB·다른 PC에 그대로 열 수 있어요');
  }

  /* -------------------------------------------------------------- edit mode */
  function unlock(silent) {
    if (editing) return;
    editing = true;
    sset(K.editing, '1');
    document.documentElement.classList.add('se-editing');
    buildBar();
    buildPanel();
    markEditables(true);
    paintBar();
    renderPanel();
    var e = $('#seEntry');
    if (e) e.classList.add('on');
    if (!silent) toast('편집 모드 · 글자를 눌러 고치고, 카드는 ✥ 위치 조정으로 옮기세요', 3200);
  }
  function exitEdit() {
    commitText(document.activeElement && document.activeElement.closest ? document.activeElement.closest('[data-se-k]') : null);
    editing = false;
    moveMode = false;
    sset(K.editing, null);
    document.documentElement.classList.remove('se-editing', 'se-move');
    markEditables(false);
    deselectBlock();
    hideBubble();
    if (bar) bar.hidden = true;
    if (panel) panel.hidden = true;
    var e = $('#seEntry');
    if (e) e.classList.remove('on');
    saveSoon(600);
  }

  /* ---------------------------------------------------------------- PIN UI */
  function askPin() {
    if (PIN) { unlock(); return; }
    openPinModal();
  }

  function openPinModal() {
    if (pinModal) { pinModal.hidden = false; pinModal.querySelector('.se-pin').focus(); return; }
    pinModal = mk('div', '', '');
    pinModal.id = 'sePin';
    pinModal.setAttribute('data-se-ui', '');
    pinModal.innerHTML =
      '<div class="se-card" role="dialog" aria-modal="true" aria-labelledby="sePinT">' +
      '<h2 id="sePinT">✏️ 교사용 편집 모드</h2>' +
      '<p class="se-sub">PIN 4자리를 입력하세요. 이 탭을 닫을 때까지 다시 묻지 않습니다.</p>' +
      '<input class="se-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" placeholder="••••" aria-label="PIN 4자리">' +
      '<div class="se-msg" id="sePinMsg"></div>' +
      '<div class="se-row"><button type="button" class="se-b" data-x="cancel">취소</button>' +
      '<button type="button" class="se-b go" data-x="ok">들어가기</button></div>' +
      '<p class="se-note">PIN은 Cloudflare Worker에서 확인합니다. PIN은 이 파일에 저장되어 있지 않습니다.</p>' +
      '</div>';
    document.body.appendChild(pinModal);
    var input = pinModal.querySelector('.se-pin');
    var msg = pinModal.querySelector('#sePinMsg');
    function close() { if (pinModal) pinModal.hidden = true; }
    function say(t, ok) { msg.textContent = t; msg.className = 'se-msg' + (ok ? ' ok' : ''); }
    var busy = false, lockTimer = null;
    function setDisabled(on) {
      input.disabled = on;
      pinModal.querySelectorAll('button').forEach(function (b) { b.disabled = on; });
    }
    function submit() {
      if (busy) return;
      var v = (input.value || '').replace(/\D/g, '').slice(0, 4);
      if (v.length !== 4) { say('4자리를 입력해 주세요'); return; }
      busy = true;
      say('확인 중…', true);
      setDisabled(true);
      verifyPin(v).then(function (res) {
        busy = false;
        if (res.reason !== 'locked') setDisabled(false);
        if (res.ok) {
          PIN = v; sset(K.pin, PIN); lset(K.auth, '1');
          say('확인했습니다', true);
          close();
          unlock();
          return;
        }
        if (res.reason === 'net' || res.reason === 'http0') {
          if (lget(K.auth) === '1') {
            say('서버에 연결하지 못했어요. 이 기기에서 앞서 인증한 기록이 있어 오프라인 편집으로 엽니다.', false);
            var row = pinModal.querySelector('.se-row');
            row.innerHTML = '<button type="button" class="se-b" data-x="cancel">취소</button>' +
              '<button type="button" class="se-b go" data-x="offline">오프라인 편집</button>';
            row.querySelector('[data-x="offline"]').addEventListener('click', function () {
              PIN = ''; sset(K.pin, null); close(); unlock();
            });
            row.querySelector('[data-x="cancel"]').addEventListener('click', close);
          } else {
            say('서버에 연결하지 못했어요. 네트워크를 확인하거나, Worker가 배포됐는지 확인해 주세요.');
          }
          return;
        }
        if (res.reason === 'locked') {
          var mins = Math.max(1, Math.ceil((res.wait || 900) / 60));
          say('PIN을 여러 번 틀려서 잠겼어요. 약 ' + mins + '분 뒤에 다시 시도해 주세요.');
          input.value = '';
          clearTimeout(lockTimer);
          lockTimer = setTimeout(function () { setDisabled(false); say(''); input.focus(); }, (res.wait || 900) * 1000);
          return;
        }
        if (res.reason === 'http503') { say('Worker에 수업 편집 PIN(LESSON_PIN_CODE)이 설정되어 있지 않아요.'); return; }
        say('PIN이 맞지 않습니다');
        input.value = '';
        input.focus();
      });
    }
    pinModal.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-x]') : null;
      if (!b) return;
      var x = b.getAttribute('data-x');
      if (x === 'cancel') close();
      if (x === 'ok') submit();
    });
    input.addEventListener('input', function () {
      input.value = input.value.replace(/\D/g, '').slice(0, 4);
      if (input.value.length === 4) submit();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      if (e.key === 'Escape') close();
      e.stopPropagation();
    });
    setTimeout(function () { input.focus(); }, 60);
  }

  function verifyPin(pin) {
    return fetch(WORKER + '/?auth=1', { headers: { 'X-Pin': pin }, cache: 'no-store' })
      .then(function (r) {
        if (r.ok) { connected = true; return { ok: true }; }
        if (r.status === 401 || r.status === 403) { connected = true; return { ok: false, reason: 'bad' }; }
        if (r.status === 429) {
          connected = true;
          return r.json().then(function (j) { return { ok: false, reason: 'locked', wait: (j && j.retry_after) || 900 }; }, function () { return { ok: false, reason: 'locked', wait: 900 }; });
        }
        return { ok: false, reason: 'http' + r.status };
      })
      .catch(function () { connected = false; return { ok: false, reason: 'net' }; });
  }

  /* -------------------------------------------------------------- move tip */
  function showMoveTip() {
    var tip = $('#seMoveTip');
    if (!tip) {
      tip = mk('div', '', '');
      tip.id = 'seMoveTip';
      tip.setAttribute('data-se-ui', '');
      tip.innerHTML = '<span>✥ 드래그 또는 방향키(Shift 10px)</span>' +
        '<button type="button" data-m="prev">◀ 앞으로</button>' +
        '<button type="button" data-m="next">뒤로 ▶</button>' +
        '<button type="button" data-m="zero">↺ 위치</button>' +
        '<button type="button" data-m="close">✕</button>';
      document.body.appendChild(tip);
      tip.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-m]') : null;
        if (!b) return;
        var mm = b.getAttribute('data-m');
        if (mm === 'close') { deselectBlock(); return; }
        if (!selectedBlock) return;
        if (mm === 'zero') { pushUndo(); setBlockOffset(selectedBlock, 0, 0); saveSoon(); return; }
        moveSibling(mm === 'prev' ? -1 : 1);
        b.blur();
      });
    }
    tip.hidden = false;
  }
  function moveSibling(dir) {
    var b = selectedBlock;
    if (!b || !b.parentNode) return;
    var p = b.parentNode;
    var sibs = Array.prototype.filter.call(p.children, function (n) { return n.nodeType === 1; });
    var i = sibs.indexOf(b), j = i + dir;
    if (j < 0 || j >= sibs.length) { toast('더 옮길 곳이 없어요'); return; }
    pushUndo();
    if (dir < 0) p.insertBefore(b, sibs[j]);
    else p.insertBefore(sibs[j], b);
    var pk = blockKey(p) || 'root';
    STATE.blockOrder[pk] = Array.prototype.map.call(p.children, function (n) { return blockKey(n); }).filter(Boolean);
    saveNow();
    toast('순서를 바꿨어요');
  }

  /* ----------------------------------------------------------- input events */
  function bindEvents() {
    /* 클릭: 편집 중에는 수업 동작(퀴즈·버튼)을 막고, 위치 모드면 블록 선택 */
    document.addEventListener('click', function (e) {
      if (!editing) return;
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-se-ui]')) return;
      var sl = t.closest('.slide');
      if (!sl) return;
      if (t.closest('.opt,[data-act],[data-season],.btn,a,button,input,select,textarea')) e.stopPropagation();
      if (moveMode) {
        e.preventDefault();
        e.stopPropagation();
        selectBlock(t);
      }
    }, true);

    /* 글자 입력 */
    document.addEventListener('input', function (e) {
      if (!editing) return;
      var t = e.target;
      if (!t || !t.isContentEditable) return;
      var host = t.closest ? t.closest('[data-se-k]') : null;
      if (!host) return;
      if (!host._seUndo) { pushUndo(); host._seUndo = true; setTimeout(function () { host._seUndo = false; }, 1400); }
      clearTimeout(commitTimer);
      commitTimer = setTimeout(function () { commitText(host); }, 450);
      if (bubble && bubble._el === host) positionBubble(host);
    }, true);

    /* 붙여넣기는 순수 텍스트만 */
    document.addEventListener('paste', function (e) {
      if (!editing) return;
      var t = e.target;
      if (!t || !t.isContentEditable) return;
      e.preventDefault();
      var txt = '';
      try { txt = (e.clipboardData || window.clipboardData).getData('text/plain') || ''; } catch (err) {}
      txt = txt.replace(/\r\n?/g, '\n');
      try {
        if (!document.execCommand('insertText', false, txt)) throw new Error('no exec');
      } catch (err) {
        var sel = window.getSelection();
        if (sel && sel.rangeCount) {
          var r = sel.getRangeAt(0);
          r.deleteContents();
          var node = document.createTextNode(txt);
          r.insertNode(node);
          r.setStartAfter(node); r.collapse(true);
          sel.removeAllRanges(); sel.addRange(r);
        }
      }
      var host = t.closest ? t.closest('[data-se-k]') : null;
      if (host) { pushUndo(); commitText(host); }
    }, true);

    /* 포커스: 글자 도구 말풍선 */
    document.addEventListener('focusin', function (e) {
      if (!editing) return;
      var t = e.target;
      if (!t || !t.isContentEditable) return;
      var host = t.closest ? t.closest('[data-se-k]') : null;
      if (!host) return;
      showBubble(host);
    });
    document.addEventListener('focusout', function (e) {
      if (!editing) return;
      var t = e.target;
      if (!t || !t.isContentEditable) return;
      var host = t.closest ? t.closest('[data-se-k]') : null;
      if (host) commitText(host);
      setTimeout(function () {
        if (document.activeElement && document.activeElement.isContentEditable) return;
        hideBubble();
      }, 120);
    });

    /* 위치 모드 드래그 */
    document.addEventListener('pointerdown', function (e) {
      if (!editing || !moveMode) return;
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-se-ui]')) return;
      var sl = t.closest('.slide');
      if (!sl) return;
      var b = blockFor(t, sl);
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      selectBlock(b);
      var off = blockOffset(b);
      drag = { el: b, sx: e.clientX, sy: e.clientY, ox: off.x, oy: off.y, moved: false };
      pushUndo();
      window.addEventListener('pointermove', onDragMove);
      window.addEventListener('pointerup', onDragEnd, { once: true });
    }, true);

    /* 키보드 */
    window.addEventListener('keydown', function (e) {
      if (!editing) return;
      var t = e.target;
      var inText = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      var navKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Spacebar', 'Enter', 'PageDown', 'PageUp', ' ','g', 'G'];

      if (e.key === 'Escape') {
        if (pinModal && !pinModal.hidden) return;
        if (selectedBlock) { deselectBlock(); e.preventDefault(); e.stopPropagation(); return; }
        if (bubble && !bubble.hidden) { hideBubble(); if (t && t.blur) t.blur(); e.preventDefault(); e.stopPropagation(); return; }
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault(); e.stopPropagation();
        saveNow().then(function (ok) { toast(ok ? '서버에 저장했어요' : '이 기기에 저장했어요'); });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault(); e.stopPropagation();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if (inText) {
        if (navKeys.indexOf(e.key) >= 0) e.stopPropagation();
        return;
      }
      if (selectedBlock && moveMode && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) >= 0) {
        var d = e.shiftKey ? 10 : 1;
        var o = blockOffset(selectedBlock);
        var nx = o.x, ny = o.y;
        if (e.key === 'ArrowLeft') nx -= d;
        if (e.key === 'ArrowRight') nx += d;
        if (e.key === 'ArrowUp') ny -= d;
        if (e.key === 'ArrowDown') ny += d;
        e.preventDefault(); e.stopPropagation();
        setBlockOffset(selectedBlock, nx, ny);
        if (!selectedBlock._seUndo) { pushUndo(); selectedBlock._seUndo = true; setTimeout(function () { if (selectedBlock) selectedBlock._seUndo = false; }, 1200); }
        saveSoon();
      }
    }, true);

    window.addEventListener('resize', function () {
      if (bubble && !bubble.hidden && bubble._el) positionBubble(bubble._el);
    });
    window.addEventListener('scroll', function () {
      if (bubble && !bubble.hidden && bubble._el) positionBubble(bubble._el);
    }, true);
  }

  function onDragMove(e) {
    if (!drag) return;
    var dx = Math.round(e.clientX - drag.sx);
    var dy = Math.round(e.clientY - drag.sy);
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    setBlockOffset(drag.el, drag.ox + dx, drag.oy + dy);
  }
  function onDragEnd() {
    window.removeEventListener('pointermove', onDragMove);
    if (!drag) return;
    var moved = drag.moved;
    drag = null;
    if (moved) saveSoon(700);
    else undoStack.pop();
  }

  /* ---------------------------------------------------------- server sync */
  function syncFromServer() {
    if (!editing && connected === false) return;
    fetch(WORKER + '/?deck=' + encodeURIComponent(DECK) + '&_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { connected = false; return null; })
      .then(function (j) {
        if (!j || !j.ok) return;
        connected = true;
        if (!j.data) { if (j.rev) serverRev = j.rev; return; }
        var srv = normalize(j.data);
        serverRev = srv.rev;
        if (srv.rev > (STATE.rev || 0)) {
          if (sget(K.synced) === String(srv.rev)) return;
          sset(K.synced, String(srv.rev));
          try {
            lset(K.state, JSON.stringify({ rev: srv.rev, ts: j.ts || Date.now(), data: srv }));
          } catch (e) {}
          toast('다른 기기에서 저장한 최신 편집본을 불러옵니다…', 1600);
          if (editing) sset(K.editing, '1');
          setTimeout(function () { location.reload(); }, 500);
          return;
        }
        if (!editing) setStatus(PIN ? '편집 중' : '기기 저장');
      });
  }

  function restorePos() {
    var id = sget(K.pos);
    if (!id) return;
    sset(K.pos, null);
    var slides = slidesNow(), idx = -1;
    slides.forEach(function (s, i) { if (idOf(s) === id) idx = i; });
    if (idx < 0) return;
    var dots = $$('#dotsRow .dot');
    if (dots[idx]) dots[idx].click();
  }

  /* ------------------------------------------------------------------- boot */
  boot();

  function later() {
    injectCSS();
    buildEntry();
    restorePos();
    bindEvents();
    if (sget(K.editing) === '1' && PIN) unlock(true);
    else if (sget(K.editing) === '1' && !PIN) sset(K.editing, null);
    syncFromServer();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !(document.activeElement && document.activeElement.isContentEditable)) syncFromServer();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', later);
  else later();

  /* 외부(테스트)용 최소 노출 */
  window.SVLSlideEditor = {
    version: VERSION,
    deck: DECK,
    state: function () { return sanitizeState(STATE); },
    unlock: unlock,
    exit: exitEdit,
    save: saveNow,
    exportHTML: exportHTML,
    isEditing: function () { return editing; }
  };
})();
