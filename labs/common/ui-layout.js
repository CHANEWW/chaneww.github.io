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
    function setupCollapse() {
        var mq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : null;
        var list = panels();
        if (!list.length || !document.body) return;
        if (document.body.getAttribute('data-svl-panel') === 'manual') return;
        if (document.getElementById('panel-open-btn')) return;
        var btn = document.getElementById('svl-panel-btn');
        if (!btn) {
            btn = document.createElement('button');
            btn.id = 'svl-panel-btn';
            btn.type = 'button';
            document.body.appendChild(btn);
            btn.addEventListener('click', function () { toggle(); });
        }
        list.forEach(function (p) { p.classList.add('svl-collapsible'); });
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
