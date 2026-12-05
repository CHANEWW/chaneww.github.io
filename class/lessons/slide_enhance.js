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
     4) 📄 빈칸 학습지 (2026-12-05 추가) — 상단 바 `학습지` 버튼. 지금 덱의 모든 장에서
        학습목표·핵심 개념·강조 키워드·확인 문제를 뽑아 A4 저잉크 학습지를 만들고,
        `정답 채우기` 토글과 `인쇄 / PDF 저장`(@media print)을 제공합니다.
     5) 👩‍🏫 교사용 발문 메모 (2026-12-05 추가) — `T` 키 또는 `교사용` 버튼. 학생 화면에는
        평소 보이지 않고, 교사만 우측 패널(모바일은 하단 시트)에서 장마다 적어 둔
        발문·예상답변·오개념·팁(`data-teacher-note`)을 보고, 자기 메모를 localStorage에 남깁니다.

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

  var VERSION = '1.1.0';
  if (window.SVLSteps && window.SVLSteps.version === VERSION) return;

  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var pendingMode = 'fresh';       /* 'fresh' = 앞으로 진입 · 'all' = 이전/직접 이동 */
  var state = null;                /* { slide, groups:[{els, imm, on}] } */

  function qsa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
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
    /* PIN 게이트 · 교사용 편집 모듈은 내려받은 파일에서 뺀다.
       (이미 인라인된 우리 모듈은 data-inlined 표시로 그대로 둔다) */
    var GATE_SIG = 'svl_work_' + 'unlocked';
    qsa('script', doc).forEach(function (s) {
      if (s.hasAttribute('data-inlined')) return;
      var t = s.textContent || '';
      var src = s.getAttribute('src') || '';
      if (s.hasAttribute('data-gate') ||
          /(^|\/)slide_editor\.js(\?|$)/.test(src) ||
          t.indexOf(GATE_SIG) >= 0) {
        if (s.parentNode) s.parentNode.removeChild(s);
      }
    });
    qsa('[data-se-ui], style[data-se-style], .se-note', doc).forEach(function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    /* 학습지·교사용 UI는 내려받은 파일에서 지우고, 열리면 모듈이 다시 만든다 */
    qsa('#svlxWs, #svlxTp, #svlEnhanceStyle, .svlx-btn, #btnDownload, #svlDlToast', doc).forEach(function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    var dbody = doc.querySelector('body');
    if (dbody) dbody.classList.remove('svlx-ws-open', 'svlx-tp-open');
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

  /* ---------- 4. 빈칸 학습지 ------------------------------------------------ */

  var wsOpen = false, wsAnswers = false;

  /* 학습지에서 빼는 부분 — 정답·해설·조작 화면·머리글 장식 */
  var WS_SKIP = '.qres,.answer,.opts,.labwrap,.labhead,.labhint,.cover-hint,.cover-art,' +
    '.cover-copy,.modal,.toast,#svlxWs,#svlxTp,.sd-dock,.sd-canvas,.thumb,.navbtn,' +
    '.svlx-btn,.svlx-ws,.svlx-tp,.qsub,.sr-only,.eyebrow,.section-tags,.section-kicker,.qslide .small';

  var WS_LINE = 'h1,h2,h3,li,figcaption,p,.rchip,.formula';
  var WS_EMPH = 'b,strong,em,.hl';

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }
  function tidy(s) { return String(s).replace(/\s+/g, ' ').trim(); }

  function deckTitle() {
    var n = document.querySelector('.topbar .brand .name');
    var t = n ? tidy(n.textContent) : '';
    if (!t) t = (document.title || '').split('·')[0];
    return tidy(t) || '수업 슬라이드';
  }
  function deckEyebrow() {
    var n = document.querySelector('.topbar .brand .tag');
    var g = n ? tidy(n.textContent) : '';
    var m = g.match(/^중\s*(\d)$/);
    if (m) return '중학교 ' + m[1] + '학년 과학 · 학습지';
    return (g ? g + ' · ' : '') + '학습지';
  }

  /* 강조 표시를 ____ 빈칸으로 바꾼다(정답은 data-ans에 보관). */
  function blankify(clone) {
    qsa(WS_EMPH, clone).forEach(function (el) {
      var p = el.parentElement, nested = false;
      while (p && p !== clone) {
        if (p.matches && p.matches(WS_EMPH)) { nested = true; break; }
        p = p.parentElement;
      }
      if (nested) return;
      var ans = tidy(el.textContent);
      if (!ans || ans.length > 34) return;
      var tail = '';
      if (/[:：]$/.test(ans)) { ans = ans.replace(/[:：]$/, ''); tail = ':'; }
      var sp = document.createElement('span');
      sp.className = 'ws-blank';
      sp.setAttribute('data-ans', ans);
      sp.textContent = '____';
      if (el.parentNode) {
        el.parentNode.replaceChild(sp, el);
        if (tail) sp.parentNode.insertBefore(document.createTextNode(tail), sp.nextSibling);
      }
    });
  }

  /* 허용한 글자만 남겨 HTML을 만든다(그림·버튼·아이콘 제외). */
  function serialize(node) {
    var out = '';
    Array.prototype.forEach.call(node.childNodes, function (n) {
      if (n.nodeType === 3) { out += esc(n.nodeValue); return; }
      if (n.nodeType !== 1) return;
      var tag = n.tagName;
      if (tag === 'BR') { out += ' '; return; }
      if (tag === 'SVG' || tag === 'IMG' || tag === 'BUTTON' || tag === 'KBD' ||
          tag === 'SCRIPT' || tag === 'STYLE' || tag === 'INPUT' || tag === 'TEXTAREA' ||
          tag === 'IFRAME' || tag === 'CANVAS') return;
      if (n.classList && n.classList.contains('ws-blank')) {
        out += '<span class="ws-blank" data-ans="' + escAttr(n.getAttribute('data-ans') || '') + '">____</span>';
        return;
      }
      out += serialize(n);
    });
    return out;
  }

  function hasLineAncestor(el, slide) {
    var p = el.parentElement;
    while (p && p !== slide) {
      if (p.matches && p.matches(WS_LINE)) return true;
      p = p.parentElement;
    }
    return false;
  }

  function slideLines(slide) {
    var out = [];
    qsa(WS_LINE, slide).forEach(function (el) {
      if (el.classList.contains('qtext') || el.classList.contains('qsub')) return;
      if (el.closest(WS_SKIP)) return;
      if (hasLineAncestor(el, slide)) return;
      if (el.classList.contains('formula')) {
        var fx = el.querySelector('.fx'), eq = el.querySelector('.eqs');
        var num = el.querySelector('.num'), den = el.querySelector('.den');
        if (fx && num && den) {
          out.push({ cls: 'ws-formula', html: '<b>' + esc(tidy(fx.textContent)) + '</b> ' +
            esc(tidy(eq ? eq.textContent : '=')) + ' <b>' + esc(tidy(num.textContent)) + '</b> / <b>' +
            esc(tidy(den.textContent)) + '</b>' });
          return;
        }
      }
      var clone = el.cloneNode(true);
      blankify(clone);
      var html = tidy(serialize(clone));
      if (html.replace(/<[^>]+>/g, '').replace(/[\s_]/g, '').length < 2) return;
      var cls = 'ws-li';
      if (/^H[123]$/.test(el.tagName)) cls = 'ws-h3';
      else if (el.tagName === 'FIGCAPTION') cls = 'ws-cap';
      else if (el.classList.contains('rchip')) cls = 'ws-chip';
      var pre = '';
      if (el.tagName === 'P' && el.closest('.sumrow')) pre = '<b>핵심 한 줄</b> ';
      out.push({ cls: cls, html: pre + html });
    });
    return out;
  }

  function quizBlock(card) {
    var q = card.querySelector('.qtext');
    if (!q) return '';
    var opts = qsa('.opt .otxt', card).map(function (o, i) {
      return '<li><span class="ws-circle">' + (i + 1) + '</span><span>' + esc(tidy(o.textContent)) + '</span></li>';
    }).join('');
    return '<div class="ws-q"><p class="ws-qt"><b>확인 문제.</b> ' + esc(tidy(q.textContent)) + '</p>' +
      (opts ? '<ul class="ws-opts">' + opts + '</ul>' : '') + '</div>';
  }

  function buildWorksheet() {
    var slides = slideList();
    var out = [];
    out.push('<div class="ws-head">' +
      '<p class="ws-eyebrow">' + esc(deckEyebrow()) + '</p>' +
      '<h1 class="ws-title">' + esc(deckTitle()) + ' — 학습지</h1>' +
      '<div class="ws-idline"><span>학년 <i></i></span><span>반 <i></i></span>' +
      '<span>번호 <i></i></span><span>이름 <i class="ws-name"></i></span></div>' +
      '</div>');

    slides.forEach(function (slide, i) {
      if (slide.classList.contains('cover') || slide.classList.contains('section')) return;
      if (slide.getAttribute('data-worksheet') === 'off') return;
      var lines = slideLines(slide);
      var card = slide.querySelector('.quizcard');
      var quiz = card ? quizBlock(card) : '';
      if (!lines.length && !quiz) return;

      var h = '<section class="ws-sec">' +
        '<h2 class="ws-h"><span class="ws-n">' + pad2(i + 1) + '</span>' +
        esc(tidy(slide.getAttribute('data-title') || '')) + '</h2>';
      var sub = tidy(slide.getAttribute('data-sub') || '');
      if (sub) h += '<p class="ws-sub">' + esc(sub) + '</p>';
      if (lines.length) {
        h += '<ul class="ws-list">' + lines.map(function (l) {
          return '<li class="' + l.cls + '">' + l.html + '</li>';
        }).join('') + '</ul>';
      }
      if (quiz) h += quiz;
      if (!quiz && lines.length < 4) h += '<div class="ws-write"><i></i><i></i></div>';
      h += '</section>';
      out.push(h);
    });

    out.push('<p class="ws-foot">' + esc(deckTitle()) + ' · 빈칸과 확인 문제를 스스로 채워 보세요.</p>');
    return out.join('');
  }

  function wsBox() { return document.getElementById('svlxWs'); }

  function ensureWorksheet() {
    if (wsBox()) return wsBox();
    var box = document.createElement('div');
    box.id = 'svlxWs';
    box.className = 'svlx-ws';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '빈칸 학습지');
    box.innerHTML =
      '<div class="svlx-ws-bar">' +
      '<span class="svlx-ws-name">📄 빈칸 학습지</span>' +
      '<span class="svlx-ws-tip">정답을 채운 채 인쇄하면 답안지가 돼요</span>' +
      '<span class="svlx-ws-sp"></span>' +
      '<button type="button" class="svlx-ws-btn" id="svlxWsAns" aria-pressed="false">정답 채우기</button>' +
      '<button type="button" class="svlx-ws-btn primary" id="svlxWsPrint">🖨️ 인쇄 / PDF 저장</button>' +
      '<button type="button" class="svlx-ws-x" id="svlxWsClose" aria-label="닫기">✕</button>' +
      '</div>' +
      '<div class="svlx-ws-scroll"><div class="ws-sheet" id="svlxWsSheet"></div></div>';
    document.body.appendChild(box);
    box.querySelector('#svlxWsClose').addEventListener('click', function () { closeWorksheet(); });
    box.querySelector('#svlxWsPrint').addEventListener('click', function () { window.print(); });
    box.querySelector('#svlxWsAns').addEventListener('click', function () { setAnswers(!wsAnswers); });
    box.addEventListener('click', function (e) { if (e.target === box) closeWorksheet(); });
    return box;
  }

  function setAnswers(on) {
    wsAnswers = !!on;
    var box = wsBox();
    if (!box) return;
    qsa('.ws-blank', box).forEach(function (b) {
      b.textContent = wsAnswers ? (b.getAttribute('data-ans') || '____') : '____';
      b.classList.toggle('filled', wsAnswers);
    });
    var btn = box.querySelector('#svlxWsAns');
    if (btn) {
      btn.setAttribute('aria-pressed', wsAnswers ? 'true' : 'false');
      btn.textContent = wsAnswers ? '빈칸으로 되돌리기' : '정답 채우기';
    }
  }

  function openWorksheet() {
    var box = ensureWorksheet();
    box.querySelector('#svlxWsSheet').innerHTML = buildWorksheet();
    setAnswers(false);
    box.classList.add('open');
    document.body.classList.add('svlx-ws-open');
    wsOpen = true;
    var c = box.querySelector('#svlxWsClose');
    if (c) c.focus();
  }

  function closeWorksheet() {
    var box = wsBox();
    wsOpen = false;
    if (box) box.classList.remove('open');
    document.body.classList.remove('svlx-ws-open');
  }

  /* ---------- 5. 교사용 발문·예상답변 메모 --------------------------------- */

  var tpOpen = false, tpSlide = null, tpSaveTimer = null;

  var TP_KIND = {
    '발문': 'ask', '예상': 'ans', '예상답변': 'ans', '오개념': 'mis',
    '주의': 'warn', '팁': 'tip', '시간': 'time', '메모': 'memo'
  };

  function renderNote(raw) {
    var groups = [], cur = null;
    String(raw).split(/\n+/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var m = line.match(/^(발문|예상\s*답변|예상답변|예상|오개념|주의|팁|시간|메모)\s*[:：]\s*(.+)$/);
      if (m) {
        cur = { label: m[1].replace(/\s+/g, ''), items: [m[2].trim()] };
        groups.push(cur);
        return;
      }
      var bullet = line.replace(/^[-·•*]\s*/, '');
      if (!cur) { cur = { label: '메모', items: [] }; groups.push(cur); }
      cur.items.push(bullet);
    });
    return groups.map(function (g) {
      var k = TP_KIND[g.label] || 'memo';
      return '<section class="tp-sec" data-k="' + k + '">' +
        '<span class="tp-lb">' + esc(g.label) + '</span>' +
        '<ul>' + g.items.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' +
        '</section>';
    }).join('');
  }

  function deckKey() {
    var f = document.body.getAttribute('data-file') || '';
    if (!f) f = location.pathname.split('/').pop() || '';
    return (f.replace(/\.html?$/i, '') || 'deck').replace(/[^\w.-]+/g, '_');
  }
  function memoKey(slide) {
    var list = slideList();
    var i = list.indexOf(slide);
    var id = slide.getAttribute('data-se-id') || ('i' + i);
    return 'svlx_tnote:' + deckKey() + ':' + id;
  }
  function readStore(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function writeStore(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  function tpBox() { return document.getElementById('svlxTp'); }

  function ensureTeacher() {
    if (tpBox()) return tpBox();
    var p = document.createElement('aside');
    p.id = 'svlxTp';
    p.className = 'svlx-tp';
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-label', '교사용 발문 메모');
    p.setAttribute('aria-hidden', 'true');
    p.innerHTML =
      '<header class="svlx-tp-head">' +
      '<div class="svlx-tp-ttl"><span class="svlx-tp-badge">👩‍🏫 교사용</span>' +
      '<span class="svlx-tp-idx" id="svlxTpIdx"></span></div>' +
      '<button type="button" class="svlx-tp-x" id="svlxTpClose" aria-label="교사용 메모 닫기">✕</button>' +
      '</header>' +
      '<div class="svlx-tp-body">' +
      '<div class="svlx-tp-note" id="svlxTpNote"></div>' +
      '<div class="svlx-tp-mine"><label for="svlxTpMemo">내 메모 <span id="svlxTpSaved">자동 저장</span></label>' +
      '<textarea id="svlxTpMemo" rows="4" placeholder="이 장에서 쓸 발문, 시간 배분, 우리 반 상황을 적어 두세요."></textarea>' +
      '</div></div>' +
      '<footer class="svlx-tp-foot">T 키로 여닫기 · 학생 화면에는 보이지 않아요</footer>';
    document.body.appendChild(p);
    p.querySelector('#svlxTpClose').addEventListener('click', function () { toggleTeacher(false); });
    var memo = p.querySelector('#svlxTpMemo');
    memo.addEventListener('input', function () {
      var saved = p.querySelector('#svlxTpSaved');
      if (saved) saved.textContent = '저장 중…';
      clearTimeout(tpSaveTimer);
      tpSaveTimer = setTimeout(saveMemo, 350);
    });
    memo.addEventListener('blur', saveMemo);
    return p;
  }

  function saveMemo() {
    if (!tpSlide) return;
    var p = tpBox();
    if (!p) return;
    var memo = p.querySelector('#svlxTpMemo');
    var saved = p.querySelector('#svlxTpSaved');
    if (!memo) return;
    var ok = writeStore(memoKey(tpSlide), memo.value);
    if (saved) saved.textContent = ok ? (memo.value.trim() ? '저장됨' : '자동 저장') : '저장할 수 없어요';
  }

  function updateTeacher(force) {
    var slide = activeSlide();
    if (!slide) return;
    var p = tpBox();
    if (!p) return;
    if (!force && slide === tpSlide) return;
    saveMemo();
    tpSlide = slide;
    var i = slideList().indexOf(slide);
    var idxEl = p.querySelector('#svlxTpIdx');
    if (idxEl) idxEl.textContent = pad2(i + 1) + ' · ' + tidy(slide.getAttribute('data-title') || '');
    var noteEl = p.querySelector('#svlxTpNote');
    if (noteEl) {
      var raw = slide.getAttribute('data-teacher-note') || '';
      noteEl.innerHTML = raw
        ? renderNote(raw)
        : '<p class="tp-empty">이 장에는 미리 적어 둔 발문 메모가 없어요. 아래 내 메모에 바로 적으면 이 장에만 저장돼요.</p>';
      noteEl.scrollTop = 0;
    }
    var memo = p.querySelector('#svlxTpMemo');
    var saved = p.querySelector('#svlxTpSaved');
    var v = readStore(memoKey(slide));
    if (memo) { memo.value = v; }
    if (saved) saved.textContent = v ? '저장됨' : '자동 저장';
    var body = p.querySelector('.svlx-tp-body');
    if (body) body.scrollTop = 0;
  }

  function toggleTeacher(on) {
    var p = ensureTeacher();
    tpOpen = (typeof on === 'boolean') ? on : !tpOpen;
    p.classList.toggle('open', tpOpen);
    p.setAttribute('aria-hidden', tpOpen ? 'false' : 'true');
    document.body.classList.toggle('svlx-tp-open', tpOpen);
    var btn = document.getElementById('svlxTpBtn');
    if (btn) btn.setAttribute('aria-pressed', tpOpen ? 'true' : 'false');
    if (tpOpen) { updateTeacher(true); }
    else {
      saveMemo();
      var a = document.activeElement;
      if (a && p.contains(a) && a.blur) a.blur();
    }
  }

  function watchSlides() {
    var stage = document.getElementById('stage');
    if (!stage || !window.MutationObserver) return;
    var last = activeSlide();
    new MutationObserver(function () {
      var s = activeSlide();
      if (s === last) return;
      last = s;
      if (tpOpen) updateTeacher();
    }).observe(stage, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  function toolsHost() {
    return document.querySelector('.topbar .ctls') ||
      document.querySelector('.topbar .controls:last-of-type') ||
      document.querySelector('.topbar');
  }

  function injectTools() {
    var ctls = toolsHost();
    if (!ctls) return;
    var before = ctls.querySelector('#btnDownload') || ctls.querySelector('#btnFull');
    if (!document.getElementById('svlxWsBtn')) {
      var b1 = document.createElement('button');
      b1.type = 'button';
      b1.className = 'svlx-btn';
      b1.id = 'svlxWsBtn';
      b1.setAttribute('aria-label', '빈칸 학습지 만들기');
      b1.title = '빈칸 학습지 (인쇄·PDF 저장)';
      b1.innerHTML = '<em aria-hidden="true">📄</em><span class="lb">학습지</span>';
      b1.addEventListener('click', function () { b1.blur(); openWorksheet(); });
      ctls.insertBefore(b1, before || null);
    }
    if (!document.getElementById('svlxTpBtn')) {
      var b2 = document.createElement('button');
      b2.type = 'button';
      b2.className = 'svlx-btn';
      b2.id = 'svlxTpBtn';
      b2.setAttribute('aria-pressed', 'false');
      b2.setAttribute('aria-label', '교사용 발문 메모');
      b2.title = '교사용 발문·예상답변 (T) — 학생 화면에는 보이지 않아요';
      b2.innerHTML = '<em aria-hidden="true">👩‍🏫</em><span class="lb">교사용</span>';
      b2.addEventListener('click', function () { b2.blur(); toggleTeacher(); });
      ctls.insertBefore(b2, before || null);
    }
    placeTools();
  }

  /* 폰(≤560px)에서는 두 버튼을 하단 바(이전·다음 옆)로 옮겨 엄지로 누르기 쉽게 한다. */
  var smallMQ = window.matchMedia ? window.matchMedia('(max-width:560px)') : null;

  function placeTools() {
    var ws = document.getElementById('svlxWsBtn');
    var tp = document.getElementById('svlxTpBtn');
    if (!ws || !tp) return;
    var top = toolsHost();
    var nav = document.querySelector('.bottombar .nav') || document.querySelector('.bottombar .navbtns');
    var small = smallMQ ? smallMQ.matches : window.innerWidth <= 560;
    if (small && nav) {
      nav.appendChild(ws);
      nav.appendChild(tp);
      return;
    }
    if (!top) return;
    var before = top.querySelector('#btnDownload') || top.querySelector('#btnFull');
    top.insertBefore(ws, before || null);
    top.insertBefore(tp, before || null);
  }
  if (smallMQ) {
    if (smallMQ.addEventListener) smallMQ.addEventListener('change', placeTools);
    else if (smallMQ.addListener) smallMQ.addListener(placeTools);
  }
  window.addEventListener('resize', function () { setTimeout(placeTools, 120); });

  function isTyping(t) {
    if (!t || !t.tagName) return false;
    var n = t.tagName.toLowerCase();
    return n === 'input' || n === 'textarea' || n === 'select' || t.isContentEditable === true;
  }

  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var k = e.key;
    if (k === 'Escape') {
      if (wsOpen) { e.preventDefault(); e.stopPropagation(); closeWorksheet(); return; }
      if (tpOpen) { e.preventDefault(); e.stopPropagation(); toggleTeacher(false); return; }
      return;
    }
    if (isTyping(e.target)) return;
    if (k === 't' || k === 'T') {
      if (wsOpen) return;
      e.preventDefault();
      toggleTeacher();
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

      /* ---- 학습지·교사용 버튼 ---- */
      '.svlx-btn{height:44px;padding:0 13px 0 11px;border-radius:999px;border:1px solid var(--line,#D8EAF7);' +
      'background:rgba(255,255,255,.92);color:var(--sky-700,#0369A1);display:inline-flex;align-items:center;gap:6px;' +
      'font:inherit;font-size:15px;line-height:1;cursor:pointer;flex:none;box-shadow:var(--shadow-sm,0 2px 6px rgba(0,0,0,.06));' +
      'transition:transform .18s,border-color .18s,background .18s,color .18s}' +
      '.svlx-btn em{font-style:normal;font-size:17px;line-height:1}' +
      '.svlx-btn:hover{transform:translateY(-1px);background:#fff;border-color:#BFDFF4}' +
      '.svlx-btn:active{transform:scale(.96)}' +
      '.svlx-btn[aria-pressed="true"]{background:linear-gradient(135deg,#0EA5E9,#0277B8);border-color:#0284C7;color:#fff}' +
      '@media (max-width:640px){.svlx-btn{padding:0;width:44px;justify-content:center}.svlx-btn .lb{display:none}}' +
      '@media (max-width:560px){.svlx-btn{width:38px;height:38px}.svlx-btn em{font-size:16px}}' +
      '@media (max-width:560px){.bottombar .svlx-btn{width:40px;height:40px;margin-left:2px}}' +

      /* ---- 빈칸 학습지 ---- */
      '.svlx-ws{position:fixed;inset:0;z-index:2147482700;display:none;flex-direction:column;background:#E7EEF4;font-family:inherit}' +
      '.svlx-ws.open{display:flex}' +
      '.svlx-ws-bar{flex:none;display:flex;align-items:center;gap:8px;padding:10px clamp(12px,3vw,28px);background:#fff;' +
      'border-bottom:1px solid #DCE7F0;box-shadow:0 6px 18px -14px rgba(3,60,100,.5);position:relative;z-index:2;flex-wrap:wrap}' +
      '.svlx-ws-name{font-size:16px;color:#0F172A;font-weight:700;white-space:nowrap}' +
      '.svlx-ws-tip{font-size:12.5px;color:#64748B;white-space:nowrap}' +
      '@media (max-width:640px){.svlx-ws-tip{display:none}}' +
      '.svlx-ws-sp{flex:1}' +
      '.svlx-ws-btn{height:40px;padding:0 14px;border-radius:999px;border:1px solid #D8EAF7;background:#fff;color:#0369A1;' +
      'font:inherit;font-size:14.5px;cursor:pointer;white-space:nowrap}' +
      '.svlx-ws-btn[aria-pressed="true"]{background:#0EA5E9;border-color:#0284C7;color:#fff}' +
      '.svlx-ws-btn.primary{background:linear-gradient(135deg,#0EA5E9,#0277B8);border-color:#0284C7;color:#fff;font-weight:700}' +
      '.svlx-ws-x{width:40px;height:40px;border-radius:50%;border:1px solid #D8EAF7;background:#fff;font:inherit;font-size:16px;cursor:pointer;color:#334155}' +
      '.svlx-ws-scroll{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:clamp(10px,3vw,28px) 0 40px}' +
      '.ws-sheet{width:min(820px,94vw);margin:0 auto;background:#fff;color:#111;' +
      'padding:clamp(20px,4.2vw,46px) clamp(18px,4.2vw,52px) 34px;border-radius:6px;' +
      'box-shadow:0 18px 50px -30px rgba(3,40,70,.6);font-family:inherit;line-height:1.62}' +
      '.ws-head{border-bottom:2px solid #111;padding-bottom:12px;margin-bottom:18px}' +
      '.ws-eyebrow{margin:0 0 4px;font-size:13px;letter-spacing:.06em;color:#555}' +
      '.ws-title{margin:0 0 14px;font-size:clamp(20px,2.4vw,27px);line-height:1.25;color:#111}' +
      '.ws-idline{display:flex;flex-wrap:wrap;gap:10px 22px;font-size:14px;color:#222}' +
      '.ws-idline i{display:inline-block;min-width:64px;border-bottom:1px solid #777;height:15px;vertical-align:-2px}' +
      '.ws-idline i.ws-name{min-width:130px}' +
      '.ws-sec{margin:0 0 20px;padding-top:4px;break-inside:avoid;page-break-inside:avoid}' +
      '.ws-h{margin:0 0 2px;font-size:clamp(16px,1.7vw,19px);color:#111;display:flex;align-items:baseline;gap:8px;line-height:1.35}' +
      '.ws-n{flex:none;display:inline-block;min-width:26px;padding:0 5px;border-radius:5px;background:#111;color:#fff;' +
      'font-size:12.5px;line-height:22px;text-align:center}' +
      '.ws-sub{margin:0 0 8px;font-size:13px;color:#666}' +
      '.ws-list{list-style:none;margin:6px 0 0;padding:0}' +
      '.ws-list li{position:relative;margin:0 0 7px;padding-left:13px;font-size:14.5px;color:#1a1a1a}' +
      '.ws-list li::before{content:"";position:absolute;left:0;top:.72em;width:5px;height:5px;border-radius:50%;background:#9AA8B4}' +
      '.ws-list li.ws-h3{font-weight:700;font-size:15px;margin-top:10px;padding-left:0}' +
      '.ws-list li.ws-h3::before{display:none}' +
      '.ws-list li.ws-cap{font-size:12.5px;color:#555}' +
      '.ws-list li.ws-chip{font-weight:700;margin-top:8px;margin-bottom:2px}' +
      '.ws-list li.ws-formula{font-size:17px;margin:10px 0;padding-left:0;text-align:center;letter-spacing:.03em}' +
      '.ws-list li.ws-formula::before{display:none}' +
      '.ws-blank{display:inline-block;min-width:3.4em;border-bottom:1px solid #444;text-align:center;color:#0F172A;' +
      'font-weight:700;line-height:1.25;padding:0 .18em;letter-spacing:.02em}' +
      '.ws-blank.filled{color:#0B63A8;border-bottom-style:dotted}' +
      '.ws-q{margin:10px 0 0;padding:10px 12px;border:1px solid #C4CFD8;border-radius:8px}' +
      '.ws-qt{margin:0 0 7px;font-size:14.5px;font-weight:700;color:#111}' +
      '.ws-opts{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:5px 14px}' +
      '.ws-opts li{font-size:13.8px;color:#222;display:flex;gap:7px;align-items:flex-start}' +
      '.ws-circle{flex:none;width:19px;height:19px;border:1px solid #666;border-radius:50%;font-size:11.5px;line-height:17px;text-align:center;margin-top:1px}' +
      '.ws-write{margin-top:12px}' +
      '.ws-write i{display:block;height:22px;border-bottom:1px dashed #AEBAC5}' +
      '.ws-foot{margin:26px 0 0;text-align:center;font-size:12px;color:#666}' +

      /* ---- 교사용 메모 패널 ---- */
      '.svlx-tp{position:fixed;top:var(--top,0);bottom:var(--bottom,0);right:0;width:min(430px,100%);z-index:2147482800;' +
      'display:flex;flex-direction:column;background:rgba(255,255,255,.985);border-left:1px solid #D8EAF7;' +
      'box-shadow:-18px 0 50px -30px rgba(3,60,100,.65);transform:translateX(102%);' +
      'transition:transform .32s cubic-bezier(.22,.7,.2,1),visibility .32s;visibility:hidden;font-family:inherit}' +
      '.svlx-tp.open{transform:none;visibility:visible}' +
      '.svlx-tp-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;' +
      'border-bottom:1px solid #E6F0F8;background:linear-gradient(135deg,#F0F9FF,#E0F2FE)}' +
      '.svlx-tp-ttl{display:flex;flex-direction:column;gap:3px;min-width:0}' +
      '.svlx-tp-badge{font-size:13px;font-weight:700;color:#0369A1;letter-spacing:.02em}' +
      '.svlx-tp-idx{font-size:15px;font-weight:700;color:#0F172A;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.svlx-tp-x{flex:none;width:34px;height:34px;border-radius:50%;border:1px solid #CFE6F6;background:#fff;font:inherit;font-size:15px;cursor:pointer;color:#334155}' +
      '.svlx-tp-body{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:14px 64px 16px 16px}' +
      'body.svlx-ws-open .sd-dock,body.svlx-ws-open .sd-canvas,body.svlx-ws-open .sd-bar,body.svlx-ws-open .sd-spot{display:none!important}' +
      '@media (max-width:820px){.svlx-tp{top:auto;left:0;right:0;bottom:var(--bottom,0);width:auto;max-height:66vh;' +
      'border-left:0;border-top:1px solid #D8EAF7;border-radius:18px 18px 0 0;transform:translateY(104%);' +
      'box-shadow:0 -18px 50px -30px rgba(3,60,100,.65)}' +
      '.svlx-tp.open{transform:none}.svlx-tp-body{padding-right:62px}}' +
      '.svlx-tp-foot{flex:none;padding:8px 14px 10px;border-top:1px solid #EAF3FA;font-size:11.5px;color:#8CA3B4;text-align:center}' +
      '.tp-sec{margin:0 0 12px}' +
      '.tp-lb{display:inline-block;margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.02em;' +
      'padding:2px 8px;border-radius:999px;background:#E0F2FE;color:#0369A1}' +
      '.tp-sec[data-k="ans"] .tp-lb{background:#E9FBF3;color:#0E9F6E}' +
      '.tp-sec[data-k="mis"] .tp-lb{background:#FFF1F4;color:#BE123C}' +
      '.tp-sec[data-k="tip"] .tp-lb{background:#FFF7E6;color:#B45309}' +
      '.tp-sec[data-k="warn"] .tp-lb{background:#FEF2F2;color:#B91C1C}' +
      '.tp-sec[data-k="time"] .tp-lb{background:#F1F5F9;color:#475569}' +
      '.tp-sec ul{margin:0;padding-left:17px}' +
      '.tp-sec li{font-size:15px;line-height:1.62;color:#1F2937;margin:2px 0}' +
      '.tp-empty{margin:0;font-size:14px;color:#64748B;line-height:1.65}' +
      '.svlx-tp-mine{margin-top:14px;padding-top:12px;border-top:1px dashed #D8EAF7}' +
      '.svlx-tp-mine label{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;color:#0369A1;font-weight:700;margin-bottom:6px}' +
      '.svlx-tp-mine label span{font-weight:400;font-size:11.5px;color:#94A3B8}' +
      '.svlx-tp-mine textarea{width:100%;min-height:92px;resize:vertical;border:1px solid #D8EAF7;border-radius:10px;' +
      'padding:9px 11px;font:inherit;font-size:14.5px;line-height:1.55;color:#0F172A;background:#F8FCFF}' +
      '.svlx-tp-mine textarea:focus{outline:2px solid #7DD3FC;outline-offset:1px}' +

      /* ---- 인쇄: 학습지만 A4로 ---- */
      '@media print{' +
      '@page{size:A4;margin:14mm 12mm}' +
      'html,body{background:#fff!important;overflow:visible!important;height:auto!important}' +
      'body.svlx-ws-open>*:not(#svlxWs){display:none!important}' +
      'body.svlx-ws-open>#svlxWs{display:block!important;position:static!important;inset:auto!important;background:#fff!important}' +
      '#svlxWs .svlx-ws-bar{display:none!important}' +
      '#svlxWs .svlx-ws-scroll{display:block!important;overflow:visible!important;height:auto!important;padding:0!important}' +
      '.ws-sheet{width:auto!important;max-width:none!important;margin:0!important;padding:0!important;' +
      'box-shadow:none!important;border-radius:0!important;font-size:10.5pt;line-height:1.55;color:#000!important}' +
      '.ws-title{font-size:15pt;color:#000!important}' +
      '.ws-h{font-size:11.5pt;color:#000!important;break-after:avoid}' +
      '.ws-n{background:#fff!important;color:#000!important;border:1px solid #000;line-height:20px}' +
      '.ws-list li{font-size:10.5pt;color:#000!important;margin-bottom:5px}' +
      '.ws-list li::before{background:#000}' +
      '.ws-blank{color:#000!important;border-bottom:1px solid #000}' +
      '.ws-blank.filled{color:#000!important;border-bottom:1px dotted #000}' +
      '.ws-q{border:1px solid #000;padding:7px 9px}' +
      '.ws-qt{font-size:10.5pt;color:#000!important}' +
      '.ws-opts li{font-size:10pt;color:#000!important}' +
      '.ws-circle{border-color:#000}' +
      '.ws-write i{border-bottom:1px dashed #666}' +
      '.ws-sub,.ws-eyebrow,.ws-foot{color:#333!important}' +
      '.ws-sec{page-break-inside:avoid;break-inside:avoid;margin-bottom:14px}' +
      '}' +

      '@media (prefers-reduced-motion:reduce){[data-step]{opacity:1!important;transform:none!important}}';
    document.head.appendChild(st);
  }

  function boot() {
    css();
    injectTools();
    injectButton();
    watchStage();
    watchSlides();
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
  window.SVLWorksheet = {
    version: VERSION,
    open: openWorksheet,
    close: closeWorksheet,
    build: buildWorksheet,
    answers: setAnswers
  };
  window.SVLTeacher = {
    version: VERSION,
    open: function () { toggleTeacher(true); },
    close: function () { toggleTeacher(false); },
    toggle: function () { toggleTeacher(); },
    refresh: function () { updateTeacher(true); },
    isOpen: function () { return tpOpen; }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
