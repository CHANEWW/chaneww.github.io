/* ============================================================
   Science Virtual LAB — 공통 레이아웃 스크립트 (ui-layout.js)
   ------------------------------------------------------------
   1) "실험 조절" 패널(.side-ctrl-panel)의 높이를 재서
      --svl-sideh 변수를 관리
   2) 하단 캡슐 바(.bottom-control-bar, #bar)의 무결성 보장
   ============================================================ */
(function () {
    'use strict';
    var root = document.documentElement;
    if (root.getAttribute('data-svl-layout') === 'on') return;
    root.setAttribute('data-svl-layout', 'on');

    function panels() {
        return Array.prototype.slice.call(document.querySelectorAll('.side-ctrl-panel'));
    }

    function measure() {
        var h = 0;
        panels().forEach(function (p) {
            if (!p) return;
            var r = p.getBoundingClientRect();
            var cs = window.getComputedStyle(p);
            var bottom = parseFloat(cs.bottom) || 0;
            var visible = r.height > 0 && cs.display !== 'none';
            if (!visible) return;
            var used = (window.innerHeight - r.top);
            if (used > h) h = used;
            else if (bottom + r.height > h) h = bottom + r.height;
        });
        root.style.setProperty('--svl-sideh', Math.round(h) + 'px');
    }

    var pending = null;
    function schedule() {
        if (pending) return;
        pending = window.setTimeout(function () {
            pending = null;
            measure();
        }, 60);
    }

    /* [점검 P1-2] 모바일(≤768px): 조절 패널을 접고 '🎛 실험 조절' 버튼으로 연다 */
    var LBL = { ko: '🎛 실험 조절', en: '🎛 Controls', ja: '🎛 実験操作', zh: '🎛 实验控制', es: '🎛 Controles' };
    function panelLabel() {
        var l = 'ko';
        try { l = localStorage.getItem('svlLang') || document.documentElement.lang || 'ko'; } catch (e) {}
        return LBL[l] || LBL.ko;
    }
    /* [점검 P1-4] 모바일에서 처음부터 접어 둘 실험 전용 패널 (파일명 → [패널, 페이지 자신의 토글 버튼])
       · 토글이 있으면 그 버튼을 한 번 눌러 페이지 상태까지 '닫힘'으로 맞춘다(두 번 눌러야 열리는 일이 없게).
       · 토글이 없는 패널은 인라인으로 접고, 페이지가 class 로 스스로 열면 그때 놓아준다. */
    var EXTRA_PANELS = {
        'diurnalmotion.html': [['#obs-panel', '#btn-tab-obs']],
        'stellaparallax.html': [['#obs-panel', '#btn-tab-obs']],
        'annualmotion.html': [['#sky-panel', '#btn-tab-sky']],
        'seismicwave.html': [['#panelSeismo', '#closeSeismo']],
        'group.html': [['#config-panel', '#btn-toggle-config']],
        'rgb.html': [['#bright-panel', '#tab-bright'], ['#cone-panel', '#tab-cone']],
        'digestion.html': [['#nutri-panel', '#tab-nutri']],
        'sar.html': [['#path-panel', '#tab-path']],
        'cellstructure.html': [['#organelle-card', '#card-close']],
        'plate.html': [['.seismo-panel', null], ['.info-panel', null]],
        'parabola.html': [['.graph-panel', null]],
        'planck.html': [['#physics-panel', null]],
        'hydrogenbond.html': [['.temp-control-panel', null]],
        'pedigree_blood_predictor.html': [['#prob-panel', null]],
        'inclined_strobe.html': [['#leftPanel', null]]
    };
    function extraPanels() {
        var file = '';
        try { file = String(location.pathname).split('/').pop(); } catch (e) {}
        var rows = EXTRA_PANELS[file] || [], out = [];
        rows.forEach(function (r) {
            var el = null;
            try { el = document.querySelector(r[0]); } catch (e) {}
            if (!el || out.some(function (o) { return o.el === el; })) return;
            out.push({ el: el, tog: r[1] ? document.querySelector(r[1]) : null, tries: 0, released: false, ready: false });
        });
        return out;
    }
    function setupCollapse() {
        var mq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
        var list = panels();
        var extra = extraPanels();
        if (!document.body) return;
        if (document.body.getAttribute('data-svl-panel') === 'manual') return;
        if (document.getElementById('panel-open-btn')) return;
        if (!list.length && !extra.length) return;
        var btn = document.getElementById('svl-panel-btn');
        if (!btn) {
            btn = document.createElement('button');
            btn.id = 'svl-panel-btn';
            btn.type = 'button';
            document.body.appendChild(btn);
            btn.addEventListener('click', function () { toggle(); });
        }
        list.forEach(function (p) { p.classList.add('svl-collapsible'); });
        /* 전용 패널 접기/놓기 */
        function hideExtra(r, hide) {
            if (hide) { r.el.style.setProperty('display', 'none', 'important'); r.el.setAttribute('data-svl-phidden', '1'); }
            else { r.el.style.removeProperty('display'); r.el.removeAttribute('data-svl-phidden'); }
        }
        function releaseExtra(r) { r.released = true; hideExtra(r, false); }
        function forceHideExtra(r) {
            if (r.released) return;
            try { if (window.getComputedStyle(r.el).display === 'none') return; } catch (e) {}
            hideExtra(r, true);
            if (r.watch || !window.MutationObserver) return;
            r.watch = true;
            /* 페이지가 class 로 스스로 열면(예: 자기 토글 버튼) 우리가 접은 것을 놓아준다 */
            var mo = new MutationObserver(function () {
                if (!r.ready || r.released) return;
                if (r.el.getAttribute('data-svl-phidden') === '1') releaseExtra(r);
            });
            try { mo.observe(r.el, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}
            window.setTimeout(function () { r.ready = true; }, 800);
        }
        function closeExtra() {
            var narrow = !mq || mq.matches;
            extra.forEach(function (r) {
                if (!narrow) { hideExtra(r, false); return; }
                if (r.released) return;
                if (r.tog) {
                    try { if (window.getComputedStyle(r.el).display === 'none') return; } catch (e) {}
                    if (r.tries >= 2) { forceHideExtra(r); return; }
                    r.tries++;
                    try { r.tog.click(); } catch (e) {}
                    window.setTimeout(function () {
                        if (r.released) return;
                        try { if (window.getComputedStyle(r.el).display === 'none') return; } catch (e) {}
                        closeExtra();
                    }, 320);
                    return;
                }
                forceHideExtra(r);
            });
        }
        function openExtra() {
            var changed = false;
            extra.forEach(function (r) {
                if (r.released || r.el.getAttribute('data-svl-phidden') !== '1') return;
                hideExtra(r, false); changed = true;
            });
            /* 숨겨 둔 동안 크기를 재지 못한 패널 속 캔버스(지평선 뷰·그래프)를 다시 그리게 한다 */
            if (changed) { try { window.dispatchEvent(new Event('resize')); } catch (e) {} }
        }
        function render() {
            var open = document.body.classList.contains('svl-panel-open');
            btn.textContent = open ? '✕ ' + panelLabel().replace('🎛 ', '') : panelLabel();
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            /* 페이지가 #id 선택자 + !important 로 패널을 고정한 경우를 이기기 위해 인라인 important 로 적용 */
            var narrow = !mq || mq.matches;
            list.forEach(function (p) {
                ['display', 'left', 'right', 'width', 'max-height'].forEach(function (k) { p.style.removeProperty(k); });
                if (!narrow) return;
                if (!open) { p.style.setProperty('display', 'none', 'important'); return; }
                p.style.setProperty('left', '8px', 'important');
                p.style.setProperty('right', '8px', 'important');
                p.style.setProperty('width', 'auto', 'important');
                p.style.setProperty('max-height', '38vh', 'important');
            });
            if (narrow && open) openExtra(); else closeExtra();
        }
        function toggle(force) {
            var open = typeof force === 'boolean' ? force : !document.body.classList.contains('svl-panel-open');
            document.body.classList.toggle('svl-panel-open', open);
            render();
            schedule();
        }
        render();
        /* 캔버스를 가볍게 탭하면 닫는다(드래그 회전은 제외) */
        var dx = 0, dy = 0;
        document.addEventListener('pointerdown', function (e) { dx = e.clientX; dy = e.clientY; }, true);
        document.addEventListener('pointerup', function (e) {
            if (!document.body.classList.contains('svl-panel-open')) return;
            if (!e.target || e.target.tagName !== 'CANVAS') return;
            if (Math.abs(e.clientX - dx) < 6 && Math.abs(e.clientY - dy) < 6) toggle(false);
        }, true);
        if (mq) {
            var onMq = function () { if (!mq.matches) document.body.classList.remove('svl-panel-open'); render(); schedule(); };
            if (mq.addEventListener) mq.addEventListener('change', onMq); else if (mq.addListener) mq.addListener(onMq);
        }
        /* 페이지 스크립트가 모두 붙은 뒤(load) 한 번 더: 첫 시도가 이르면 자기 토글을 다시 눌러 맞춘다 */
        window.addEventListener('load', function () {
            window.setTimeout(function () { if (mq && mq.matches) closeExtra(); }, 350);
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupCollapse);
    else setupCollapse();

    /* [점검 P1-3] ≤430px: 제목 배지는 i18n 자동 글자 축소(한 줄 고정) 대신 CSS 2줄 줄바꿈을 쓴다 */
    function titleNoFit() {
        var narrow = window.matchMedia && window.matchMedia('(max-width: 430px)').matches;
        document.querySelectorAll('.top-left-bar .tag-badge').forEach(function (el) {
            if (narrow) {
                el.setAttribute('data-svl-nofit', '');
                el.querySelectorAll('span').forEach(function (sp) {
                    ['font-size', 'white-space', 'max-width', 'letter-spacing', 'overflow-wrap', 'text-overflow'].forEach(function (k) { sp.style.removeProperty(k); });
                });
                ['font-size', 'white-space', 'max-width', 'letter-spacing'].forEach(function (k) { el.style.removeProperty(k); });
            } else {
                el.removeAttribute('data-svl-nofit');
            }
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', titleNoFit);
    else titleNoFit();
    window.addEventListener('load', function () { titleNoFit(); window.setTimeout(titleNoFit, 600); window.setTimeout(titleNoFit, 1800); });
    window.addEventListener('resize', titleNoFit);

    /* [점검 P2-4] 안내 캡슐(#guide-tooltip · .center-tooltip): 첫 터치/클릭 4초 뒤 또는 열린 지 10초 뒤 서서히 숨김.
       글자가 바뀌면(페이지가 새 안내를 띄우면) 다시 4초 보여 준다. ❔ 버튼으로 언제든 다시 본다. */
    function setupTips() {
        var tips = Array.prototype.slice.call(document.querySelectorAll('#guide-tooltip, .center-tooltip'));
        if (!tips.length) return;
        var timer = null;
        function fade() { tips.forEach(function (t) { t.classList.add('svl-tip-faded'); }); }
        function arm(ms) { clearTimeout(timer); timer = setTimeout(fade, ms); }
        function show(ms) {
            tips.forEach(function (t) {
                t.classList.remove('svl-tip-faded');
                ['display', 'opacity', 'pointer-events'].forEach(function (k) {   // 페이지가 직접 감춘 경우도 되돌린다
                    if (t.style.getPropertyValue(k)) t.style.removeProperty(k);
                });
            });
            arm(ms);
        }
        arm(10000);
        var touched = false;
        document.addEventListener('pointerdown', function () { if (!touched) { touched = true; arm(4000); } }, true);
        if (window.MutationObserver) {
            var mo2 = new MutationObserver(function () { if (!tips[0].classList.contains('svl-tip-faded')) arm(4000); else show(4000); });
            tips.forEach(function (t) { mo2.observe(t, { childList: true, characterData: true, subtree: true }); });
        }
        var host = document.querySelector('.top-left-bar');
        if (host && !document.getElementById('svl-tip-btn')) {
            var b = document.createElement('button');
            b.id = 'svl-tip-btn'; b.type = 'button'; b.textContent = '?';
            b.title = '안내 다시 보기'; b.setAttribute('aria-label', '안내 다시 보기');
            b.className = 'svl-ready';
            b.addEventListener('click', function () { show(6000); });
            host.appendChild(b);
        }
    }

    /* [점검 P2-3] 교실 TV 모드 토글 */
    function setupTV() {
        var host = document.querySelector('.top-right-bar .tr-util') || document.querySelector('.top-right-bar');
        if (!host || document.getElementById('svl-tv-btn')) return;
        var on = false;
        try { on = localStorage.getItem('svlTV') === '1'; } catch (e) {}
        function apply() {
            root.classList.toggle('svl-tv', on);
            b.classList.toggle('on', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
            schedule();
        }
        var b = document.createElement('button');
        b.id = 'svl-tv-btn'; b.type = 'button'; b.textContent = '\uD83D\uDCFA';
        b.title = '교실 TV 모드(글자 크게)'; b.setAttribute('aria-label', '교실 TV 모드');
        b.className = 'svl-ready';
        b.addEventListener('click', function () {
            on = !on;
            try { localStorage.setItem('svlTV', on ? '1' : '0'); } catch (e) {}
            apply();
        });
        host.insertBefore(b, host.firstChild);
        apply();
    }
    /* 조절 패널은 i18n 의 글자 자동 맞춤(옆 칸 폭만큼 max-width 를 줄임) 대상에서 뺀다.
       (convexlens 에서 패널이 52px 로 눌려 글자가 세로로 쌓이던 문제) */
    function exemptPanels() {
        panels().forEach(function (p) {
            p.setAttribute('data-svl-nofit', '');
            if (p.style.getPropertyValue('max-width')) p.style.removeProperty('max-width');
        });
    }
    exemptPanels();
    window.addEventListener('load', function () { exemptPanels(); setTimeout(exemptPanels, 600); setTimeout(exemptPanels, 1800); });
    function setupExtras() { try { setupTips(); } catch (e) {} try { setupTV(); } catch (e) {} }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupExtras);
    else setupExtras();

    measure();
    window.addEventListener('load', measure);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    window.addEventListener('pageshow', schedule);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', schedule);
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(measure).catch(function () {}); }

    if (window.MutationObserver) {
        var mo = new MutationObserver(schedule);
        document.querySelectorAll('.sub-panel').forEach(function (el) {
            mo.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
        });
    }
})();

/* ------------------------------------------------------------
   햅틱(진동) 공용 헬퍼 자동 로드 (2026-11-18)
   ui-layout.js 를 쓰는 모든 실험·게임 페이지가 같은 햅틱을 쓴다.
   ------------------------------------------------------------ */
(function () {
    if (window.SVLHaptic) return;
    var src = '';
    try {
        src = (document.currentScript && document.currentScript.src) || '';
        src = src.replace(/ui-layout\.js([?#].*)?$/, 'haptics.js');
    } catch (e) { src = ''; }
    if (!src) return;
    var s = document.createElement('script');
    s.src = src;
    s.async = true;
    document.head.appendChild(s);
})();
