/* =====================================================================
   리퀴드 글래스 공용 모듈 (labs/common/liquid-glass.js)
   쓰는 곳: index.html · work.html · dashboard/
   <head> 안, 페이지 <style> 다음에 동기(defer 없이)로 넣는다 — 첫 페인트 전에 단계를 정해야 깜빡이지 않는다.

   html 에 붙는 단계(class)
   · lg-high : 빠른 기기. 크롬·엣지에서 data-lg-lens 요소의 가장자리 굴절 + (대시보드는) 카드 흐림
   · lg-mid  : 기본. 흐림은 상단 바·탭 바·메뉴·팝업처럼 몇 곳에만
   · lg-low  : 느린 기기. 흐림 0, 움직이는 배경 정지
   단계 고르기: ?glass=high|mid|low 강제 → 이 기기에서 잰 결과(7일) → 기기 정보로 첫 추정
   스크롤 중 프레임을 재서 두 번 연달아 느리면 한 단계 내린다.
   ===================================================================== */
(function () {
  var d = document.documentElement, K = 'svl_glass_tier', ORDER = ['low', 'mid', 'high'];
  var G = window.SVLGlass = { tier: 'mid', forced: false };

  /* ---------- 1) 첫 페인트 전 단계 결정 ---------- */
  function mm(q) { try { return window.matchMedia(q).matches; } catch (e) { return false; } }
  var q = (location.search.match(/[?&]glass=(high|mid|low)\b/) || [])[1], t;
  if (q) { t = q; G.forced = true; }
  if (!t) { try { var s = JSON.parse(localStorage.getItem(K) || 'null'); if (s && s.t && Date.now() - s.at < 6048e5) t = s.t; } catch (e) {} }
  if (!t) {
    var c = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8, cn = navigator.connection;
    if (mm('(prefers-reduced-transparency: reduce)') || (cn && cn.saveData) || c <= 2 || mem <= 2) t = 'low';
    else if (c >= 8 && mem >= 8) t = 'high';
    else t = 'mid';
  }
  d.classList.add('lg-' + t); G.tier = t;

  function save(tier) { try { localStorage.setItem(K, JSON.stringify({ t: tier, at: Date.now() })); } catch (e) {} }
  function setTier(tier, keep) {
    ORDER.forEach(function (x) { d.classList.remove('lg-' + x); });
    d.classList.add('lg-' + tier); G.tier = tier;
    if (keep) save(tier);
    lens();
  }
  G.set = function (tier) { if (ORDER.indexOf(tier) < 0) return; G.forced = true; setTier(tier, true); };
  G.auto = function () { try { localStorage.removeItem(K); } catch (e) {} location.reload(); };

  /* ---------- 2) 스크롤 프레임 측정 → 느리면 강등 ----------
     28ms(약 36fps)를 넘는 프레임이 30% 이상이면 '느림'. 연속 2번 느릴 때만 한 단계 내린다(이미지 로딩 같은 순간 버벅임 무시). */
  var sampling = false, frames = [], last = 0, lastScroll = 0, drops = 0, strikes = 0;
  function tick(now) {
    if (!sampling) return;
    if (last) { var dt = now - last; if (dt < 250 && !document.hidden) frames.push(dt); }
    last = now;
    if (now - lastScroll > 400 || frames.length >= 90) { finish(); return; }
    requestAnimationFrame(tick);
  }
  function finish() {
    sampling = false; last = 0;
    if (frames.length < 20) { frames = []; return; }
    var slow = frames.filter(function (x) { return x > 28; }).length / frames.length;
    G.lastSample = { frames: frames.length, slow: Math.round(slow * 100) + '%' };
    frames = [];
    if (G.forced) return;
    var i = ORDER.indexOf(G.tier);
    if (slow > .3) { strikes++; if (strikes >= 2 && i > 0 && drops < 2) { drops++; strikes = 0; setTier(ORDER[i - 1], true); } return; }
    strikes = 0;
    if (slow < .05 && drops === 0) save(G.tier);
  }
  window.addEventListener('scroll', function () {
    lastScroll = performance.now();
    if (!sampling && G.tier !== 'low') { sampling = true; frames = []; requestAnimationFrame(tick); }
  }, { passive: true, capture: true });

  /* ---------- 3) 가장자리 굴절 (크롬 계열 + high) ----------
     data-lg-lens="흐림px" 가 달린 요소마다 크기에 맞춘 변위 지도를 캔버스로 그려 backdrop-filter: url() 로 건다.
     가장자리 띠에서만 안쪽으로 휘고 가운데는 그대로. 사파리·파이어폭스는 url() 백드롭을 못 그려서 건너뛴다. */
  var isChromium = !!(navigator.userAgentData && navigator.userAgentData.brands &&
    navigator.userAgentData.brands.some(function (b) { return /Chromium/.test(b.brand); }));
  var NS = 'http://www.w3.org/2000/svg', svgHost = null, lensEls = [], lensTimer, seq = 0;
  function mapFor(w, h, r) {
    var S = 2, W = Math.max(2, Math.round(w / S)), H = Math.max(2, Math.round(h / S)), R = Math.min(r / S, W / 2, H / 2), band = Math.min(H * .42, 18);
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var cx = cv.getContext('2d'), img = cx.createImageData(W, H), p = img.data, hw = W / 2, hh = H / 2;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var px = x + .5 - hw, py = y + .5 - hh, ax = Math.abs(px), ay = Math.abs(py);
      var qx = ax - (hw - R), qy = ay - (hh - R), nx, ny, dist;
      if (qx > 0 && qy > 0) { var l = Math.hypot(qx, qy) || 1; dist = R - l; nx = qx / l; ny = qy / l; }
      else if (qx > qy) { dist = hw - ax; nx = 1; ny = 0; }
      else { dist = hh - ay; nx = 0; ny = 1; }
      var m = dist < band && dist >= 0 ? Math.pow(1 - dist / band, 2) : 0;
      nx *= px < 0 ? -1 : 1; ny *= py < 0 ? -1 : 1;
      var k = (y * W + x) * 4;
      p[k] = 128 - nx * m * 127; p[k + 1] = 128 - ny * m * 127; p[k + 2] = 128; p[k + 3] = 255;
    }
    cx.putImageData(img, 0, 0); return cv.toDataURL();
  }
  function filterFor(el) {
    if (el._lgFilter) return el._lgFilter;
    if (!svgHost) {
      svgHost = document.createElementNS(NS, 'svg');
      svgHost.setAttribute('width', '0'); svgHost.setAttribute('height', '0'); svgHost.setAttribute('aria-hidden', 'true');
      svgHost.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      document.body.appendChild(svgHost);
    }
    var f = document.createElementNS(NS, 'filter'), id = 'lgLens' + (seq++);
    f.id = id;
    ['filterUnits', 'primitiveUnits'].forEach(function (a) { f.setAttribute(a, 'userSpaceOnUse'); });
    f.setAttribute('color-interpolation-filters', 'sRGB'); f.setAttribute('x', '0'); f.setAttribute('y', '0');
    var im = document.createElementNS(NS, 'feImage'); im.setAttribute('preserveAspectRatio', 'none'); im.setAttribute('x', '0'); im.setAttribute('y', '0'); im.setAttribute('result', 'map');
    var dm = document.createElementNS(NS, 'feDisplacementMap'); dm.setAttribute('in', 'SourceGraphic'); dm.setAttribute('in2', 'map'); dm.setAttribute('xChannelSelector', 'R'); dm.setAttribute('yChannelSelector', 'G');
    f.appendChild(im); f.appendChild(dm); svgHost.appendChild(f);
    return (el._lgFilter = f);
  }
  function fit(el) {
    var w = el.offsetWidth, h = el.offsetHeight; if (!w || !h) return false;
    if (el._lgSize === w + 'x' + h) return true;
    var f = filterFor(el), r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    [f, f.firstChild].forEach(function (n) { n.setAttribute('width', w); n.setAttribute('height', h); });
    f.firstChild.setAttribute('href', mapFor(w, h, r));
    f.lastChild.setAttribute('scale', Math.min(46, h * .5));
    el._lgSize = w + 'x' + h;
    return true;
  }
  function lens() {
    clearTimeout(lensTimer);
    lensTimer = setTimeout(function () {
      var on = isChromium && G.tier === 'high';
      lensEls.forEach(function (el) {
        var blur = (el.getAttribute('data-lg-lens') || '10') + 'px';
        if (on && fit(el)) {
          var v = 'url(#' + el._lgFilter.id + ') blur(' + blur + ') saturate(190%)';
          el.style.setProperty('backdrop-filter', v); el.style.setProperty('-webkit-backdrop-filter', v);
        } else {
          el.style.removeProperty('backdrop-filter'); el.style.removeProperty('-webkit-backdrop-filter');
        }
      });
      d.classList.toggle('lg-lens', on);
    }, 120);
  }

  /* ---------- 4) DOM 준비 후: 배경 · 반사광 · 굴절 대상 ---------- */
  function ready() {
    /* 배경 색 번짐 — 자체 배경이 있는 페이지는 <html data-lg-bg="off"> */
    if (d.getAttribute('data-lg-bg') !== 'off' && !document.querySelector('.lg-bg')) {
      var bg = document.createElement('div'); bg.className = 'lg-bg'; bg.setAttribute('aria-hidden', 'true');
      bg.innerHTML = '<span class="b1"></span><span class="b2"></span><span class="b3"></span><span class="b4"></span>';
      document.body.insertBefore(bg, document.body.firstChild);
    }
    /* 카드 위 반사광이 포인터를 따라간다 (low 제외) */
    document.addEventListener('pointermove', function (e) {
      if (G.tier === 'low' || e.pointerType === 'touch') return;
      var c = e.target.closest && e.target.closest('[data-lg-sheen], .lab-card'); if (!c) return;
      var r = c.getBoundingClientRect();
      c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px');
    }, { passive: true });
    lensEls = Array.prototype.slice.call(document.querySelectorAll('[data-lg-lens]'));
    if (window.ResizeObserver && lensEls.length) { var ro = new ResizeObserver(lens); lensEls.forEach(function (el) { ro.observe(el); }); }
    lens();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
