/* ============================================================
   Science Virtual LAB — 공통 안전장치 (svl-safe.js)
   ------------------------------------------------------------
   모든 실험 페이지의 <head> 맨 앞에서 불러온다. (three.min.js보다 먼저)
   1) svlStore : localStorage 를 try/catch 로 감싼 안전한 저장소
                 (사파리 비공개 모드·저장소 차단 기기에서도 실험이 멈추지 않음)
   2) 동작 줄이기 : 운영체제의 '동작 줄이기' 설정을 읽어
                 CSS 애니메이션·전환을 끈다. window.SVL_REDUCE_MOTION 으로도 확인 가능
   3) WebGL 보호 : THREE.WebGLRenderer 생성이 실패하면 예외로 페이지가 멈추지 않도록
                 빈 렌더러로 대체하고, 안내 문구를 화면에 띄운다.
   ============================================================ */
(function () {
    'use strict';

    /* ---------- 1) 안전한 저장소 ---------- */
    var store = {
        get: function (key) {
            try { return window.localStorage.getItem(key); } catch (e) { return null; }
        },
        set: function (key, value) {
            try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; }
        },
        remove: function (key) {
            try { window.localStorage.removeItem(key); } catch (e) { }
        }
    };
    window.svlStore = store;

    /* ---------- 2) 동작 줄이기 ---------- */
    var reduce = false;
    try {
        reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { reduce = false; }
    window.SVL_REDUCE_MOTION = reduce;

    function applyReduceMotion() {
        var root = document.documentElement;
        if (!root) return;
        if (reduce) root.classList.add('svl-reduce-motion');
        var st = document.createElement('style');
        st.id = 'svl-reduce-motion-style';
        st.textContent =
            '.svl-reduce-motion *, .svl-reduce-motion *::before, .svl-reduce-motion *::after {' +
            'animation-duration:.001ms !important;animation-iteration-count:1 !important;' +
            'transition-duration:.001ms !important;scroll-behavior:auto !important;}';
        (document.head || root).appendChild(st);
    }
    applyReduceMotion();

    /* ---------- 3) WebGL 보호 ---------- */
    function webglSupported() {
        try {
            var c = document.createElement('canvas');
            return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
        } catch (e) { return false; }
    }

    var notice = null;
    function showNotice() {
        if (notice) return;
        function make() {
            if (notice || !document.body) return;
            notice = document.createElement('div');
            notice.setAttribute('role', 'alert');
            notice.style.cssText =
                'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:99999;' +
                'max-width:min(90vw,420px);padding:22px 24px;border-radius:16px;' +
                'background:rgba(255,255,255,.96);color:#1c1c1e;box-shadow:0 10px 40px rgba(0,0,0,.25);' +
                'font:500 15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans KR",sans-serif;text-align:center;';
            notice.innerHTML =
                '<div style="font-size:30px;margin-bottom:6px">🧪</div>' +
                '<b style="display:block;font-size:17px;margin-bottom:6px">3D 화면을 표시할 수 없습니다</b>' +
                '이 기기나 브라우저는 3D 그래픽(WebGL)을 지원하지 않거나 꺼져 있습니다.<br>' +
                '<span style="color:#636366;font-size:13px">최신 브라우저로 열어 보거나, 하드웨어 가속을 켜 보세요.</span>';
            document.body.appendChild(notice);
        }
        if (document.body) make(); else document.addEventListener('DOMContentLoaded', make);
    }

    /* 빈 렌더러: 호출은 모두 무시되고, 속성 접근은 계속 가능한 대체 객체 */
    function makeStub() {
        var canvas = document.createElement('canvas');
        var cache = {};
        function stub() {
            return new Proxy(function () { }, {
                get: function (t, k) {
                    if (k === 'domElement') return canvas;
                    if (k === Symbol.toPrimitive) return function () { return 0; };
                    if (k === 'then') return undefined;
                    if (!(k in cache)) cache[k] = stub();
                    return cache[k];
                },
                set: function () { return true; },
                apply: function () { return stub(); },
                construct: function () { return stub(); }
            });
        }
        return stub();
    }

    function wrapTHREE(T) {
        if (!T || typeof T.WebGLRenderer !== 'function' || T.__svlWrapped) return T;
        var Orig = T.WebGLRenderer;
        function SafeRenderer() {
            try {
                return Reflect.construct(Orig, arguments, SafeRenderer);
            } catch (e) {
                showNotice();
                return makeStub();
            }
        }
        SafeRenderer.prototype = Orig.prototype;
        T.WebGLRenderer = SafeRenderer;
        Object.defineProperty(T, '__svlWrapped', { value: true });
        return T;
    }

    var _THREE;
    try {
        Object.defineProperty(window, 'THREE', {
            configurable: true,
            enumerable: true,
            /* three.min.js 는 빈 객체를 먼저 만든 뒤 내용을 채운다.
               그래서 감싸기는 실제로 사용되는 시점(get)에 한다. */
            get: function () { return wrapTHREE(_THREE); },
            set: function (v) { _THREE = v; }
        });
    } catch (e) { /* 일부 환경에서 전역 정의가 막혀도 실험은 그대로 동작 */ }

    /* WebGL 자체가 없으면 미리 안내 */
    if (!webglSupported()) {
        document.addEventListener('DOMContentLoaded', function () { showNotice(); });
    }
})();
