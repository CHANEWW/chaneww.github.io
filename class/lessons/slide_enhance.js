/* ============================================================================
   Science Virtual LAB — 수업 슬라이드 공용 업그레이드 모듈
   file: class/lessons/slide_enhance.js

   ■ 무엇을 하나 (2026-12-04 찬우 님 지시)
     1) 미니 박스 순차 등장 — 장에 들어오면 제목·배지·상호작용 상자만 먼저 보이고,
        나머지 내용 상자는 다음(클릭·터치·→·Space·PageDown·다음 버튼)을 누를 때마다
        하나씩 나타납니다. 다 나온 뒤 한 번 더 누르면 다음 장으로 넘어갑니다.
     2) 좌우 스와이프 장 이동의 안전장치 — 판서 모드·가로 스크롤 영역에서 넘김이
        끼어들지 않게 막습니다(스와이프 자체는 각 덱의 기존 코드가 담당).
     3) 우측 상단 HTML 다운로드 버튼 — 상단 바의 `.iconbtn`과 같은 모양으로 넣고,
        PIN 게이트를 뺀 자립형 HTML을 내려받습니다(공용 스크립트는 파일 안에 인라인).

   ■ 넣는 방법 — `</head>` 앞, slide_draw.js 옆에 한 줄
       <script src="slide_draw.js" defer></script>
       <script src="slide_enhance.js" defer></script>

   ■ 덱 쪽 연결(이미 24개 덱에 들어 있음)
       goto()에서 reveal(slide) 대신 window.SVLSteps.enter(slide)를 부르고,
       next()/prev() 맨 앞에서 window.SVLSteps.next()/prev()가 true면 그대로 돌아갑니다.
       이전 장으로 갈 때는 window.SVLSteps.backward()를 먼저 불러 그 장을 모두 펼칩니다.
   ========================================================================== */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  if (window.SVLSteps && window.SVLSteps.version === VERSION) return;

  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var pendingMode = 'fresh';       /* 'fresh' = 앞으로 진입 · 'all' = 이전/직접 이동 */
  var state = null;                /* { slide, groups:[{els, imm, on}] } */

  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function activeSlide() {
    return document.querySelector('#stage .slide.active') ||
      document.querySelector('.stage > .slide.active');
  }
  function slideList() {
    return qsa('#stage .slide');
  }

  /* ---------- 1. 순차 등장 ------------------------------------------------ */

  /* 안쪽에 [data-step]을 품은 상자는 바깥 상자와 함께 나온다(그룹). */
  function isTopStep(el, slide) {
    var p = el.parentElement;
    while (p && p !== slide) {
      if (p.hasAttribute('data-step')) return false;
      p = p.parentElement;
    }
    return true;
  }

  var HEADINGS = /^(H1|H2|H3|H4|H5|H6)$/;
  var IMMEDIATE = /(^|\s)(eyebrow|badge|section-kicker|section-num|section-title|section-key|section-tags|small|hint|lead|kicker|tag|tags|crumb)(\s|$)/;

  /* 제목·배지처럼 '먼저 보여 줄' 상자인가 */
  function isHeadingLike(el) {
    if (HEADINGS.test(el.tagName)) return true;
    return IMMEDIATE.test(el.className || '');
  }

  /* 한 묶음으로 보여 줄 상자들 — 로드맵 칩처럼 작은 칩이 늘어선 줄은 한 번에 펼친다 */
  var TOGETHER = /(^|\s)(road|tags|section-tags)(\s|$)/;

  function buildGroups(slide) {
    var all = qsa('[data-step]', slide);
    var tops = all.filter(function (el) { return isTopStep(el, slide); });
    var out = [];
    var merged = [];
    tops.forEach(function (top) {
      var par = top.parentElement;
      if (par && par !== slide && TOGETHER.test(par.className || '')) {
        for (var i = 0; i < merged.length; i++) {
          if (merged[i].par === par) {
            merged[i].group.els = merged[i].group.els.concat([top], qsa('[data-step]', top));
            return;
          }
        }
        var g = { els: [top].concat(qsa('[data-step]', top)), head: isHeadingLike(top), imm: false, on: false };
        merged.push({ par: par, group: g });
        out.push(g);
        return;
      }
      out.push({ els: [top].concat(qsa('[data-step]', top)), head: isHeadingLike(top), imm: false, on: false });
    });
    /* 장 앞머리의 제목·배지 묶음만 즉시 보이고, 첫 내용 상자부터는 차례로.
       표지·간지는 그 장 전체를 처음부터 보여 준다. */
    var whole = slide.classList.contains('cover') || slide.classList.contains('section-slide');
    var hold = false, firstBox = true;
    out.forEach(function (g) {
      if (whole) { g.imm = true; return; }
      if (!hold && g.head) { g.imm = true; return; }
      /* 첫 내용 상자는 제목과 함께 보여 준다 — 빈 화면으로 시작하지 않게 */
      if (firstBox) { g.imm = true; firstBox = false; }
      hold = true;
    });
    return out;
  }

  function paint(group, on) {
    for (var i = 0; i < group.els.length; i++) {
      group.els[i].classList.toggle('on', on);
    }
  }

  function applyAll(groups, predicate) {
    for (var i = 0; i < groups.length; i++) {
      groups[i].on = predicate(groups[i]);
      paint(groups[i], groups[i].on);
    }
  }

  /* 이전/다음 버튼 상태 — 단계가 남아 있으면 마지막 장에서도 '다음'은 살아 있다.
     덱마다 버튼을 다루는 코드가 달라서, 화면(DOM) 상태를 보고 한 곳에서 맞춘다. */
  function syncButtons() {
    var slides = slideList();
    if (!slides.length) return;
    var slide = activeSlide();
    if (!slide) return;
    var i = slides.indexOf(slide);
    var steps = qsa('[data-step]', slide);
    var hidden = false, shown = false, reversible = false;
    for (var k = 0; k < steps.length; k++) {
      if (!steps[k].classList.contains('on')) { hidden = true; continue; }
      shown = true;
      if (!steps[k].closest('.slide.cover')) reversible = true;
    }
    if (state && state.slide === slide) {
      reversible = false;
      for (var g = 0; g < state.groups.length; g++) {
        if (state.groups[g].on && !state.groups[g].imm) { reversible = true; break; }
      }
    }
    var bn = document.getElementById('btnNext');
    var bp = document.getElementById('btnPrev');
    if (bn) bn.disabled = (i === slides.length - 1) && !hidden;
    if (bp) bp.disabled = (i === 0) && !reversible;
  }
  function syncNav() { syncButtons(); }

  var syncTick = null;
  function scheduleSync() {
    if (syncTick) return;
    syncTick = requestAnimationFrame(function () { syncTick = null; syncButtons(); });
  }
  function watchStage() {
    var stage = document.getElementById('stage');
    if (!stage || !window.MutationObserver) return;
    new MutationObserver(scheduleSync).observe(stage, {
      subtree: true, attributes: true, attributeFilter: ['class']
    });
    syncButtons();
  }

  function enter(slide) {
    if (!slide) return;
    var mode = pendingMode;
    pendingMode = 'fresh';
    var groups = buildGroups(slide);
    if (mode === 'all' || reduced) {
      applyAll(groups, function () { return true; });
    } else {
      applyAll(groups, function (g) { return g.imm; });
    }
    state = { slide: slide, groups: groups };
    syncNav();
  }

  function next() {
    if (!state || reduced) return false;
    var groups = state.groups;
    for (var i = 0; i < groups.length; i++) {
      if (!groups[i].on) {
        groups[i].on = true;
        paint(groups[i], true);
        syncNav();
        return true;
      }
    }
    return false;
  }

  function prev() {
    if (!state || reduced) return false;
    var groups = state.groups;
    for (var i = groups.length - 1; i >= 0; i--) {
      if (groups[i].on && !groups[i].imm) {
        groups[i].on = false;
        paint(groups[i], false);
        syncNav();
        return true;
      }
    }
    return false;
  }

  function backward() { pendingMode = 'all'; }
  function showAll() { pendingMode = 'all'; }

  /* 전체 보기의 썸네일·점 이동, Home/End는 '펼친 채로' 들어간다. */
  function revealActiveSoon() {
    setTimeout(function () {
      var s = activeSlide();
      if (!s) return;
      if (state && state.slide === s) { syncButtons(); return; }
      /* 공용 단계 엔진을 쓰지 않는 덱(기존 6종)은 그 장의 단계를 모두 펼친다 */
      qsa('[data-step]', s).forEach(function (el) { el.classList.add('on'); });
      syncButtons();
    }, 90);
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('#overview .thumb, #thumbs .thumb, #dotsRow .dot')) {
      pendingMode = 'all';
      revealActiveSoon();
    }
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Home' || e.key === 'End') {
      pendingMode = 'all';
      revealActiveSoon();
    }
  }, true);

  /* ---------- 2. 스와이프·탭 안전장치 ------------------------------------ */

  function isHScroll(el) {
    var n = el;
    while (n && n.nodeType === 1 && n !== document.documentElement) {
      if (n.scrollWidth > n.clientWidth + 4) {
        var ox = '';
        try { ox = window.getComputedStyle(n).overflowX || ''; } catch (err) {}
        if (ox === 'auto' || ox === 'scroll') return true;
      }
      n = n.parentElement;
    }
    return false;
  }
  function drawing() {
    return !!(window.SlideDraw && window.SlideDraw.isOpen && window.SlideDraw.isOpen());
  }
  function stop(e) {
    e.stopPropagation();
  }

  /* 판서 중에는 터치·클릭으로 장이 넘어가지 않게 (스포트라이트는 그대로 둔다) */
  document.addEventListener('touchstart', function (e) {
    if (drawing() || isHScroll(e.target)) stop(e);
  }, true);
  document.addEventListener('click', function (e) {
    if (!drawing()) return;
    var t = e.target;
    if (t && t.closest && t.closest('.stage')) { stop(e); e.preventDefault(); }
  }, true);

  /* ---------- 3. 우측 상단 HTML 다운로드 --------------------------------- */

  function toast(msg) {
    var el = document.getElementById('svlDlToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'svlDlToast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  function fileName() {
    var b = document.body;
    var f = b && b.getAttribute('data-file');
    if (f) return f;
    var p = location.pathname.split('/').pop();
    if (/\.html?$/i.test(p)) return p;
    return 'lesson_slides.html';
  }

  function strip(doc) {
    /* PIN 게이트 · 교사용 편집 모듈은 내려받은 파일에서 뺀다 */
    qsa('script', doc).forEach(function (s) {
      var t = s.textContent || '';
      if (s.hasAttribute('data-gate') ||
          t.indexOf('svl_work_unlocked') >= 0 ||
          t.indexOf('svl-lessons-editor') >= 0) {
        if (s.parentNode) s.parentNode.removeChild(s);
      }
    });
    qsa('[data-se-ui], style[data-se-style], .se-note', doc).forEach(function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    doc.classList.remove('se-editing', 'se-move');
    if (!doc.getAttribute('class')) doc.removeAttribute('class');
  }

  function inlineModules(doc) {
    var jobs = [];
    qsa('script[src]', doc).forEach(function (s) {
      var src = s.getAttribute('src') || '';
      if (!/(^|\/)(slide_draw|slide_enhance)\.js(\?|$)/.test(src)) return;
      jobs.push(fetch(src, { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('http ' + r.status);
        return r.text();
      }).then(function (txt) {
        var n = document.createElement('script');
        n.setAttribute('data-inlined', src);
        n.textContent = '\n' + txt.replace(/<\/script/gi, '<\\/script') + '\n';
        if (s.parentNode) s.parentNode.replaceChild(n, s);
      }).catch(function () { /* 상대경로 그대로 둔다 */ }));
    });
    return Promise.all(jobs);
  }

  function buildCopy() {
    var doc = document.documentElement.cloneNode(true);
    strip(doc);

    /* 장 상태 초기화 — 특히 [data-step]은 '모두 보이게' 두고, 모듈이 있으면 다시 단계로 나눈다 */
    qsa('.slide', doc).forEach(function (s, i) {
      s.classList.remove('before');
      if (i === 0) s.classList.add('active'); else s.classList.remove('active');
      if (i === 0) s.removeAttribute('aria-hidden'); else s.setAttribute('aria-hidden', 'true');
      qsa('[data-step]', s).forEach(function (el) { el.classList.add('on'); });
    });
    qsa('.modal', doc).forEach(function (m) { m.classList.remove('open'); });
    var th = doc.querySelector('#thumbs'); if (th) th.innerHTML = '';
    var dr = doc.querySelector('#dotsRow'); if (dr) dr.innerHTML = '';
    var toastEl = doc.querySelector('#toast'); if (toastEl) toastEl.classList.remove('show');

    /* 지금 화면에 적어 둔 학생 답은 그대로 담는다 */
    qsa('input.fill', doc).forEach(function (el, i) {
      var live = qsa('input.fill')[i];
      if (live) el.setAttribute('value', live.value);
    });
    qsa('textarea.write', doc).forEach(function (el, i) {
      var live = qsa('textarea.write')[i];
      if (live) el.textContent = live.value;
    });

    return doc;
  }

  function save(doc) {
    var html = '<!DOCTYPE html>\n' + doc.outerHTML;
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName();
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  function download() {
    var doc;
    try { doc = buildCopy(); } catch (e) { toast('다운로드 준비 중 문제가 생겼어요'); return; }
    return inlineModules(doc).then(function () {
      save(doc);
      toast('HTML 파일을 내려받았어요');
      var m = document.getElementById('dlModal');
      if (m) m.classList.remove('open');
    });
  }

  function injectButton() {
    var ctls = document.querySelector('.topbar .ctls');
    if (!ctls || ctls.querySelector('#btnDownload')) return;
    var b = document.createElement('button');
    b.className = 'iconbtn';
    b.id = 'btnDownload';
    b.type = 'button';
    b.setAttribute('aria-label', 'HTML 다운로드');
    b.title = 'HTML 다운로드';
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v10"/>' +
      '<path d="m7.6 10.2 4.4 4.4 4.4-4.4"/><path d="M5 18.6h14"/></svg>';
    var full = ctls.querySelector('#btnFull');
    ctls.insertBefore(b, full || null);
    b.addEventListener('click', function () { b.blur(); download(); });
  }

  /* 기존 6개 덱의 '수업 파일 받기' 모달 버튼도 새 다운로드로 처리 */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-download]')) {
      e.preventDefault();
      stop(e);
      download();
    }
  }, true);

  function css() {
    if (document.getElementById('svlEnhanceStyle')) return;
    var st = document.createElement('style');
    st.id = 'svlEnhanceStyle';
    st.textContent =
      '[data-step]:not(.on){pointer-events:none}' +
      'html.se-editing [data-step]{pointer-events:auto!important}' +
      '#btnDownload svg{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '#svlDlToast{position:fixed;left:50%;top:14px;transform:translate(-50%,-12px);z-index:2147483000;' +
      'padding:9px 16px;border-radius:999px;background:rgba(15,23,42,.88);color:#fff;font-size:14px;' +
      'line-height:1;opacity:0;pointer-events:none;transition:opacity .2s ease,transform .25s ease;' +
      'font-family:inherit}' +
      '#svlDlToast.show{opacity:1;transform:translate(-50%,0)}' +
      '@media (prefers-reduced-motion:reduce){[data-step]{opacity:1!important;transform:none!important}}';
    document.head.appendChild(st);
  }

  function boot() {
    css();
    injectButton();
    watchStage();
  }

  window.SVLSteps = {
    version: VERSION,
    enter: enter,
    next: next,
    prev: prev,
    backward: backward,
    showAll: showAll,
    current: function () { return state ? state.slide : null; },
    groups: function () { return state ? state.groups : []; },
    sync: syncNav
  };
  window.SVLEnhance = {
    version: VERSION,
    download: download,
    buildCopy: buildCopy
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
