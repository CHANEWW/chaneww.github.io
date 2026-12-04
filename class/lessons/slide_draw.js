/* ============================================================================
 * slide_draw.js — 전자칠판 · 수업 화면 위 직접 판서 & 스포트라이트 오버레이
 * ----------------------------------------------------------------------------
 * 쓰는 법 : 슬라이드 HTML 의 </head> 앞에 아래 한 줄만 넣으면 끝.
 *             <script src="slide_draw.js" defer></script>
 *
 * 기본 상태 : 꺼져 있음. 투명 캔버스가 pointer-events:none 이라
 *             슬라이드 클릭 넘김 · [data-step] 등장 · iframe 가상실험 조작 ·
 *             스와이프 · 키보드 넘김 어디에도 간섭하지 않습니다.
 *             (캔버스는 무대(.stage) 영역에만 깔려서 위/아래 바 버튼은 판서 중에도 그대로 눌립니다)
 *
 * 켜고 끄기 : 오른쪽 가운데 ✏️판서 / 🔦집중 버튼, 또는 키보드 D / S, 끄기는 Esc
 * 도구      : 펜 · 형광펜(반투명 굵은 선) · 화살표 · 동그라미 · 지우개(획 단위)
 *             ↩ 실행 취소(Ctrl+Z) · 🗑️ 한 번에 지우기 · 색 5종 · 굵기 3단
 * 필기 보관 : 장(slide)마다 따로 보관. 장을 넘기면 새 장은 깨끗하고,
 *             돌아오면 그 장에 쓴 판서가 그대로 다시 보입니다.
 * 필기 좌표 : 장의 내용 좌표로 저장하므로, 장 안을 스크롤해도 판서가 내용을 따라갑니다.
 *
 * 외부 라이브러리 없음. CSS 는 이 파일이 직접 주입합니다.
 * 다른 스크립트에서 쓰고 싶을 때 : window.SlideDraw.open() / .spotlight(true) 등
 * ========================================================================== */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  if (window.SlideDraw || window.__slideDrawReady) return;   /* 두 번 넣어도 한 번만 */
  if (window.top !== window.self) return;                    /* iframe 안에서는 동작하지 않음 */
  window.__slideDrawReady = true;

  /* ---------------------------------------------------------------- 설정값 */
  var COLORS = [
    { v: '#EF4444', n: '빨강' },
    { v: '#FACC15', n: '노랑' },
    { v: '#2563EB', n: '파랑' },
    { v: '#22C55E', n: '초록' },
    { v: '#111827', n: '검정' }
  ];
  var TOOLS = [
    { id: 'pen',    ic: '✏️', lb: '펜' },
    { id: 'marker', ic: '🖍️', lb: '형광펜' },
    { id: 'arrow',  ic: '↗',  lb: '화살표' },
    { id: 'circle', ic: '◯',  lb: '동그라미' },
    { id: 'eraser', ic: '⌫',  lb: '지우개' }
  ];
  /* pen 굵기 / marker 굵기 / 지우개 반지름(px) */
  var SIZES = [
    { id: 's', pen: 3,  mark: 14, er: 14, lb: '가늘게' },
    { id: 'm', pen: 6,  mark: 26, er: 18, lb: '보통' },
    { id: 'l', pen: 11, mark: 42, er: 26, lb: '굵게' }
  ];
  var SPOT = { s: 0.09, m: 0.16, l: 0.26 };   /* 화면 짧은 변 대비 스포트라이트 반지름 */

  /* ---------------------------------------------------------------- 상태 */
  var st = {
    on: false,                 /* 판서 모드 */
    spot: false,               /* 스포트라이트 모드 */
    tool: 'pen',
    color: COLORS[0].v,
    size: SIZES[1],
    spotSize: 'm',
    key: null,                 /* 지금 장의 키 */
    el: null,                  /* 지금 장 엘리먼트 */
    cur: null,                 /* 그리고 있는 획 */
    erasing: false,
    erased: false,
    spotX: 0.5, spotY: 0.45
  };
  var store = Object.create(null);     /* key -> { strokes: [], hist: [] } */

  /* ---------------------------------------------------------------- DOM */
  var root, canvas, ctx, spotEl, dock, bar, hintEl, spotSizes, btnDraw, btnSpot;
  var dpr = 1, W = 0, H = 0;                       /* 화면(뷰포트) 크기 */
  var cx0 = 0, cy0 = 0, cw = 0, ch = 0;            /* 캔버스 위치·크기(무대 영역) */
  var rafId = 0, hintTimer = 0, layoutRaf = 0;

  /* ================================================================ CSS */
  function css() {
    return [
    /* 캔버스 · 스포트라이트 */
    '.sd-canvas{position:fixed;left:0;top:0;z-index:2147482000;pointer-events:none;touch-action:none;display:block;-webkit-user-select:none;user-select:none}',
    '.sd-ready .sd-canvas{pointer-events:auto;cursor:crosshair}',
    '.sd-ready[data-sd-tool="eraser"] .sd-canvas{cursor:cell}',
    '.sd-spot{position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147481000;pointer-events:none;display:none;opacity:0;transition:opacity .18s ease}',
    '.sd-spot.on{display:block;opacity:1}',

    /* 오른쪽 가운데 고정 도크 */
    '.sd-dock{position:fixed;right:10px;top:50%;transform:translateY(-50%);z-index:2147483000;display:flex;flex-direction:column;gap:8px;font-family:inherit}',
    '.sd-btn{width:54px;height:54px;padding:0;border-radius:17px;border:1px solid #D8EAF7;background:rgba(255,255,255,.94);box-shadow:0 10px 24px -16px rgba(3,60,100,.65);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;cursor:pointer;color:#0F172A;font-family:inherit;-webkit-tap-highlight-color:transparent;transition:transform .15s,border-color .15s,background .15s,box-shadow .15s}',
    '.sd-btn .ic{font-size:21px;line-height:1}',
    '.sd-btn em{font-style:normal;font-size:10px;letter-spacing:-.3px;color:#475569;line-height:1}',
    '.sd-btn:hover{transform:translateY(-1px);background:#fff;border-color:#BFE0F6}',
    '.sd-btn:active{transform:scale(.96)}',
    '.sd-btn[aria-pressed="true"]{background:linear-gradient(135deg,#0EA5E9,#0277B8);border-color:#0284C7;box-shadow:0 14px 26px -14px rgba(2,132,199,.9)}',
    '.sd-btn[aria-pressed="true"] em{color:#E0F2FE}',
    '.sd-btn:focus-visible{outline:3px solid #8CCBFA;outline-offset:2px}',

    /* 판서 도구 막대 (하단 바 위) */
    '.sd-bar{position:fixed;left:50%;transform:translateX(-50%);bottom:var(--sd-bottom,14px);width:max-content;max-width:calc(100vw - 16px);z-index:2147483100;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px;padding:6px 7px;border-radius:18px;background:rgba(255,255,255,.97);border:1px solid #D8EAF7;box-shadow:0 20px 44px -26px rgba(3,60,100,.7),0 2px 6px rgba(3,105,161,.05);font-family:inherit;color:#0F172A}',
    '.sd-bar[hidden]{display:none}',
    '.sd-grp{display:flex;align-items:center;gap:3px}',
    '.sd-sep{width:1px;height:26px;background:#E2EEF8;margin:0 3px;flex:none}',
    '.sd-tool{width:44px;height:44px;padding:0;border-radius:12px;border:1px solid transparent;background:transparent;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;cursor:pointer;color:#0F172A;font-family:inherit;-webkit-tap-highlight-color:transparent}',
    '.sd-tool .ic{font-size:18px;line-height:1}',
    '.sd-tool .lb{font-size:10px;line-height:1;color:#475569;letter-spacing:-.3px}',
    '.sd-tool:hover{background:#F0F9FF}',
    '.sd-tool[aria-pressed="true"]{background:#E0F2FE;border-color:#7DD3FC}',
    '.sd-tool[aria-pressed="true"] .lb{color:#0369A1;font-weight:700}',
    '.sd-color{width:28px;height:28px;padding:0;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #CBD5E1;cursor:pointer;flex:none;-webkit-tap-highlight-color:transparent}',
    '.sd-color[aria-pressed="true"]{box-shadow:0 0 0 2px #0EA5E9,0 0 0 4px #BAE6FD;transform:scale(1.06)}',
    '.sd-width{width:32px;height:34px;padding:0;border-radius:10px;border:1px solid transparent;background:transparent;display:grid;place-items:center;cursor:pointer;color:#334155;-webkit-tap-highlight-color:transparent}',
    '.sd-width i{display:block;border-radius:50%;background:currentColor}',
    '.sd-width:hover{background:#F0F9FF}',
    '.sd-width[aria-pressed="true"]{background:#E0F2FE;border-color:#7DD3FC;color:#0369A1}',
    '.sd-act{width:38px;height:38px;padding:0;border-radius:10px;border:1px solid transparent;background:transparent;font-size:17px;line-height:1;cursor:pointer;color:#334155;font-family:inherit;-webkit-tap-highlight-color:transparent}',
    '.sd-act:hover{background:#F0F9FF}',
    '.sd-act.sd-exit{color:#B91C1C}',
    '.sd-act.sd-exit:hover{background:#FEF2F2}',
    '.sd-tool:focus-visible,.sd-act:focus-visible,.sd-color:focus-visible,.sd-width:focus-visible,.sd-spotbtn:focus-visible{outline:3px solid #8CCBFA;outline-offset:1px}',

    /* 스포트라이트 크기 선택 */
    '.sd-spotsizes{position:fixed;right:76px;top:50%;transform:translateY(-50%);z-index:2147483000;display:none;align-items:center;gap:4px;padding:6px 8px;border-radius:999px;background:rgba(255,255,255,.96);border:1px solid #D8EAF7;box-shadow:0 14px 30px -22px rgba(3,60,100,.7);font-family:inherit;white-space:nowrap}',
    '.sd-spotsizes.on{display:flex}',
    '.sd-spotsizes span{font-size:11px;color:#64748B;margin-right:2px}',
    '.sd-spotbtn{height:30px;padding:0 10px;border-radius:999px;border:1px solid transparent;background:transparent;font-size:12px;color:#334155;cursor:pointer;font-family:inherit;-webkit-tap-highlight-color:transparent}',
    '.sd-spotbtn:hover{background:#F0F9FF}',
    '.sd-spotbtn[aria-pressed="true"]{background:#E0F2FE;border-color:#7DD3FC;color:#0369A1;font-weight:700}',

    /* 안내 토스트 */
    '.sd-hint{position:fixed;left:50%;transform:translateX(-50%);top:calc(var(--sd-top,72px) + 12px);z-index:2147483200;max-width:calc(100vw - 24px);padding:8px 15px;border-radius:999px;background:rgba(15,23,42,.88);color:#fff;font-family:inherit;font-size:13.5px;line-height:1.3;letter-spacing:-.2px;text-align:center;pointer-events:none;opacity:0;transition:opacity .2s ease}',
    '.sd-hint.on{opacity:1}',

    /* 좁은 화면 */
    '@media (max-width:640px){',
    '.sd-dock{right:6px;gap:6px}',
    '.sd-btn{width:44px;height:44px;border-radius:13px}',
    '.sd-btn .ic{font-size:18px}',
    '.sd-btn em{display:none}',
    '.sd-bar{gap:2px;padding:5px;border-radius:14px}',
    '.sd-tool{width:38px;height:38px}',
    '.sd-tool .lb{display:none}',
    '.sd-tool .ic{font-size:17px}',
    '.sd-color{width:24px;height:24px;border-width:2px}',
    '.sd-width{width:28px;height:30px}',
    '.sd-act{width:34px;height:34px;font-size:15px}',
    '.sd-sep{height:22px;margin:0 1px}',
    '.sd-spotsizes{right:46px;padding:5px 6px}',
    '.sd-spotbtn{padding:0 8px;font-size:11px}',
    '.sd-hint{font-size:12.5px;padding:7px 12px}',
    '}',
    '@media (prefers-reduced-motion:reduce){.sd-spot,.sd-hint,.sd-btn,.sd-color{transition:none}}'
    ].join('\n');
  }

  /* ================================================================ 준비 */
  function boot() {
    if (document.getElementById('sd-style')) return;

    var style = document.createElement('style');
    style.id = 'sd-style';
    style.textContent = css();
    document.head.appendChild(style);

    root = document.createElement('div');
    root.className = 'sd-root';
    root.setAttribute('data-sd', 'root');
    root.innerHTML =
      '<canvas class="sd-canvas" data-sd="canvas" aria-hidden="true"></canvas>' +
      '<div class="sd-spot" data-sd="spot" aria-hidden="true"></div>' +
      '<div class="sd-dock" role="group" aria-label="판서·스포트라이트">' +
        '<button class="sd-btn" type="button" data-act="draw" aria-pressed="false" aria-label="판서 켜기 (단축키 D)" title="판서 (D)"><span class="ic" aria-hidden="true">✏️</span><em>판서</em></button>' +
        '<button class="sd-btn" type="button" data-act="spot" aria-pressed="false" aria-label="스포트라이트 켜기 (단축키 S)" title="스포트라이트 (S)"><span class="ic" aria-hidden="true">🔦</span><em>집중</em></button>' +
      '</div>' +
      '<div class="sd-spotsizes" data-sd="spotsizes" role="group" aria-label="스포트라이트 크기">' +
        '<span>크기</span>' +
        '<button class="sd-spotbtn" type="button" data-spot-size="s" aria-pressed="false">작게</button>' +
        '<button class="sd-spotbtn" type="button" data-spot-size="m" aria-pressed="true">보통</button>' +
        '<button class="sd-spotbtn" type="button" data-spot-size="l" aria-pressed="false">크게</button>' +
      '</div>' +
      '<div class="sd-bar" data-sd="bar" role="toolbar" aria-label="판서 도구" hidden>' +
        '<div class="sd-grp" data-grp="tools">' +
          TOOLS.map(function (t) {
            return '<button class="sd-tool" type="button" data-tool="' + t.id + '" aria-pressed="' + (t.id === st.tool) + '" aria-label="' + t.lb + '" title="' + t.lb + '">' +
              '<span class="ic" aria-hidden="true">' + t.ic + '</span><span class="lb">' + t.lb + '</span></button>';
          }).join('') +
        '</div>' +
        '<span class="sd-sep" aria-hidden="true"></span>' +
        '<div class="sd-grp" data-grp="colors">' +
          COLORS.map(function (c) {
            return '<button class="sd-color" type="button" data-color="' + c.v + '" aria-pressed="' + (c.v === st.color) + '" aria-label="' + c.n + '" title="' + c.n + '" style="background:' + c.v + '"></button>';
          }).join('') +
        '</div>' +
        '<span class="sd-sep" aria-hidden="true"></span>' +
        '<div class="sd-grp" data-grp="sizes">' +
          SIZES.map(function (s) {
            var d = s.id === 's' ? 4 : (s.id === 'm' ? 8 : 12);
            return '<button class="sd-width" type="button" data-size="' + s.id + '" aria-pressed="' + (s.id === st.size.id) + '" aria-label="굵기 ' + s.lb + '" title="굵기 · ' + s.lb + '"><i style="width:' + d + 'px;height:' + d + 'px"></i></button>';
          }).join('') +
        '</div>' +
        '<span class="sd-sep" aria-hidden="true"></span>' +
        '<div class="sd-grp" data-grp="acts">' +
          '<button class="sd-act" type="button" data-act="undo" aria-label="실행 취소" title="실행 취소 (Ctrl+Z)">↩</button>' +
          '<button class="sd-act" type="button" data-act="clear" aria-label="이 장 판서 모두 지우기" title="이 장 모두 지우기">🗑️</button>' +
          '<button class="sd-act sd-exit" type="button" data-act="exit" aria-label="판서 끝내기" title="판서 끝내기 (Esc)">✕</button>' +
        '</div>' +
      '</div>' +
      '<div class="sd-hint" data-sd="hint" role="status" aria-live="polite"></div>';

    document.body.appendChild(root);

    canvas = root.querySelector('[data-sd="canvas"]');
    ctx = canvas.getContext('2d');
    spotEl = root.querySelector('[data-sd="spot"]');
    dock = root.querySelector('.sd-dock');
    bar = root.querySelector('[data-sd="bar"]');
    hintEl = root.querySelector('[data-sd="hint"]');
    spotSizes = root.querySelector('[data-sd="spotsizes"]');
    btnDraw = dock.querySelector('[data-act="draw"]');
    btnSpot = dock.querySelector('[data-act="spot"]');

    resize();
    layout();
    bind();
    syncActive();

    var stg = stageEl();
    if (stg) {
      var mo = new MutationObserver(function () { syncActive(); });
      mo.observe(stg, { attributes: true, attributeFilter: ['class', 'aria-hidden', 'hidden'], subtree: true, childList: true });
      if (window.ResizeObserver) {
        try { new ResizeObserver(function () { resize(); layout(); }).observe(stg); } catch (err) {}
      }
    }
  }

  /* ================================================================ 장(슬라이드) */
  function stageEl() {
    return document.querySelector('.stage') || document.querySelector('main .stage') ||
      document.querySelector('main') || document.querySelector('.app') || document.body;
  }
  function slideList() {
    var stg = stageEl();
    return Array.prototype.slice.call(stg.querySelectorAll('.slide'));
  }
  function activeEl() {
    var a = document.querySelector('.slide.active');
    if (a) return a;
    a = document.querySelector('.slide[aria-hidden="false"]');
    if (a) return a;
    var list = slideList();
    for (var i = 0; i < list.length; i++) {
      var s = getComputedStyle(list[i]);
      if (s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0') return list[i];
    }
    return null;
  }
  function keyOf(el) {
    if (!el) return null;
    var id = el.getAttribute('data-se-id');
    if (id) return 'id:' + id;
    return 'ix:' + slideList().indexOf(el);
  }
  function syncActive() {
    var el = activeEl();
    var key = keyOf(el);
    if (key === st.key && el === st.el) return;
    st.key = key;
    st.el = el;
    st.cur = null;
    render();
  }
  function rec(key) {
    if (!key) return null;
    if (!store[key]) store[key] = { strokes: [], hist: [] };
    return store[key];
  }

  /* ================================================================ 캔버스 */
  function resize() {
    if (!canvas) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;

    var stg = stageEl();
    var r = stg && stg.getBoundingClientRect ? stg.getBoundingClientRect() : null;
    cx0 = r ? Math.round(r.left) : 0;
    cy0 = r ? Math.round(r.top) : 0;
    cw = r ? Math.round(r.width) : W;
    ch = r ? Math.round(r.height) : H;
    if (cw < 20 || ch < 20) { cx0 = 0; cy0 = 0; cw = W; ch = H; }

    canvas.style.left = cx0 + 'px';
    canvas.style.top = cy0 + 'px';
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    canvas.width = Math.max(1, Math.round(cw * dpr));
    canvas.height = Math.max(1, Math.round(ch * dpr));

    if (st.spot) paintSpot();
    render();
  }

  function layout() {
    if (!root) return;
    var bh = 0, th = 0;
    var bottom = document.querySelector('.bottombar') || document.querySelector('footer.bottombar');
    if (bottom) {
      var bs = getComputedStyle(bottom);
      if (bs.display !== 'none' && bs.visibility !== 'hidden') bh = bottom.getBoundingClientRect().height || 0;
    }
    var top = document.querySelector('.topbar') || document.querySelector('header.topbar');
    if (top) {
      var ts = getComputedStyle(top);
      if (ts.display !== 'none') th = top.getBoundingClientRect().height || 0;
    }
    document.documentElement.style.setProperty('--sd-bottom', Math.round(bh + 12) + 'px');
    document.documentElement.style.setProperty('--sd-top', Math.round(th || 0) + 'px');
  }

  /* 장 내용 좌표 기준점 : 스크롤과 무관하게 내용이 화면에서 시작하는 위치 */
  function origin() {
    var el = st.el;
    if (!el) return null;
    var r = el.getBoundingClientRect();
    var sc = el.scrollTop || 0;
    return { x: r.left, y: r.top - sc };
  }

  function render() {
    if (!ctx) return;
    /* 지우기는 변환 전(캔버스 픽셀) 좌표로 — 무대가 화면 위쪽에서 시작해도 남는 잔상이 없게 */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, -cx0 * dpr, -cy0 * dpr);
    var o = origin();
    if (!o) return;
    var s = store[st.key];
    if (s) {
      for (var i = 0; i < s.strokes.length; i++) drawStroke(ctx, s.strokes[i], o);
    }
    if (st.cur) drawStroke(ctx, st.cur, o);
  }

  function schedule() {
    if (rafId) return;
    rafId = requestAnimationFrame(function () { rafId = 0; render(); });
  }

  /* ================================================================ 그리기 */
  function drawStroke(g, s, o) {
    var p = s.pts;
    if (!p || !p.length) return;
    var x0 = o.x + p[0][0], y0 = o.y + p[0][1];
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = s.color;
    g.fillStyle = s.color;
    g.lineWidth = Math.max(1, s.w);
    if (s.tool === 'marker') g.globalAlpha = 0.33;

    if (s.tool === 'pen' || s.tool === 'marker') {
      if (p.length === 1) {
        g.beginPath();
        g.arc(x0, y0, Math.max(1, s.w / 2), 0, Math.PI * 2);
        g.fill();
      } else {
        g.beginPath();
        g.moveTo(x0, y0);
        for (var i = 1; i < p.length; i++) g.lineTo(o.x + p[i][0], o.y + p[i][1]);
        g.stroke();
      }

    } else if (s.tool === 'arrow') {
      if (p.length < 2) { g.restore(); return; }
      var x1 = o.x + p[1][0], y1 = o.y + p[1][1];
      var len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 2) { g.restore(); return; }
      var hs = Math.max(13, s.w * 3.2);
      var ang = Math.atan2(y1 - y0, x1 - x0);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1 - Math.cos(ang) * hs * 0.82, y1 - Math.sin(ang) * hs * 0.82);
      g.stroke();
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x1 - Math.cos(ang - 0.44) * hs, y1 - Math.sin(ang - 0.44) * hs);
      g.moveTo(x1, y1);
      g.lineTo(x1 - Math.cos(ang + 0.44) * hs, y1 - Math.sin(ang + 0.44) * hs);
      g.stroke();

    } else if (s.tool === 'circle') {
      if (p.length < 2) { g.restore(); return; }
      var x2 = o.x + p[1][0], y2 = o.y + p[1][1];
      var ccx = (x0 + x2) / 2, ccy = (y0 + y2) / 2;
      var rx = Math.abs(x2 - x0) / 2, ry = Math.abs(y2 - y0) / 2;
      if (rx < 1.5 && ry < 1.5) { g.restore(); return; }
      g.beginPath();
      g.ellipse(ccx, ccy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  /* ================================================================ 입력 */
  function local(clientX, clientY) {
    var o = origin();
    if (!o) return null;
    return [clientX - o.x, clientY - o.y];
  }

  function widthFor(tool) {
    if (tool === 'marker') return st.size.mark;
    if (tool === 'eraser') return st.size.er;
    if (tool === 'arrow') return Math.max(3, st.size.pen + 1);
    return st.size.pen;
  }

  function onDown(e) {
    if (!st.on) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    var p = local(e.clientX, e.clientY);
    if (!p) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}

    if (st.tool === 'eraser') {
      st.erasing = true;
      st.erased = false;
      eraseAt(p);
      return;
    }
    st.cur = {
      tool: st.tool,
      color: st.color,
      w: widthFor(st.tool),
      pts: [p]
    };
    if (st.tool === 'arrow' || st.tool === 'circle') st.cur.pts.push(p);
    schedule();
  }

  function onMove(e) {
    if (!st.on) return;
    var p = local(e.clientX, e.clientY);
    if (!p) return;

    if (st.erasing) { e.preventDefault(); eraseAt(p); return; }
    if (!st.cur) return;
    e.preventDefault();

    if (st.cur.tool === 'arrow' || st.cur.tool === 'circle') {
      st.cur.pts[1] = p;
      schedule();
      return;
    }
    var list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    if (list && list.length) {
      for (var i = 0; i < list.length; i++) {
        var q = local(list[i].clientX, list[i].clientY);
        if (q) pushPoint(q);
      }
    } else {
      pushPoint(p);
    }
    schedule();
  }

  function pushPoint(p) {
    var pts = st.cur.pts;
    var last = pts[pts.length - 1];
    if (last && Math.abs(last[0] - p[0]) < 1.1 && Math.abs(last[1] - p[1]) < 1.1) return;
    pts.push(p);
  }

  function onUp() {
    if (st.erasing) { st.erasing = false; st.erased = false; return; }
    var cur = st.cur;
    if (!cur) return;
    st.cur = null;
    var s = rec(st.key);
    if (!s) { schedule(); return; }

    var ok = true;
    if (cur.tool === 'arrow' || cur.tool === 'circle') {
      var dx = cur.pts[1][0] - cur.pts[0][0], dy = cur.pts[1][1] - cur.pts[0][1];
      if (Math.hypot(dx, dy) < 4) ok = false;     /* 실수로 톡 누른 것은 버림 */
    }
    if (ok) {
      s.hist.push(s.strokes.slice());
      if (s.hist.length > 40) s.hist.shift();
      s.strokes.push(cur);
    }
    schedule();
  }

  /* ---------------------------------------------------------------- 지우개 */
  function distSeg(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var l2 = dx * dx + dy * dy;
    var t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    var qx = x1 + t * dx, qy = y1 + t * dy;
    return Math.hypot(px - qx, py - qy);
  }

  function hitStroke(s, x, y, rad) {
    var p = s.pts, tol = Math.max(7, s.w / 2) + rad, i;
    if (!p || !p.length) return false;
    if (s.tool === 'circle' && p.length > 1) {
      var ccx = (p[0][0] + p[1][0]) / 2, ccy = (p[0][1] + p[1][1]) / 2;
      var rx = Math.abs(p[1][0] - p[0][0]) / 2, ry = Math.abs(p[1][1] - p[0][1]) / 2;
      if (rx < 1 || ry < 1) return Math.hypot(x - ccx, y - ccy) <= tol;
      var N = 64, prev = null;
      for (i = 0; i <= N; i++) {
        var a = i / N * Math.PI * 2;
        var ex = ccx + Math.cos(a) * rx, ey = ccy + Math.sin(a) * ry;
        if (prev && distSeg(x, y, prev[0], prev[1], ex, ey) <= tol) return true;
        prev = [ex, ey];
      }
      return false;
    }
    if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]) <= tol;
    for (i = 1; i < p.length; i++) {
      if (distSeg(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]) <= tol) return true;
    }
    return false;
  }

  function eraseAt(p) {
    var s = rec(st.key);
    if (!s || !s.strokes.length) return;
    var rad = st.size.er;
    var keep = [], removed = false;
    for (var i = 0; i < s.strokes.length; i++) {
      if (hitStroke(s.strokes[i], p[0], p[1], rad)) removed = true;
      else keep.push(s.strokes[i]);
    }
    if (!removed) return;
    if (!st.erased) {
      s.hist.push(s.strokes.slice());
      if (s.hist.length > 40) s.hist.shift();
      st.erased = true;
    }
    s.strokes = keep;
    schedule();
  }

  /* ---------------------------------------------------------------- 되돌리기 */
  function undo() {
    var s = rec(st.key);
    if (!s || !s.hist.length) { hint('되돌릴 판서가 없어요'); return; }
    s.strokes = s.hist.pop();
    schedule();
  }

  function clearAll() {
    var s = rec(st.key);
    if (!s || !s.strokes.length) { hint('지울 판서가 없어요'); return; }
    s.hist.push(s.strokes.slice());
    if (s.hist.length > 40) s.hist.shift();
    s.strokes = [];
    schedule();
    hint('이 장의 판서를 지웠어요 · ↩ 로 되돌릴 수 있어요');
  }

  /* ================================================================ 모드 */
  function enterDraw() {
    if (st.on) return;
    if (st.spot) exitSpot(true);
    syncActive();
    st.on = true;
    root.classList.add('sd-ready');
    root.setAttribute('data-sd-tool', st.tool);
    /* 판서 중에는 캔버스가 실제 입력면이므로 보조기기에도 이름을 준다(평소엔 장식으로 숨김) */
    canvas.removeAttribute('aria-hidden');
    canvas.setAttribute('aria-label', '판서 캔버스');
    btnDraw.setAttribute('aria-pressed', 'true');
    btnDraw.setAttribute('aria-label', '판서 끄기 (단축키 D)');
    bar.hidden = false;
    layout();
    hint('판서 모드 · 색과 도구를 골라 쓰세요 · 끝낼 때는 Esc', 3200);
    render();
  }

  function exitDraw() {
    if (!st.on) return;
    st.on = false;
    st.cur = null;
    st.erasing = false;
    root.classList.remove('sd-ready');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.removeAttribute('aria-label');
    btnDraw.setAttribute('aria-pressed', 'false');
    btnDraw.setAttribute('aria-label', '판서 켜기 (단축키 D)');
    bar.hidden = true;
    render();
  }

  function toggleDraw() { if (st.on) exitDraw(); else enterDraw(); }

  function enterSpot() {
    if (st.spot) return;
    if (st.on) exitDraw();
    st.spot = true;
    spotEl.classList.add('on');
    spotSizes.classList.add('on');
    btnSpot.setAttribute('aria-pressed', 'true');
    btnSpot.setAttribute('aria-label', '스포트라이트 끄기 (단축키 S)');
    paintSpot();
    hint('스포트라이트 · 마우스(또는 손가락)를 움직여 비춰 보세요 · Esc 로 끄기', 3600);
  }

  function exitSpot(quiet) {
    if (!st.spot) return;
    st.spot = false;
    spotEl.classList.remove('on');
    spotSizes.classList.remove('on');
    btnSpot.setAttribute('aria-pressed', 'false');
    btnSpot.setAttribute('aria-label', '스포트라이트 켜기 (단축키 S)');
    if (!quiet) hint('스포트라이트를 껐어요', 1400);
  }

  function toggleSpot() { if (st.spot) exitSpot(); else enterSpot(); }

  function spotRadius() {
    var f = SPOT[st.spotSize] || SPOT.m;
    return Math.max(64, Math.min(W, H) * f);
  }

  function paintSpot() {
    if (!spotEl) return;
    var r = spotRadius();
    var x = st.spotX * W, y = st.spotY * H;
    spotEl.style.background =
      'radial-gradient(circle ' + r.toFixed(1) + 'px at ' + x.toFixed(1) + 'px ' + y.toFixed(1) + 'px,' +
      'rgba(15,23,42,0) 0px,' +
      'rgba(15,23,42,0) ' + (r * 0.55).toFixed(1) + 'px,' +
      'rgba(15,23,42,.34) ' + (r * 0.86).toFixed(1) + 'px,' +
      'rgba(15,23,42,.74) ' + r.toFixed(1) + 'px)';
  }

  /* ================================================================ 안내 */
  function hint(text, ms) {
    if (!hintEl) return;
    hintEl.textContent = text;
    hintEl.classList.add('on');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(function () { hintEl.classList.remove('on'); }, ms || 2200);
  }

  /* ================================================================ 이벤트 */
  function bind() {
    canvas.addEventListener('pointerdown', onDown, { passive: false });
    canvas.addEventListener('pointermove', onMove, { passive: false });
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('lostpointercapture', onUp);
    canvas.addEventListener('contextmenu', function (e) { if (st.on) e.preventDefault(); });

    /* 판서 중에도 긴 장을 마우스 휠·트랙패드로 넘길 수 있게 캔버스 위 휠을 장에 전달 */
    canvas.addEventListener('wheel', function (e) {
      if (!st.on || !st.el) return;
      e.preventDefault();
      var d = e.deltaMode === 1 ? e.deltaY * 18 : (e.deltaMode === 2 ? e.deltaY * st.el.clientHeight : e.deltaY);
      st.el.scrollTop += d;
      schedule();
    }, { passive: false });

    dock.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'draw') toggleDraw();
      else if (act === 'spot') toggleSpot();
      b.blur();
    });

    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-tool')) {
        st.tool = b.getAttribute('data-tool');
        root.setAttribute('data-sd-tool', st.tool);
        setPressed(bar.querySelectorAll('[data-tool]'), b);
      } else if (b.hasAttribute('data-color')) {
        st.color = b.getAttribute('data-color');
        setPressed(bar.querySelectorAll('[data-color]'), b);
      } else if (b.hasAttribute('data-size')) {
        var id = b.getAttribute('data-size');
        for (var i = 0; i < SIZES.length; i++) if (SIZES[i].id === id) st.size = SIZES[i];
        setPressed(bar.querySelectorAll('[data-size]'), b);
      } else if (b.hasAttribute('data-act')) {
        var act = b.getAttribute('data-act');
        if (act === 'undo') undo();
        else if (act === 'clear') clearAll();
        else if (act === 'exit') exitDraw();
      }
      b.blur();
    });

    spotSizes.addEventListener('click', function (e) {
      var b = e.target.closest('[data-spot-size]');
      if (!b) return;
      st.spotSize = b.getAttribute('data-spot-size');
      setPressed(spotSizes.querySelectorAll('[data-spot-size]'), b);
      paintSpot();
      b.blur();
    });

    window.addEventListener('pointermove', function (e) {
      if (!st.spot) return;
      st.spotX = e.clientX / (W || 1);
      st.spotY = e.clientY / (H || 1);
      paintSpot();
    }, { passive: true });

    window.addEventListener('pointerdown', function (e) {
      if (!st.spot) return;
      st.spotX = e.clientX / (W || 1);
      st.spotY = e.clientY / (H || 1);
      paintSpot();
    }, { passive: true, capture: true });

    window.addEventListener('resize', function () {
      resize();
      if (layoutRaf) cancelAnimationFrame(layoutRaf);
      layoutRaf = requestAnimationFrame(layout);
      if (st.spot) paintSpot();
    });

    /* 장 안을 스크롤해도 판서가 내용을 따라가도록 */
    document.addEventListener('scroll', function (e) {
      if (!st.el) return;
      var t = e.target;
      if (t === st.el || t === document || (t && t.contains && t.contains(st.el))) schedule();
    }, true);

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('fullscreenchange', function () {
      setTimeout(function () { resize(); layout(); }, 120);
    });
  }

  function setPressed(list, btn) {
    for (var i = 0; i < list.length; i++) list[i].setAttribute('aria-pressed', String(list[i] === btn));
  }

  function isTyping(t) {
    if (!t || !t.tagName) return false;
    var n = t.tagName.toLowerCase();
    return n === 'input' || n === 'textarea' || n === 'select' || t.isContentEditable === true;
  }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      /* Ctrl+Z : 판서 모드일 때만 되돌리기 */
      if (st.on && (e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        undo();
      }
      return;
    }
    if (isTyping(e.target)) return;
    var k = e.key;

    if (k === 'Escape') {
      if (st.spot) { e.preventDefault(); exitSpot(); return; }
      if (st.on) { e.preventDefault(); exitDraw(); return; }
      return;
    }
    if (k === 'd' || k === 'D') { e.preventDefault(); toggleDraw(); return; }
    if (k === 's' || k === 'S') { e.preventDefault(); toggleSpot(); return; }
  }

  /* ================================================================ 시작 */
  function start() {
    if (!document.body) { window.addEventListener('DOMContentLoaded', start); return; }
    boot();
    /* 다른 스크립트가 장을 나중에 그리는 경우 대비 */
    setTimeout(function () { syncActive(); layout(); }, 400);
    setTimeout(function () { syncActive(); layout(); }, 1800);
  }

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start);
  else start();

  /* 외부에서 제어할 때 */
  window.SlideDraw = {
    version: VERSION,
    open: enterDraw,
    close: exitDraw,
    toggle: toggleDraw,
    spotlight: function (on) { if (on) enterSpot(); else exitSpot(true); },
    toggleSpotlight: toggleSpot,
    clear: clearAll,
    undo: undo,
    setTool: function (t) {
      st.tool = t;
      if (bar) setPressed(bar.querySelectorAll('[data-tool]'), bar.querySelector('[data-tool="' + t + '"]'));
    },
    isOpen: function () { return st.on; },
    isSpotlight: function () { return st.spot; }
  };
})();
