/* ============================================================
   Science Virtual LAB — 신규 3D 실험 공통 도우미 (lab-base.js)
   ------------------------------------------------------------
   여러 실험이 같이 쓰는 작은 기능만 담는다.
   · $ / clamp / lerp / round
   · 토스트, 야간 모드, 전체화면, 초기화·시점정렬 버튼 연결
   · 3D 글자 라벨(Sprite)
   · 그래프(Chart) — 축·눈금·여러 계열·기준선
   ============================================================ */
(function () {
    'use strict';
    if (window.SVLLab) return;
    var L = {};

    L.$ = function (id) { return document.getElementById(id); };
    L.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
    L.clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
    L.lerp = function (a, b, t) { return a + (b - a) * t; };
    L.round = function (v, d) {
        var p = Math.pow(10, d == null ? 0 : d);
        return Math.round(v * p) / p;
    };
    L.tr = function (s) {
        try {
            if (window.SVL_I18N && window.SVL_I18N.tr) return window.SVL_I18N.tr(s);
        } catch (e) {}
        return s;
    };
    /* 자리표시자({0})가 있는 문구: L.fmt('평균 {0} ms', 250) */
    L.fmt = function (key) {
        var args = Array.prototype.slice.call(arguments);
        try {
            if (window.SVL_I18N && window.SVL_I18N.tr) return window.SVL_I18N.tr.apply(null, args);
        } catch (e) {}
        return String(key).replace(/\{(\d+)\}/g, function (m, i) { return args[+i + 1] == null ? m : args[+i + 1]; });
    };

    /* ---------- 토스트 ---------- */
    var toastEl = null, toastTimer = null;
    L.toast = function (msg, ms) {
        if (!msg) return;
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.className = 'svl-toast';
            toastEl.setAttribute('role', 'status');
            toastEl.setAttribute('aria-live', 'polite');
            document.body.appendChild(toastEl);
        }
        toastEl.textContent = msg;
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, ms || 2200);
    };

    /* ---------- 언어가 바뀌면 알려 준다 ---------- */
    L.onLang = function (fn) {
        document.addEventListener('svl:lang', function (e) { try { fn((e.detail || {}).lang); } catch (er) {} });
        window.addEventListener('storage', function (e) {
            if (e.key === 'svlLang' && e.newValue) { try { fn(e.newValue); } catch (er) {} }
        });
    };
    /* 3D 라벨은 화면 밖 캔버스에 글자를 구워 두므로, 언어를 바꾸면 한 번 새로 고쳐 다시 그린다. */
    L.langReload = function () {
        if (L._langReload) return;
        L._langReload = true;
        var base = 'ko';
        try { base = window.SVL_I18N ? window.SVL_I18N.lang() : 'ko'; } catch (e) { base = 'ko'; }
        L.onLang(function (lang) {
            /* 처음 불러올 때도 svl:lang 이 한 번 오므로, 실제로 언어가 바뀐 경우만 새로 고친다 */
            if (!lang || lang === base) return;
            base = lang;
            try { location.reload(); } catch (e) {}
        });
    };

    /* ---------- 야간 모드 ---------- */
    L.theme = function (btn, onChange) {
        if (!btn) return;
        var on = false;
        try { on = window.svlStore ? svlStore.get('svlLabDark') === '1' : false; } catch (e) {}
        function apply(first) {
            document.body.classList.toggle('dark-mode', on);
            btn.textContent = on ? '☀️' : '🌙';
            btn.title = on ? '주간 모드로 전환' : '야간 모드로 전환';
            btn.setAttribute('aria-label', btn.title);
            if (onChange && !first) onChange(on);
        }
        btn.addEventListener('click', function () {
            on = !on;
            try { if (window.svlStore) svlStore.set('svlLabDark', on ? '1' : '0'); } catch (e) {}
            apply(false);
        });
        apply(true);
        L.isDark = function () { return on; };
    };

    /* ---------- 전체화면 ---------- */
    L.fullscreen = function (btn, textEl, iconEl, onChange) {
        if (!btn) return;
        var pseudo = false;
        function sync() {
            var fs = !!(document.fullscreenElement || document.webkitFullscreenElement);
            var on = fs || pseudo;
            if (textEl) textEl.textContent = L.tr(on ? '창모드' : '전체화면');
            if (iconEl) iconEl.textContent = on ? '❐' : '⛶';
            btn.setAttribute('aria-label', L.tr(on ? '창모드로 전환' : '전체화면으로 전환'));
            btn.title = btn.getAttribute('aria-label');
            document.documentElement.classList.toggle('svl-pseudo-fs', pseudo);
            if (onChange) { try { onChange(on); } catch (e) {} }
        }
        btn.addEventListener('click', function () {
            if (document.fullscreenElement || document.webkitFullscreenElement) {
                (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
            } else if (pseudo) {
                pseudo = false; sync();
            } else {
                var el = document.documentElement;
                var req = el.requestFullscreen || el.webkitRequestFullscreen;
                if (req) {
                    try {
                        var p = req.call(el);
                        if (p && p.catch) p.catch(function () { pseudo = true; sync(); });
                    } catch (e) { pseudo = true; sync(); }
                } else { pseudo = true; sync(); }
            }
            setTimeout(sync, 120);
        });
        ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (ev) { document.addEventListener(ev, sync); });
        sync();
    };

    /* ---------- 하단 [초기화] [시점정렬] ---------- */
    L.bindResetAlign = function (resetFn, alignFn) {
        var r = L.$('btnReset'), a = L.$('btnAlign');
        if (r) r.addEventListener('click', function () { try { resetFn(); } catch (e) {} });
        if (a) a.addEventListener('click', function () { try { alignFn(); } catch (e) {} });
    };

    /* ---------- 3D 글자 라벨 ---------- */
    L.label = function (text, opt) {
        opt = opt || {};
        L.langReload();
        var s = L.tr(text);
        var fs = opt.font || 44, pad = 18;
        var c = document.createElement('canvas');
        var g = c.getContext('2d');
        var font = 'bold ' + fs + 'px SeoulNamsan, "Apple SD Gothic Neo", sans-serif';
        g.font = font;
        var w = Math.ceil(g.measureText(s).width) + pad * 2;
        c.width = Math.max(48, Math.min(1024, w));
        c.height = fs + pad * 2;
        g = c.getContext('2d');
        g.font = font;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        if (opt.bg) {
            g.fillStyle = opt.bg;
            var r = 16, W = c.width, H = c.height;
            g.beginPath();
            g.moveTo(r, 0); g.lineTo(W - r, 0); g.quadraticCurveTo(W, 0, W, r);
            g.lineTo(W, H - r); g.quadraticCurveTo(W, H, W - r, H);
            g.lineTo(r, H); g.quadraticCurveTo(0, H, 0, H - r);
            g.lineTo(0, r); g.quadraticCurveTo(0, 0, r, 0);
            g.fill();
        }
        g.fillStyle = opt.color || '#1c1c1e';
        g.fillText(s, c.width / 2, c.height / 2);
        var tex = new THREE.CanvasTexture(c);
        if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
        tex.minFilter = THREE.LinearFilter;
        var mat = new THREE.SpriteMaterial({
            map: tex, transparent: true, depthWrite: false,
            depthTest: opt.depthTest !== false, opacity: opt.opacity == null ? 1 : opt.opacity
        });
        var sp = new THREE.Sprite(mat);
        var sc = opt.scale || 1;
        sp.scale.set(c.width / c.height * sc, sc, 1);
        sp.userData.isLabel = true;
        return sp;
    };

    /* ---------- 2D 그래프 ---------- */
    function Chart(canvas) {
        this.cv = canvas;
        this.cfg = null;
    }
    Chart.prototype.set = function (cfg) {
        this.cfg = cfg;
        this.draw();
        if (!this._bound) {
            this._bound = true;
            var self = this;
            window.addEventListener('resize', function () { self.draw(); });
            L.onLang(function () { self.draw(); });
        }
    };
    Chart.prototype.draw = function () {
        var cv = this.cv, cfg = this.cfg;
        if (!cv || !cfg) return;
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        var w = cv.clientWidth || 280, h = cv.clientHeight || 150;
        if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
            cv.width = Math.round(w * dpr);
            cv.height = Math.round(h * dpr);
        }
        var g = cv.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        var dark = document.body.classList.contains('dark-mode');
        var ink = dark ? '#cbd5e1' : '#334155';
        var grid = dark ? 'rgba(255,255,255,.12)' : 'rgba(15,23,42,.09)';
        var m = { l: 38, r: 8, t: 18, b: 22 };
        var iw = Math.max(10, w - m.l - m.r), ih = Math.max(10, h - m.t - m.b);
        var xMin = cfg.xMin, xMax = cfg.xMax, yMin = cfg.yMin, yMax = cfg.yMax;
        function X(x) { return m.l + (x - xMin) / (xMax - xMin) * iw; }
        function Y(y) { return m.t + (1 - (y - yMin) / (yMax - yMin)) * ih; }
        g.font = '10px SeoulNamsan, sans-serif';
        g.textBaseline = 'middle';
        /* 눈금 */
        (cfg.yTicks || []).forEach(function (v) {
            var y = Y(v);
            g.strokeStyle = grid; g.lineWidth = 1;
            g.beginPath(); g.moveTo(m.l, y); g.lineTo(m.l + iw, y); g.stroke();
            g.fillStyle = ink; g.textAlign = 'right';
            g.fillText(String(v), m.l - 4, y);
        });
        (cfg.xTicks || []).forEach(function (v) {
            var x = X(v);
            g.strokeStyle = grid; g.beginPath(); g.moveTo(x, m.t); g.lineTo(x, m.t + ih); g.stroke();
            g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'top';
            g.fillText(String(v), x, m.t + ih + 4);
            g.textBaseline = 'middle';
        });
        /* 기준선 */
        (cfg.refs || []).forEach(function (r) {
            var y = Y(r.y);
            g.save();
            g.setLineDash([4, 3]);
            g.strokeStyle = r.color || '#94a3b8';
            g.lineWidth = 1.4;
            g.beginPath(); g.moveTo(m.l, y); g.lineTo(m.l + iw, y); g.stroke();
            g.restore();
            if (r.label) {
                g.fillStyle = r.color || '#94a3b8';
                g.textAlign = 'right'; g.textBaseline = 'bottom';
                g.fillText(L.tr(r.label), m.l + iw - 2, y - 1);
                g.textBaseline = 'middle';
            }
        });
        /* 계열 */
        (cfg.series || []).forEach(function (s) {
            var d = s.data || [];
            if (d.length < 2) return;
            g.save();
            g.strokeStyle = s.color || '#0a84ff';
            g.lineWidth = s.width || 2;
            g.lineJoin = 'round'; g.lineCap = 'round';
            if (s.dash) g.setLineDash(s.dash);
            g.beginPath();
            d.forEach(function (p, i) {
                var x = X(L.clamp(p[0], xMin, xMax)), y = Y(L.clamp(p[1], yMin, yMax));
                if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
            });
            g.stroke();
            g.restore();
        });
        /* 축 이름 */
        if (cfg.xLabel) {
            g.fillStyle = ink; g.textAlign = 'right'; g.textBaseline = 'bottom';
            g.fillText(L.tr(cfg.xLabel), w - 2, h - 1);
        }
        if (cfg.yLabel) {
            g.fillStyle = ink; g.textAlign = 'left'; g.textBaseline = 'top';
            g.font = '9.5px SeoulNamsan, sans-serif';
            g.fillText(L.tr(cfg.yLabel), 3, 2);
        }
    };
    Chart.prototype.resize = function () { this.draw(); };
    L.Chart = Chart;
    L.chart = function (canvas) { return new Chart(canvas); };

    /* 부드러운 원형 빛(스프라이트) — 사각형으로 보이지 않게 공용 텍스처를 쓴다 */
    var glowTex = null;
    L.glowTex = function () {
        if (glowTex) return glowTex;
        var c = document.createElement('canvas'); c.width = c.height = 64;
        var g = c.getContext('2d');
        var gr = g.createRadialGradient(32, 32, 1, 32, 32, 31);
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(0.35, 'rgba(255,255,255,.8)');
        gr.addColorStop(0.7, 'rgba(255,255,255,.22)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
        glowTex = new THREE.CanvasTexture(c);
        glowTex.minFilter = THREE.LinearFilter;
        return glowTex;
    };

    /* 원기둥 두 점 사이(뉴런·혈관·꽃가루관) */
    L.cylinderBetween = function (a, b, radius, mat, radialSeg) {
        var dir = new THREE.Vector3().subVectors(b, a);
        var len = dir.length();
        var geo = new THREE.CylinderGeometry(radius, radius, len, radialSeg || 10, 1, false);
        var mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(a).add(b).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        return mesh;
    };

    window.SVLLab = L;
})();
