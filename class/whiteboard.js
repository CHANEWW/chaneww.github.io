/* ============================================================
   화이트보드 — whiteboard.js
   ------------------------------------------------------------
   Excalidraw 스타일 손그림 화이트보드를 외부 라이브러리 없이 구현.
   · 요소 모델은 Excalidraw v2 JSON 과 호환되는 부분집합을 쓴다.
   · 캔버스 1장에 손그림(거칠기 0~2)·빗금/격자/단색 채우기·회전·바인딩을 직접 그린다.
   · 다중 보드 + localStorage 자동 저장, .excalidraw / PNG / SVG 내보내기.
   ============================================================ */
(function () {
    'use strict';

    var WB = window.SVLWhiteboard = { version: '20261207' };

    /* ---------------- 작은 도구 ---------------- */
    function $(id) { return document.getElementById(id); }
    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
    var idSeq = 0;
    function uid() {
        idSeq++;
        return 'wb' + Date.now().toString(36) + idSeq.toString(36) + Math.random().toString(36).slice(2, 6);
    }
    function escXml(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function escHtml(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }

    /* ---------------- DOM / 상태 ---------------- */
    var canvas, ctx, stage;
    var els = [];                 /* 그려진 요소 (배열 순서 = 겹침 순서) */
    var files = {};               /* fileId -> {id,mimeType,dataURL} */
    var selected = {};            /* id -> true */
    var view = { x: 0, y: 0, zoom: 1 };
    var ui = {
        tool: 'select', lockTool: false, theme: 'light', grid: true, snap: false,
        propsOpen: true, libOpen: false, dirty: false
    };
    var style = null;
    var draft = null;             /* 그리는 중인 도형 */
    var drag = null;              /* 현재 포인터 동작 */
    var spaceDown = false;
    var textCtx = null;           /* 글자 편집 상태 */
    var clip = null;              /* 내부 복사 버퍼 */
    var boards = [], activeId = '';
    var history = [], hIdx = -1;
    var imgCache = {};
    var laserStrokes = [];
    var renderQueued = false;
    var saveTimer = null;
    var hudTimer = null;
    var canvasW = 0, canvasH = 0, dpr = 1;
    var mcv = document.createElement('canvas');
    var mctx = mcv.getContext('2d');
    var lastPenAt = 0;
    var penDown = false;
    var touches = {};
    var pinch = null;
    var hintShown = true;
    var lastPointer = { x: 0, y: 0 };

    var LS_INDEX = 'svl_wb_index_v1';
    var LS_ACTIVE = 'svl_wb_active_v1';
    var LS_THEME = 'svl_wb_theme_v1';
    var LS_PREFIX = 'svl_wb_board_';

    var PALETTE_STROKE = ['#1e1e1e', '#e03131', '#f08c00', '#2f9e44', '#1971c2', '#7048e8', '#0c8599', '#868e96', '#ffffff'];
    var PALETTE_BG = ['transparent', '#ffc9c9', '#ffec99', '#b2f2bb', '#a5d8ff', '#d0bfff', '#99e9f2', '#e9ecef'];

    var TOOL_HINTS = {
        select: '선택: 클릭해 고르고 드래그해 옮기기',
        hand: '손바닥: 드래그해 화면 이동',
        rectangle: '사각형: 드래그해 그리기 · Shift 정사각형',
        diamond: '마름모: 드래그해 그리기 · Shift 정마름모',
        ellipse: '원: 드래그해 그리기 · Shift 정원',
        arrow: '화살표: 드래그 · 끝을 도형 가까이 두면 연결됩니다',
        line: '선: 드래그 · Shift 15° 단위',
        draw: '펜: 자유롭게 그리기',
        text: '글자: 클릭해 입력 · Esc 로 마치기',
        image: '이미지: 파일 고르기 또는 끌어다 놓기',
        eraser: '지우개: 문지르면 지워집니다',
        laser: '레이저: 잠깐 빛나는 포인터 (저장 안 됨)'
    };

    /* ---------------- 스타일 기본값 ---------------- */
    function defaultStyle() {
        return {
            strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'hachure',
            strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100,
            roundness: 3, arrowStart: 'none', arrowEnd: 'arrow',
            fontSize: 20, fontFamily: 1, textAlign: 'left'
        };
    }

    /* ---------------- 글꼴·글자 측정 ---------------- */
    function fontCss(fam) {
        if (fam === 2) return '"Helvetica Neue",Arial,"Apple SD Gothic Neo","Malgun Gothic",sans-serif';
        if (fam === 3) return 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
        return '"SeoulNamsan","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
    }
    function fontStr(el) { return (el.fontSize || 20) + 'px ' + fontCss(el.fontFamily); }
    function measureW(text, fontSize, fam) {
        mctx.font = (fontSize || 20) + 'px ' + fontCss(fam);
        return mctx.measureText(text).width;
    }
    function wrapPar(par, maxW, fontSize, fam) {
        var out = [], line = '', parts, i, word, test, chunk, c, ch;
        if (!maxW || maxW <= 0) return [par];
        parts = String(par).split(' ');
        for (i = 0; i < parts.length; i++) {
            word = parts[i] + (i < parts.length - 1 ? ' ' : '');
            test = line + word;
            if (line === '' || measureW(test, fontSize, fam) <= maxW) {
                if (measureW(test, fontSize, fam) > maxW && line === '') {
                    /* 한 단어가 폭보다 길면 글자 단위로 끊는다 (한글은 띄어쓰기가 드묾) */
                    chunk = '';
                    for (c = 0; c < word.length; c++) {
                        ch = word.charAt(c);
                        if (chunk && measureW(chunk + ch, fontSize, fam) > maxW) { out.push(chunk); chunk = ch; }
                        else chunk += ch;
                    }
                    line = chunk;
                } else line = test;
            } else {
                out.push(line.replace(/\s+$/, ''));
                line = '';
                if (measureW(word, fontSize, fam) > maxW) {
                    chunk = '';
                    for (c = 0; c < word.length; c++) {
                        ch = word.charAt(c);
                        if (chunk && measureW(chunk + ch, fontSize, fam) > maxW) { out.push(chunk); chunk = ch; }
                        else chunk += ch;
                    }
                    line = chunk;
                } else line = word;
            }
        }
        out.push(line.replace(/\s+$/, ''));
        if (!out.length) out.push('');
        return out;
    }
    function wrapText(text, maxW, fontSize, fam) {
        var paras = String(text == null ? '' : text).split('\n'), out = [], i;
        for (i = 0; i < paras.length; i++) {
            var lines = wrapPar(paras[i], maxW, fontSize, fam);
            for (var k = 0; k < lines.length; k++) out.push(lines[k]);
        }
        return out;
    }
    function measureTextEl(el, wrapW) {
        var lines = wrapText(el.text, wrapW || 0, el.fontSize, el.fontFamily);
        var maxw = 0, i;
        mctx.font = fontStr(el);
        for (i = 0; i < lines.length; i++) maxw = Math.max(maxw, mctx.measureText(lines[i]).width);
        el._lines = lines;
        el._lkey = (el.text || '') + '|' + el.fontSize + '|' + el.fontFamily + '|' + (wrapW || 0);
        el.width = wrapW ? wrapW : Math.max(14, Math.ceil(maxw) + 2);
        el.height = Math.max(el.fontSize * 1.2, lines.length * el.fontSize * (el.lineHeight || 1.25));
    }
    function textLines(el) {
        var wrapW = el.containerId ? el.width : 0;
        var key = (el.text || '') + '|' + el.fontSize + '|' + el.fontFamily + '|' + (wrapW || 0);
        if (el._lkey !== key || !el._lines) measureTextEl(el, wrapW);
        return el._lines;
    }
    function lineWidthOf(text, fontSize, fam) { return measureW(text, fontSize, fam); }

    /* ---------------- 요소 만들기·찾기 ---------------- */
    function baseEl(type, x, y, w, h) {
        var el = {
            id: uid(), type: type, x: x, y: y, width: w || 0, height: h || 0, angle: 0,
            strokeColor: style.strokeColor, backgroundColor: style.backgroundColor,
            fillStyle: style.fillStyle, strokeWidth: style.strokeWidth, strokeStyle: style.strokeStyle,
            roughness: style.roughness, opacity: style.opacity,
            seed: Math.floor(Math.random() * 2147483000) + 1,
            version: 1, versionNonce: Math.floor(Math.random() * 2147483000) + 1,
            groupIds: [], locked: false
        };
        return el;
    }
    function makeShape(type, x, y) {
        var el = baseEl(type, x, y, 0, 0);
        el.roundness = (type === 'rectangle' || type === 'diamond') ? { type: style.roundness } : null;
        return el;
    }
    function makeLinear(type, p0) {
        var el = baseEl(type, p0.x, p0.y, 0, 0);
        el.points = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
        el.lastCommittedPoint = null;
        if (type === 'arrow') {
            el.startBinding = null; el.endBinding = null;
            el.startArrowhead = style.arrowStart; el.endArrowhead = style.arrowEnd;
        }
        return el;
    }
    function makeText(x, y, text, containerId) {
        var el = baseEl('text', x, y, 0, 0);
        el.text = text || '';
        el.originalText = el.text;
        el.fontSize = style.fontSize;
        el.fontFamily = style.fontFamily;
        el.textAlign = containerId ? 'center' : style.textAlign;
        el.verticalAlign = 'top';
        el.lineHeight = 1.25;
        el.containerId = containerId || null;
        el.baseline = Math.round(el.fontSize * 0.9);
        measureTextEl(el, containerId ? 10 : 0);
        return el;
    }
    function elById(id) {
        for (var i = 0; i < els.length; i++) if (els[i].id === id) return els[i];
        return null;
    }
    function selectedEls() {
        var out = [];
        for (var i = 0; i < els.length; i++) if (selected[els[i].id]) out.push(els[i]);
        return out;
    }
    function selectionWithLabels() {
        var sel = selectedEls(), out = [], seen = {}, i, j, lb;
        for (i = 0; i < sel.length; i++) {
            if (!seen[sel[i].id]) { seen[sel[i].id] = true; out.push(sel[i]); }
        }
        for (i = 0; i < sel.length; i++) {
            if (!isContainerType(sel[i])) continue;
            lb = findLabel(sel[i]);
            if (lb && !seen[lb.id]) { seen[lb.id] = true; out.push(lb); }
        }
        return out;
    }
    function findLabel(container) {
        for (var i = 0; i < els.length; i++) if (els[i].type === 'text' && els[i].containerId === container.id) return els[i];
        return null;
    }
    function isContainerType(el) {
        return el && (el.type === 'rectangle' || el.type === 'diamond' || el.type === 'ellipse' || el.type === 'arrow');
    }

    /* ---------------- 좌표·기하 ---------------- */
    function centerOf(el) { return { x: el.x + el.width / 2, y: el.y + el.height / 2 }; }
    function rotP(px, py, a) {
        var c = Math.cos(a), s = Math.sin(a);
        return { x: px * c - py * s, y: px * s + py * c };
    }
    /* 요소 로컬(좌상단 기준) → 월드 (회전 포함) */
    function l2w(el, px, py) {
        var c = centerOf(el), r = rotP(el.x + px - c.x, el.y + py - c.y, el.angle || 0);
        return { x: c.x + r.x, y: c.y + r.y };
    }
    /* 월드 → 요소 중심 기준 로컬 (회전 제거) */
    function w2c(el, x, y) {
        var c = centerOf(el), r = rotP(x - c.x, y - c.y, -(el.angle || 0));
        return { x: r.x, y: r.y };
    }
    function rawP(el, px, py) { return { x: el.x + px, y: el.y + py }; }
    function cornersOf(el) {
        var hw = el.width / 2, hh = el.height / 2;
        return [l2w(el, 0, 0), l2w(el, el.width, 0), l2w(el, el.width, el.height), l2w(el, 0, el.height)];
    }
    function boundsOf(list) {
        if (!list || !list.length) return null;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, i, j, pts;
        for (i = 0; i < list.length; i++) {
            var el = list[i];
            if (el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw') {
                pts = [];
                for (j = 0; j < el.points.length; j++) pts.push(l2w(el, el.points[j].x, el.points[j].y));
            } else pts = cornersOf(el);
            for (j = 0; j < pts.length; j++) {
                if (pts[j].x < minX) minX = pts[j].x;
                if (pts[j].y < minY) minY = pts[j].y;
                if (pts[j].x > maxX) maxX = pts[j].x;
                if (pts[j].y > maxY) maxY = pts[j].y;
            }
        }
        return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
    }
    function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }
    function segDist(px, py, x1, y1, x2, y2) {
        var dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
        if (l2 === 0) return Math.sqrt(dist2(px, py, x1, y1));
        var t = clamp(((px - x1) * dx + (py - y1) * dy) / l2, 0, 1);
        return Math.sqrt(dist2(px, py, x1 + t * dx, y1 + t * dy));
    }
    function hitPolyline(el, x, y, tol) {
        var pts = [], i;
        for (i = 0; i < el.points.length; i++) pts.push(l2w(el, el.points[i].x, el.points[i].y));
        if (pts.length === 1) return Math.sqrt(dist2(x, y, pts[0].x, pts[0].y)) <= tol + el.strokeWidth;
        for (i = 1; i < pts.length; i++) {
            if (segDist(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= tol + el.strokeWidth / 2 + 2) return true;
        }
        return false;
    }
    function hitEl(el, x, y, tol) {
        if (!el || el.locked) return false;
        if (el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw') return hitPolyline(el, x, y, tol);
        var p = w2c(el, x, y), hw = el.width / 2 + tol, hh = el.height / 2 + tol, ax, ay;
        if (hw <= 0 || hh <= 0) return false;
        if (el.type === 'ellipse') return (p.x * p.x) / (hw * hw) + (p.y * p.y) / (hh * hh) <= 1;
        if (el.type === 'diamond') {
            ax = Math.abs(p.x) / hw; ay = Math.abs(p.y) / hh;
            return ax + ay <= 1;
        }
        return Math.abs(p.x) <= hw && Math.abs(p.y) <= hh;
    }
    function hitTest(x, y, tol, excludeId) {
        tol = tol || 6 / view.zoom;
        for (var i = els.length - 1; i >= 0; i--) {
            if (excludeId && els[i].id === excludeId) continue;
            if (hitEl(els[i], x, y, tol)) return els[i];
        }
        return null;
    }
    function normLine(el) {
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, i, p;
        for (i = 0; i < el.points.length; i++) {
            p = el.points[i];
            if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
        }
        el.x += minX; el.y += minY;
        for (i = 0; i < el.points.length; i++) { el.points[i].x -= minX; el.points[i].y -= minY; }
        el.width = maxX - minX; el.height = maxY - minY;
    }
    function setArrowEnds(a, p0, p1) {
        a.x = p0.x; a.y = p0.y;
        a.points = [{ x: 0, y: 0 }, { x: p1.x - p0.x, y: p1.y - p0.y }];
        a.width = Math.abs(p1.x - p0.x); a.height = Math.abs(p1.y - p0.y);
        normLine(a);
    }
    function edgePoint(el, toward) {
        var c = centerOf(el), dx = toward.x - c.x, dy = toward.y - c.y;
        if (dx === 0 && dy === 0) return c;
        var l = rotP(dx, dy, -(el.angle || 0));
        var hw = el.width / 2, hh = el.height / 2, t = 1;
        if (el.type === 'ellipse') {
            t = 1 / Math.sqrt((l.x * l.x) / (hw * hw || 1) + (l.y * l.y) / (hh * hh || 1));
        } else if (el.type === 'diamond') {
            t = 1 / ((Math.abs(l.x) / (hw || 1)) + (Math.abs(l.y) / (hh || 1)));
        } else {
            var tx = hw / (Math.abs(l.x) || 1e-6), ty = hh / (Math.abs(l.y) || 1e-6);
            t = Math.min(tx, ty);
        }
        var p = rotP(l.x * t, l.y * t, el.angle || 0);
        return { x: c.x + p.x, y: c.y + p.y };
    }

    /* ---------------- 손그림 난수 ---------------- */
    function rng(seed) {
        var s = (seed >>> 0) || 1;
        return function () {
            s = (s * 1664525 + 1013904223) >>> 0;
            return s / 4294967296;
        };
    }
    function roughAmp(el) {
        return [0, 1.35, 2.7][el.roughness == null ? 1 : el.roughness] * (1 + Math.max(0, el.strokeWidth - 1) * 0.12);
    }
    function inkColor(c) {
        if (ui.theme === 'dark' && (c === '#1e1e1e' || c === '#000000' || c === '#000')) return '#e9ecef';
        return c;
    }
    function cornerRadius(el) {
        if (!el.roundness || el.roundness.type === 0) return 0;
        return Math.min(el.width, el.height) * 0.16;
    }

    /* 사각형·마름모의 로컬 외곽 점 (왼쪽 위 기준) */
    function addEdge(out, x1, y1, x2, y2, n) {
        for (var i = (out.length ? 1 : 0); i <= n; i++) out.push({ x: x1 + (x2 - x1) * i / n, y: y1 + (y2 - y1) * i / n });
    }
    function addArc(out, cx, cy, r, a0, a1, n) {
        for (var i = (out.length ? 1 : 0); i <= n; i++) {
            var a = a0 + (a1 - a0) * i / n;
            out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
        }
    }
    function rectOutlineLocal(w, h, r) {
        var out = [];
        if (!w || !h) return [{ x: 0, y: 0 }, { x: w, y: h }];
        r = Math.min(r || 0, w / 2, h / 2);
        if (r < 1) {
            addEdge(out, 0, 0, w, 0, 4); addEdge(out, w, 0, w, h, 4);
            addEdge(out, w, h, 0, h, 4); addEdge(out, 0, h, 0, 0, 4);
            return out;
        }
        addEdge(out, r, 0, w - r, 0, 3);
        addArc(out, w - r, r, r, -Math.PI / 2, 0, 4);
        addEdge(out, w, r, w, h - r, 3);
        addArc(out, w - r, h - r, r, 0, Math.PI / 2, 4);
        addEdge(out, w - r, h, r, h, 3);
        addArc(out, r, h - r, r, Math.PI / 2, Math.PI, 4);
        addEdge(out, 0, h - r, 0, r, 3);
        addArc(out, r, r, r, Math.PI, Math.PI * 1.5, 4);
        return out;
    }
    function qbez(p0, p1, p2, t) {
        var u = 1 - t;
        return { x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y };
    }
    function roundPolyPoint(corners, r) {
        var out = [], n = corners.length, i, k;
        for (i = 0; i < n; i++) {
            var cur = corners[i], prev = corners[(i - 1 + n) % n], next = corners[(i + 1) % n];
            var v1x = prev.x - cur.x, v1y = prev.y - cur.y, l1 = Math.sqrt(v1x * v1x + v1y * v1y) || 1;
            var v2x = next.x - cur.x, v2y = next.y - cur.y, l2 = Math.sqrt(v2x * v2x + v2y * v2y) || 1;
            var rr = Math.min(r, l1 / 2, l2 / 2);
            var p1 = { x: cur.x + v1x / l1 * rr, y: cur.y + v1y / l1 * rr };
            var p2 = { x: cur.x + v2x / l2 * rr, y: cur.y + v2y / l2 * rr };
            out.push(p1);
            for (k = 1; k <= 4; k++) out.push(qbez(p1, cur, p2, k / 4));
        }
        return out;
    }
    function outlineLocal(el) {
        var w = el.width, h = el.height, i, out = [], t;
        if (el.type === 'ellipse') {
            for (i = 0; i < 44; i++) {
                t = i / 44 * Math.PI * 2;
                out.push({ x: w / 2 + Math.cos(t) * w / 2, y: h / 2 + Math.sin(t) * h / 2 });
            }
            return out;
        }
        if (el.type === 'diamond') {
            var corners = [{ x: w / 2, y: 0 }, { x: w, y: h / 2 }, { x: w / 2, y: h }, { x: 0, y: h / 2 }];
            return roundPolyPoint(corners, cornerRadius(el));
        }
        return rectOutlineLocal(w, h, cornerRadius(el));
    }
    function outlinePts(el) {
        var local = outlineLocal(el), out = [], i;
        for (i = 0; i < local.length; i++) out.push(rawP(el, local[i].x, local[i].y));
        return out;
    }
    function pointsToWorld(el) {
        var out = [], i;
        for (i = 0; i < el.points.length; i++) out.push(l2w(el, el.points[i].x, el.points[i].y));
        return out;
    }

    /* ---------------- 캔버스 경로 ---------------- */
    function tracePath(g, el) {
        var x = el.x, y = el.y, w = el.width, h = el.height, r = cornerRadius(el), i;
        g.beginPath();
        if (el.type === 'rectangle') {
            if (w <= 0 || h <= 0) return;
            r = Math.min(r, w / 2, h / 2);
            if (r < 1) { g.rect(x, y, w, h); return; }
            g.moveTo(x + r, y);
            g.arcTo(x + w, y, x + w, y + h, r);
            g.arcTo(x + w, y + h, x, y + h, r);
            g.arcTo(x, y + h, x, y, r);
            g.arcTo(x, y, x + w, y, r);
            g.closePath();
        } else if (el.type === 'ellipse') {
            if (w <= 0 || h <= 0) return;
            g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        } else if (el.type === 'diamond') {
            var pts = outlineLocal(el);
            for (i = 0; i < pts.length; i++) {
                if (i === 0) g.moveTo(x + pts[i].x, y + pts[i].y);
                else g.lineTo(x + pts[i].x, y + pts[i].y);
            }
            g.closePath();
        } else if (el.points) {
            for (i = 0; i < el.points.length; i++) {
                var p = rawP(el, el.points[i].x, el.points[i].y);
                if (i === 0) g.moveTo(p.x, p.y);
                else g.lineTo(p.x, p.y);
            }
        }
    }
    function smoothPath(g, pts, closed) {
        if (!pts.length) return;
        var i, mx, my;
        g.moveTo(pts[0].x, pts[0].y);
        if (pts.length === 2) { g.lineTo(pts[1].x, pts[1].y); return; }
        for (i = 1; i < pts.length - 1; i++) {
            mx = (pts[i].x + pts[i + 1].x) / 2;
            my = (pts[i].y + pts[i + 1].y) / 2;
            g.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        g.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        if (closed) g.closePath();
    }
    function setDash(g, el) {
        if (el.strokeStyle === 'dashed') g.setLineDash([el.strokeWidth * 4 + 4, el.strokeWidth * 2.5 + 5]);
        else if (el.strokeStyle === 'dotted') { g.setLineDash([1.5, el.strokeWidth * 2 + 4]); g.lineCap = 'round'; }
        else g.setLineDash([]);
    }
    function applyRot(g, el) {
        if (!el.angle) return;
        var c = centerOf(el);
        g.translate(c.x, c.y); g.rotate(el.angle); g.translate(-c.x, -c.y);
    }

    /* ---------------- 채우기 ---------------- */
    function hasFill(el) {
        return (el.type === 'rectangle' || el.type === 'diamond' || el.type === 'ellipse') &&
            el.backgroundColor && el.backgroundColor !== 'transparent';
    }
    function hatchLines(g, el, color, angle, spacing, seed) {
        var x = el.x, y = el.y, w = el.width, h = el.height;
        var cx = x + w / 2, cy = y + h / 2;
        var diag = Math.sqrt(w * w + h * h) / 2 + spacing * 2;
        var ux = Math.cos(angle), uy = Math.sin(angle), nx = -uy, ny = ux;
        var rand = rng(seed);
        var step = spacing;
        g.strokeStyle = color;
        g.lineWidth = Math.max(0.8, el.strokeWidth * 0.85);
        for (var t = -diag; t <= diag; t += step) {
            var ox = cx + nx * t, oy = cy + ny * t;
            var x1 = ox - ux * diag, y1 = oy - uy * diag;
            var x2 = ox + ux * diag, y2 = oy + uy * diag;
            g.beginPath();
            if (el.roughness > 0) {
                var a = roughAmp(el) * 0.8;
                var mx = (x1 + x2) / 2 + (rand() - 0.5) * a * 3;
                var my = (y1 + y2) / 2 + (rand() - 0.5) * a * 3;
                g.moveTo(x1 + (rand() - 0.5) * a, y1 + (rand() - 0.5) * a);
                g.quadraticCurveTo(mx, my, x2 + (rand() - 0.5) * a, y2 + (rand() - 0.5) * a);
            } else {
                g.moveTo(x1, y1); g.lineTo(x2, y2);
            }
            g.stroke();
        }
    }
    function drawFill(g, el) {
        if (!hasFill(el)) return;
        g.save();
        g.fillStyle = el.backgroundColor;
        if (el.fillStyle === 'solid') {
            tracePath(g, el);
            g.fill();
            g.restore();
            return;
        }
        tracePath(g, el);
        g.clip();
        g.setLineDash([]);
        var spacing = Math.max(4, 5 + el.strokeWidth * 3.2 + (el.roughness ? 1.4 : 0));
        if (el.fillStyle === 'cross-hatch') {
            hatchLines(g, el, el.backgroundColor, Math.PI / 4, spacing, el.seed + 31);
            hatchLines(g, el, el.backgroundColor, -Math.PI / 4, spacing, el.seed + 57);
        } else {
            hatchLines(g, el, el.backgroundColor, -Math.PI / 5, spacing, el.seed + 11);
        }
        g.restore();
    }

    /* ---------------- 선·화살표 ---------------- */
    function roughOutline(g, el, pts, closed) {
        if (!pts.length) return;
        var amp = roughAmp(el), passes = el.roughness >= 2 ? 3 : 2, pass, i, jp, j;
        for (pass = 0; pass < passes; pass++) {
            var rand = rng(el.seed + pass * 977);
            jp = [];
            for (i = 0; i < pts.length; i++) {
                var k = amp * (pass === 0 ? 1 : 0.62);
                jp.push({ x: pts[i].x + (rand() - 0.5) * k, y: pts[i].y + (rand() - 0.5) * k });
            }
            g.beginPath();
            smoothPath(g, jp, closed);
            g.stroke();
        }
    }
    function drawArrowhead(g, tip, from, type, color, lw) {
        if (!type || type === 'none') return;
        var dx = tip.x - from.x, dy = tip.y - from.y, l = Math.sqrt(dx * dx + dy * dy) || 1;
        dx /= l; dy /= l;
        var size = 9 + lw * 2.6;
        g.save();
        g.setLineDash([]);
        g.strokeStyle = color; g.fillStyle = color;
        g.lineWidth = Math.max(1, lw);
        if (type === 'triangle') {
            g.beginPath();
            g.moveTo(tip.x, tip.y);
            g.lineTo(tip.x - dx * size - dy * size * 0.5, tip.y - dy * size + dx * size * 0.5);
            g.lineTo(tip.x - dx * size + dy * size * 0.5, tip.y - dy * size - dx * size * 0.5);
            g.closePath();
            g.fill();
        } else if (type === 'arrow') {
            g.beginPath();
            g.moveTo(tip.x - dx * size - dy * size * 0.55, tip.y - dy * size + dx * size * 0.55);
            g.lineTo(tip.x, tip.y);
            g.lineTo(tip.x - dx * size + dy * size * 0.55, tip.y - dy * size - dx * size * 0.55);
            g.stroke();
        } else if (type === 'bar') {
            g.beginPath();
            g.moveTo(tip.x - dy * size * 0.6, tip.y + dx * size * 0.6);
            g.lineTo(tip.x + dy * size * 0.6, tip.y - dx * size * 0.6);
            g.stroke();
        } else if (type === 'dot') {
            g.beginPath();
            g.arc(tip.x, tip.y, Math.max(2.5, lw * 1.7), 0, Math.PI * 2);
            g.fill();
        }
        g.restore();
    }
    function drawLinear(g, el) {
        var pts = pointsToWorld(el), i;
        g.strokeStyle = inkColor(el.strokeColor);
        g.lineWidth = el.strokeWidth;
        setDash(g, el);
        g.beginPath();
        if (el.roughness > 0) {
            var amp = roughAmp(el) * 0.55;
            var rand = rng(el.seed);
            var jp = [];
            for (i = 0; i < pts.length; i++) jp.push({ x: pts[i].x + (rand() - 0.5) * amp, y: pts[i].y + (rand() - 0.5) * amp });
            smoothPath(g, jp, false);
        } else if (el.type === 'freedraw' && pts.length > 2) {
            smoothPath(g, pts, false);
        } else {
            for (i = 0; i < pts.length; i++) {
                if (i === 0) g.moveTo(pts[i].x, pts[i].y);
                else g.lineTo(pts[i].x, pts[i].y);
            }
        }
        g.stroke();
        if (el.type === 'arrow') {
            if (el.startArrowhead && el.startArrowhead !== 'none' && pts.length > 1) {
                drawArrowhead(g, pts[0], pts[1], el.startArrowhead, inkColor(el.strokeColor), el.strokeWidth);
            }
            if (el.endArrowhead && el.endArrowhead !== 'none' && pts.length > 1) {
                drawArrowhead(g, pts[pts.length - 1], pts[pts.length - 2], el.endArrowhead, inkColor(el.strokeColor), el.strokeWidth);
            }
        }
    }
    function drawFree(g, el) {
        var pts = pointsToWorld(el);
        g.strokeStyle = inkColor(el.strokeColor);
        g.lineWidth = el.strokeWidth;
        g.lineCap = 'round'; g.lineJoin = 'round';
        g.setLineDash([]);
        g.beginPath();
        if (pts.length < 2) {
            g.arc(pts[0].x, pts[0].y, el.strokeWidth / 2, 0, Math.PI * 2);
            g.fillStyle = inkColor(el.strokeColor);
            g.fill();
            return;
        }
        smoothPath(g, pts, false);
        g.stroke();
    }

    /* ---------------- 글자·이미지 ---------------- */
    function drawText(g, el) {
        var lines = textLines(el), lh = el.fontSize * (el.lineHeight || 1.25);
        g.fillStyle = inkColor(el.strokeColor);
        g.font = fontStr(el);
        g.textBaseline = 'top';
        for (var i = 0; i < lines.length; i++) {
            var lw = measureW(lines[i], el.fontSize, el.fontFamily);
            var x = el.x;
            if (el.textAlign === 'center') x = el.x + (el.width - lw) / 2;
            else if (el.textAlign === 'right') x = el.x + el.width - lw;
            g.fillText(lines[i], x, el.y + i * lh);
        }
    }
    function imgOf(el) {
        var f = files[el.fileId];
        if (!f) return null;
        var im = imgCache[el.fileId];
        if (!im) {
            im = new Image();
            im.onload = function () { queueRender(); };
            im.src = f.dataURL;
            imgCache[el.fileId] = im;
            return null;
        }
        return im.complete && im.naturalWidth ? im : null;
    }
    function drawImage(g, el) {
        var im = imgOf(el);
        if (!im) {
            g.strokeStyle = 'rgba(120,130,140,.5)';
            g.setLineDash([6, 5]);
            g.strokeRect(el.x, el.y, el.width, el.height);
            g.setLineDash([]);
            return;
        }
        try { g.drawImage(im, el.x, el.y, el.width, el.height); } catch (e) {}
    }

    /* ---------------- 요소 그리기 ---------------- */
    function drawEl(g, el) {
        var alpha = (el.opacity == null ? 100 : el.opacity) / 100;
        g.save();
        g.globalAlpha = alpha;
        g.lineJoin = 'round'; g.lineCap = 'round';
        applyRot(g, el);
        if (el.type === 'text' && textCtx && textCtx.el === el) { g.restore(); return; }
        if (el.type === 'text') {
            drawText(g, el);
        } else if (el.type === 'image') {
            drawImage(g, el);
        } else if (el.type === 'freedraw') {
            drawFree(g, el);
        } else if (el.type === 'line' || el.type === 'arrow') {
            drawLinear(g, el);
        } else {
            if (hasFill(el)) drawFill(g, el);
            g.strokeStyle = inkColor(el.strokeColor);
            g.lineWidth = el.strokeWidth;
            setDash(g, el);
            if (el.roughness > 0) {
                roughOutline(g, el, outlinePts(el), true);
            } else {
                tracePath(g, el);
                g.stroke();
            }
        }
        g.restore();
    }

    /* ---------------- 화면 그리기 ---------------- */
    function queueRender() {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(function () { renderQueued = false; render(); });
    }
    function resizeCanvas() {
        var w = stage.clientWidth, h = stage.clientHeight;
        dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        if (canvasW === w && canvasH === h && canvas.width === Math.round(w * dpr)) return;
        canvasW = w; canvasH = h;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        queueRender();
    }
    function drawGridScreen() {
        var step = 20 * view.zoom;
        while (step < 9) step *= 5;
        var startX = ((view.x % step) + step) % step;
        var startY = ((view.y % step) + step) % step;
        var x, y;
        ctx.fillStyle = ui.theme === 'dark' ? 'rgba(140,175,190,.20)' : 'rgba(120,140,145,.24)';
        for (x = startX; x < canvasW; x += step) {
            for (y = startY; y < canvasH; y += step) {
                ctx.fillRect(Math.round(x) - 0.5, Math.round(y) - 0.5, 1.1, 1.1);
            }
        }
    }
    function drawLaser(g) {
        var now = Date.now(), i, k;
        for (i = laserStrokes.length - 1; i >= 0; i--) {
            if (now - laserStrokes[i].t0 > 1300) laserStrokes.splice(i, 1);
        }
        for (i = 0; i < laserStrokes.length; i++) {
            var s = laserStrokes[i], pts = s.pts;
            if (pts.length < 2) continue;
            var age = (now - s.t0) / 1300;
            g.strokeStyle = s.color;
            g.globalAlpha = clamp(1 - age, 0, 1) * 0.9;
            g.lineWidth = 3 / view.zoom;
            g.lineCap = 'round'; g.lineJoin = 'round';
            g.beginPath();
            for (k = 0; k < pts.length; k++) {
                if (k === 0) g.moveTo(pts[k].x, pts[k].y);
                else g.lineTo(pts[k].x, pts[k].y);
            }
            g.stroke();
        }
        g.globalAlpha = 1;
    }
    function render() {
        if (!ctx) return;
        var i;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, canvasW, canvasH);
        ctx.fillStyle = ui.theme === 'dark' ? '#121b20' : '#ffffff';
        ctx.fillRect(0, 0, canvasW, canvasH);
        if (ui.grid) drawGridScreen();
        ctx.save();
        ctx.translate(view.x, view.y);
        ctx.scale(view.zoom, view.zoom);
        for (i = 0; i < els.length; i++) drawEl(ctx, els[i]);
        if (draft) drawEl(ctx, draft);
        if (drag && drag.mode === 'band') {
            var sx = Math.min(drag.x0, drag.x1), sy = Math.min(drag.y0, drag.y1);
            ctx.fillStyle = 'rgba(76,141,246,.10)';
            ctx.strokeStyle = 'rgba(76,141,246,.85)';
            ctx.lineWidth = 1 / view.zoom;
            ctx.setLineDash([6 / view.zoom, 4 / view.zoom]);
            ctx.fillRect(sx, sy, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
            ctx.strokeRect(sx, sy, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
            ctx.setLineDash([]);
        }
        drawLaser(ctx);
        if (drag && drag.mode === 'create' && drag.candidate) {
            var cb = boundsOf([drag.candidate]);
            if (cb) {
                ctx.strokeStyle = 'rgba(76,141,246,.8)';
                ctx.lineWidth = 2 / view.zoom;
                ctx.strokeRect(cb.minX - 4 / view.zoom, cb.minY - 4 / view.zoom,
                    cb.maxX - cb.minX + 8 / view.zoom, cb.maxY - cb.minY + 8 / view.zoom);
            }
        }
        ctx.restore();
        drawSelectionUI();
        updateHud();
    }

    /* ---------------- 선택 상자·핸들 ---------------- */
    var HANDLE_DEFS = [
        { name: 'nw', x: -1, y: -1 }, { name: 'n', x: 0, y: -1 }, { name: 'ne', x: 1, y: -1 },
        { name: 'e', x: 1, y: 0 }, { name: 'se', x: 1, y: 1 }, { name: 's', x: 0, y: 1 },
        { name: 'sw', x: -1, y: 1 }, { name: 'w', x: -1, y: 0 }
    ];
    function frameOf() {
        var sel = selectedEls();
        if (!sel.length) return null;
        if (sel.length === 1) {
            var el = sel[0];
            return {
                cx: el.x + el.width / 2, cy: el.y + el.height / 2,
                w: el.width, h: el.height, angle: el.angle || 0, sel: sel, single: el
            };
        }
        var b = boundsOf(sel);
        return {
            cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2,
            w: b.maxX - b.minX, h: b.maxY - b.minY, angle: 0, sel: sel, single: null
        };
    }
    function framePoint(f, lx, ly) {
        var r = rotP(lx, ly, f.angle);
        return { x: f.cx + r.x, y: f.cy + r.y };
    }
    function s2s(p) { return { x: p.x * view.zoom + view.x, y: p.y * view.zoom + view.y }; }
    function frameHandles(f) {
        var out = [];
        for (var i = 0; i < HANDLE_DEFS.length; i++) {
            var d = HANDLE_DEFS[i];
            var p = framePoint(f, d.x * f.w / 2, d.y * f.h / 2);
            var s = s2s(p);
            out.push({ name: d.name, wx: p.x, wy: p.y, sx: s.x, sy: s.y, dx: d.x, dy: d.y });
        }
        return out;
    }
    function rotateHandle(f) {
        var top = framePoint(f, 0, -f.h / 2);
        var s = s2s(top);
        var off = rotP(0, -26, f.angle);
        return { wx: top.x + off.x, wy: top.y + off.y, sx: s.x + off.x, sy: s.y + off.y };
    }
    function endpointHandles(el) {
        var out = [], pts = pointsToWorld(el);
        for (var i = 0; i < pts.length; i++) {
            var s = s2s(pts[i]);
            out.push({ index: i, wx: pts[i].x, wy: pts[i].y, sx: s.x, sy: s.y });
        }
        return out;
    }
    function drawSelectionUI() {
        var f = frameOf();
        if (!f) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        var corners = [], i;
        var cs = [framePoint(f, -f.w / 2, -f.h / 2), framePoint(f, f.w / 2, -f.h / 2),
                  framePoint(f, f.w / 2, f.h / 2), framePoint(f, -f.w / 2, f.h / 2)];
        for (i = 0; i < 4; i++) corners.push(s2s(cs[i]));
        ctx.save();
        ctx.strokeStyle = 'rgba(76,141,246,.9)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (i = 0; i < 4; i++) {
            if (i === 0) ctx.moveTo(corners[i].x, corners[i].y);
            else ctx.lineTo(corners[i].x, corners[i].y);
        }
        ctx.closePath();
        ctx.stroke();

        /* 여러 개를 골랐으면 각 요소의 윤곽도 옅게 보여 준다 */
        if (f.sel.length > 1) {
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = 'rgba(76,141,246,.45)';
            for (i = 0; i < f.sel.length; i++) {
                var c4 = cornersOf(f.sel[i]);
                ctx.beginPath();
                for (var j = 0; j < 4; j++) {
                    var sp = s2s(c4[j]);
                    if (j === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
                }
                ctx.closePath();
                ctx.stroke();
            }
            ctx.setLineDash([]);
        }

        if (ui.tool !== 'select' || (textCtx && textCtx.el)) { ctx.restore(); return; }
        var locked = f.sel.length && f.sel[0].locked;

        /* 회전 핸들 */
        if (!locked && f.sel.length === 1) {
            var rh = rotateHandle(f);
            ctx.beginPath(); ctx.moveTo((corners[0].x + corners[1].x) / 2, (corners[0].y + corners[1].y) / 2);
            ctx.lineTo(rh.sx, rh.sy); ctx.stroke();
            ctx.beginPath(); ctx.arc(rh.sx, rh.sy, 6, 0, Math.PI * 2);
            ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#4c8df6'; ctx.stroke();
        }
        /* 크기 조절 핸들 (선·화살표는 끝점으로 조절) */
        if (!locked && !(f.sel.length === 1 && (f.sel[0].type === 'line' || f.sel[0].type === 'arrow'))) {
            var hs = frameHandles(f);
            for (i = 0; i < hs.length; i++) {
                ctx.fillStyle = '#fff';
                ctx.strokeStyle = '#4c8df6';
                ctx.lineWidth = 1.4;
                ctx.fillRect(hs[i].sx - 4, hs[i].sy - 4, 8, 8);
                ctx.strokeRect(hs[i].sx - 4, hs[i].sy - 4, 8, 8);
            }
        }
        /* 선·화살표 끝점 */
        if (f.sel.length === 1 && (f.sel[0].type === 'line' || f.sel[0].type === 'arrow') && !locked) {
            var eps = endpointHandles(f.sel[0]);
            for (i = 0; i < eps.length; i++) {
                ctx.beginPath(); ctx.arc(eps[i].sx, eps[i].sy, 4.5, 0, Math.PI * 2);
                ctx.fillStyle = '#4c8df6'; ctx.fill();
                ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
            }
        }
        ctx.restore();
    }

    /* ============================================================
       선택·조작
       ============================================================ */
    function screenPt(e) {
        var r = canvas.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function worldPt(e) {
        var s = screenPt(e);
        return { x: (s.x - view.x) / view.zoom, y: (s.y - view.y) / view.zoom };
    }
    function updateHud() {
        var zl = $('zoomLabel');
        if (zl) zl.textContent = Math.round(view.zoom * 100) + '%';
        var info = $('stInfo');
        if (info) info.textContent = '요소 ' + els.length + ' · ' + Math.round(view.zoom * 100) + '%';
        var ub = $('undoBtn'), rb = $('redoBtn');
        if (ub) ub.style.opacity = hIdx > 0 ? '1' : '.35';
        if (rb) rb.style.opacity = (hIdx >= 0 && hIdx < history.length - 1) ? '1' : '.35';
    }
    function setHint(text) {
        var el = $('stHint');
        if (el) el.textContent = text;
    }
    function updateHint() { setHint(TOOL_HINTS[ui.tool] || TOOL_HINTS.select); }
    function hideHint() {
        if (!hintShown) return;
        hintShown = false;
        var h = $('canvasHint');
        if (h) h.classList.add('gone');
    }

    /* ---------------- 선택 ---------------- */
    function groupMembers(el) {
        var out = [el], gid = el.groupIds && el.groupIds[el.groupIds.length - 1];
        if (!gid) return out;
        for (var i = 0; i < els.length; i++) {
            var o = els[i];
            if (o !== el && o.groupIds && o.groupIds.indexOf(gid) >= 0) out.push(o);
        }
        return out;
    }
    function selectOnly(el) {
        selected = {};
        var list = groupMembers(el);
        for (var i = 0; i < list.length; i++) selected[list[i].id] = true;
        afterSelection();
    }
    function toggleSel(el) {
        var list = groupMembers(el);
        var on = !selected[el.id];
        for (var i = 0; i < list.length; i++) {
            if (on) selected[list[i].id] = true; else delete selected[list[i].id];
        }
        afterSelection();
    }
    function setSelectionIds(ids) {
        selected = {};
        for (var i = 0; i < ids.length; i++) selected[ids[i]] = true;
        afterSelection();
    }
    function clearSel() {
        if (!selectedEls().length) return;
        selected = {};
        afterSelection();
    }
    function selectAll() {
        selected = {};
        for (var i = 0; i < els.length; i++) if (!els[i].locked) selected[els[i].id] = true;
        afterSelection();
    }
    function afterSelection() {
        syncPanel();
        queueRender();
    }
    function pruneSelection() {
        var any = false;
        for (var k in selected) {
            if (!elById(k)) { delete selected[k]; }
            else any = true;
        }
        return any;
    }

    /* ---------------- 핸들 판정 ---------------- */
    function handleAt(sx, sy) {
        var f = frameOf();
        if (!f || ui.tool !== 'select' || !f.sel.length) return null;
        if (f.sel[0].locked) return null;
        if (f.sel.length === 1) {
            var rh = rotateHandle(f);
            if (dist2(sx, sy, rh.sx, rh.sy) <= 121) return { kind: 'rotate' };
            if (f.sel[0].type === 'line' || f.sel[0].type === 'arrow') {
                var eps = endpointHandles(f.sel[0]);
                for (var i = 0; i < eps.length; i++) {
                    if (dist2(sx, sy, eps[i].sx, eps[i].sy) <= 100) return { kind: 'endpoint', index: eps[i].index };
                }
            }
        }
        if (f.sel.length === 1 && (f.sel[0].type === 'line' || f.sel[0].type === 'arrow')) return null;
        var hs = frameHandles(f);
        for (var k = 0; k < hs.length; k++) {
            if (Math.abs(sx - hs[k].sx) <= 7 && Math.abs(sy - hs[k].sy) <= 7) {
                return { kind: 'resize', name: hs[k].name, dx: hs[k].dx, dy: hs[k].dy };
            }
        }
        return null;
    }

    /* ---------------- 도구 ---------------- */
    function setTool(t) {
        if (t === 'image') { $('imgInput').click(); return; }
        ui.tool = t;
        stage.setAttribute('data-tool', t);
        var btns = document.querySelectorAll('#toolbar .tb[data-tool]');
        for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-tool') === t);
        updateHint();
        syncPanel();
        queueRender();
    }
    function finishTool() {
        if (!ui.lockTool) setTool('select');
    }

    /* ---------------- 포인터 ---------------- */
    var pointers = {};
    function touchArr() {
        var a = [];
        for (var k in pointers) if (pointers[k].touch) a.push(pointers[k]);
        return a;
    }
    function beginPinch() {
        var t = touchArr();
        if (t.length < 2) return;
        var mid = { x: (t[0].sx + t[1].sx) / 2, y: (t[0].sy + t[1].sy) / 2 };
        var d = Math.sqrt(dist2(t[0].sx, t[0].sy, t[1].sx, t[1].sy)) || 1;
        pinch = {
            dist: d, zoom: view.zoom, mid: mid,
            world: { x: (mid.x - view.x) / view.zoom, y: (mid.y - view.y) / view.zoom }
        };
        drag = null; draft = null;
    }
    function onDown(e) {
        if (e.button === 2) return;
        if (e.pointerType === 'pen') { penDown = true; lastPenAt = Date.now(); }
        if (e.pointerType === 'touch' && (penDown || Date.now() - lastPenAt < 700)) return;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
        var sp = screenPt(e), wp = worldPt(e);
        pointers[e.pointerId] = { sx: sp.x, sy: sp.y, touch: e.pointerType === 'touch' };
        if (e.pointerType === 'touch' && touchArr().length === 2) { beginPinch(); return; }
        if (pinch) return;

        hideHint();
        if (textCtx) commitText();
        lastPointer = wp;

        if (e.button === 1 || spaceDown || ui.tool === 'hand') {
            drag = { mode: 'pan', pid: e.pointerId, sx: sp.x, sy: sp.y, vx: view.x, vy: view.y };
            stage.classList.add('panning');
            return;
        }
        if (ui.tool === 'eraser') {
            drag = { mode: 'erase', pid: e.pointerId, changed: false };
            eraseAt(wp);
            return;
        }
        if (ui.tool === 'laser') {
            drag = { mode: 'laser', pid: e.pointerId };
            startLaser(wp);
            return;
        }
        if (ui.tool === 'text') {
            var th = hitTest(wp.x, wp.y);
            if (th) {
                if (th.type === 'text') { selectOnly(th); openEditor(th, false); }
                else if (isContainerType(th)) { selectOnly(th); openEditor(th, false); }
                else createTextAt(wp);
            } else createTextAt(wp);
            return;
        }
        if (ui.tool === 'select') {
            var h = handleAt(sp.x, sp.y);
            if (h) {
                if (h.kind === 'resize') startResize(h, wp);
                else if (h.kind === 'rotate') startRotate(wp);
                else if (h.kind === 'endpoint') startEndpoint(h.index, wp);
                return;
            }
            var hit = hitTest(wp.x, wp.y);
            if (hit && hit.type === 'text' && hit.containerId) {
                var hostC = elById(hit.containerId);
                if (hostC) hit = hostC;
            }
            if (hit) {
                if (e.shiftKey) toggleSel(hit);
                else if (!selected[hit.id]) selectOnly(hit);
                startMove(wp);
            } else {
                if (!e.shiftKey) clearSel();
                drag = {
                    mode: 'band', pid: e.pointerId, x0: wp.x, y0: wp.y, x1: wp.x, y1: wp.y,
                    additive: !!e.shiftKey, base: e.shiftKey ? Object.keys(selected) : []
                };
            }
            return;
        }
        startCreate(wp, e);
    }
    function onMove(e) {
        if (e.pointerType === 'touch' && (penDown || Date.now() - lastPenAt < 700)) return;
        var sp = screenPt(e), wp = worldPt(e);
        if (pointers[e.pointerId]) { pointers[e.pointerId].sx = sp.x; pointers[e.pointerId].sy = sp.y; }
        if (pinch) {
            var ts = touchArr();
            if (ts.length >= 2) {
                var d = Math.sqrt(dist2(ts[0].sx, ts[0].sy, ts[1].sx, ts[1].sy)) || 1;
                var mid = { x: (ts[0].sx + ts[1].sx) / 2, y: (ts[0].sy + ts[1].sy) / 2 };
                var z = clamp(pinch.zoom * (d / pinch.dist), 0.05, 8);
                view.zoom = z;
                view.x = mid.x - pinch.world.x * z;
                view.y = mid.y - pinch.world.y * z;
                queueRender(); queueSave();
            }
            return;
        }
        lastPointer = wp;
        if (!drag) return;
        var i, o, dx, dy;
        if (drag.mode === 'pan') {
            view.x = drag.vx + (sp.x - drag.sx);
            view.y = drag.vy + (sp.y - drag.sy);
            queueRender(); queueSave();
            return;
        }
        if (drag.mode === 'band') {
            drag.x1 = wp.x; drag.y1 = wp.y;
            queueRender();
            return;
        }
        if (drag.mode === 'move') {
            dx = wp.x - drag.sx; dy = wp.y - drag.sy;
            if (!drag.bindClear) {
                drag.bindClear = true;
                for (i = 0; i < drag.orig.length; i++) {
                    if (drag.orig[i].el.type === 'arrow') { drag.orig[i].el.startBinding = null; drag.orig[i].el.endBinding = null; }
                }
            }
            if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
            if (ui.snap) {
                o = drag.orig[0];
                dx = Math.round((o.x + dx) / 20) * 20 - o.x;
                dy = Math.round((o.y + dy) / 20) * 20 - o.y;
            }
            for (i = 0; i < drag.orig.length; i++) {
                o = drag.orig[i];
                o.el.x = o.x + dx; o.el.y = o.y + dy;
                if (o.el.type === 'text' && o.el.containerId) continue;
                if (isContainerType(o.el)) layoutLabel(o.el);
            }
            syncArrows();
            drag.moved = true;
            queueRender();
            return;
        }
        if (drag.mode === 'resize') { doResize(wp, e); queueRender(); return; }
        if (drag.mode === 'resizeMulti') { doResizeMulti(wp, e); queueRender(); return; }
        if (drag.mode === 'rotate') {
            var el = drag.el;
            var a0 = Math.atan2(wp.y - drag.cy, wp.x - drag.cx);
            var ang = drag.origAngle + (a0 - drag.startAngle);
            if (e.shiftKey) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
            el.angle = ang;
            if (isContainerType(el)) layoutLabel(el);
            syncArrows();
            queueRender();
            return;
        }
        if (drag.mode === 'endpoint') { doEndpoint(wp); queueRender(); return; }
        if (drag.mode === 'create') { doCreate(wp, e); queueRender(); return; }
        if (drag.mode === 'draw') {
            var dcur = draft;
            if (!dcur) {
                dcur = baseEl('freedraw', 0, 0, 0, 0);
                dcur.points = [];
                draft = dcur;
            }
            if (dcur.points.length === 0) dcur.points.push({ x: 0, y: 0 });
            dcur.points.push({ x: wp.x - dcur.x, y: wp.y - dcur.y });
            dcur.width = Math.abs(wp.x - dcur.x); dcur.height = Math.abs(wp.y - dcur.y);
            queueRender();
            return;
        }
        if (drag.mode === 'erase') { eraseAt(wp); return; }
        if (drag.mode === 'laser') { laserAdd(wp); return; }
    }
    function onUp(e) {
        if (e.pointerType === 'pen') { penDown = false; lastPenAt = Date.now(); }
        if (pointers[e.pointerId]) delete pointers[e.pointerId];
        if (pinch) { if (touchArr().length < 2) pinch = null; return; }
        if (!drag) return;
        var mode = drag.mode;
        stage.classList.remove('panning');
        if (mode === 'band') {
            var x0 = Math.min(drag.x0, drag.x1), x1 = Math.max(drag.x0, drag.x1);
            var y0 = Math.min(drag.y0, drag.y1), y1 = Math.max(drag.y0, drag.y1);
            var ids = drag.additive ? drag.base.slice() : [];
            if (Math.abs(x1 - x0) > 3 || Math.abs(y1 - y0) > 3) {
                for (var i = 0; i < els.length; i++) {
                    var el = els[i];
                    if (el.locked) continue;
                    var b = boundsOf([el]);
                    if (!b) continue;
                    if (b.maxX >= x0 && b.minX <= x1 && b.maxY >= y0 && b.minY <= y1) {
                        var gm = groupMembers(el);
                        for (var k = 0; k < gm.length; k++) if (ids.indexOf(gm[k].id) < 0) ids.push(gm[k].id);
                    }
                }
            }
            if (ids.length) setSelectionIds(ids);
            drag = null;
            syncPanel(); queueRender();
            return;
        }
        if (mode === 'create') { finishCreate(); return; }
        if (mode === 'draw') { finishDraw(); return; }
        if (mode === 'erase') { if (drag.changed) commit(); drag = null; queueRender(); return; }
        if (mode === 'laser') { drag = null; return; }
        if (mode === 'move' || mode === 'resize' || mode === 'resizeMulti' || mode === 'rotate' || mode === 'endpoint') {
            drag = null;
            syncArrows();
            commit();
            return;
        }
        drag = null;
    }
    function onCancel(e) {
        if (pointers[e.pointerId]) delete pointers[e.pointerId];
        if (pinch) { pinch = null; return; }
        if (!drag) return;
        if (drag.mode === 'create') { draft = null; }
        if (drag.mode === 'draw') { draft = null; }
        drag = null;
        queueRender();
    }

    /* ---------------- 그리기 시작·마무리 ---------------- */
    function startCreate(wp, e) {
        var t = ui.tool, el;
        if (t === 'draw') {
            drag = { mode: 'draw', pid: e.pointerId, pts: [wp] };
            var f = baseEl('freedraw', wp.x, wp.y, 0, 0);
            f.points = [];
            draft = f;
            return;
        }
        if (t === 'rectangle' || t === 'diamond' || t === 'ellipse') el = makeShape(t, wp.x, wp.y);
        else if (t === 'arrow' || t === 'line') el = makeLinear(t, wp);
        if (!el) return;
        draft = el;
        drag = { mode: 'create', pid: e.pointerId, origin: wp, el: el, candidate: null };
    }
    function doCreate(wp, e) {
        var el = drag.el, o = drag.origin, w, h;
        if (ui.snap) {
            wp = { x: Math.round(wp.x / 20) * 20, y: Math.round(wp.y / 20) * 20 };
            o = { x: Math.round(o.x / 20) * 20, y: Math.round(o.y / 20) * 20 };
        }
        w = wp.x - o.x; h = wp.y - o.y;
        if (e.shiftKey) {
            if (el.points) {
                var ang = Math.atan2(h, w);
                ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
                var len = Math.sqrt(w * w + h * h);
                w = Math.cos(ang) * len; h = Math.sin(ang) * len;
            } else {
                var s = Math.max(Math.abs(w), Math.abs(h));
                w = w < 0 ? -s : s; h = h < 0 ? -s : s;
            }
        }
        if (el.points) {
            el.x = o.x; el.y = o.y;
            el.points[1].x = w; el.points[1].y = h;
            el.width = Math.abs(w); el.height = Math.abs(h);
        } else {
            el.x = Math.min(o.x, o.x + w); el.y = Math.min(o.y, o.y + h);
            el.width = Math.abs(w); el.height = Math.abs(h);
        }
        drag.candidate = null;
        if (el.type === 'arrow') {
            var cand = hitTest(wp.x, wp.y, 18 / view.zoom);
            if (cand && cand.type !== 'arrow') drag.candidate = cand;
        }
    }
    function finishCreate() {
        var el = drag.el, o = drag.origin;
        drag = null; draft = null;
        if (!el) return;
        if (el.width < 3 && el.height < 3 && !el.points) {
            el.width = 160; el.height = 90;
            el.x = o.x; el.y = o.y;
        } else if (el.points && Math.abs(el.points[1].x) < 3 && Math.abs(el.points[1].y) < 3) {
            el.points[1].x = 160; el.points[1].y = 0;
            el.width = 160; el.height = 0;
        }
        if (el.points) normLine(el);
        els.push(el);
        if (el.type === 'arrow') {
            var pts = pointsToWorld(el);
            bindArrowEnd(el, 0, pts[0]);
            bindArrowEnd(el, el.points.length - 1, pts[pts.length - 1]);
            syncArrows();
        }
        selectOnly(el);
        commit();
        finishTool();
    }
    function finishDraw() {
        var f = draft;
        drag = null; draft = null;
        if (!f || !f.points || f.points.length < 2) { queueRender(); return; }
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, i, p;
        for (i = 0; i < f.points.length; i++) {
            p = f.points[i];
            if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
            if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
        }
        f.x += minX; f.y += minY;
        for (i = 0; i < f.points.length; i++) { f.points[i].x -= minX; f.points[i].y -= minY; }
        f.width = Math.max(1, maxX - minX); f.height = Math.max(1, maxY - minY);
        els.push(f);
        selectOnly(f);
        commit();
        finishTool();
    }

    /* ---------------- 이동·크기·회전·끝점 ---------------- */
    function startMove(wp) {
        var list = selectedEls();
        if (!list.length) return;
        drag = {
            mode: 'move', pid: 0, sx: wp.x, sy: wp.y, moved: false,
            bindClear: false,
            orig: list.map(function (el) { return { el: el, x: el.x, y: el.y }; })
        };
    }
    function startResize(h, wp) {
        var f = frameOf();
        if (!f) return;
        if (f.sel.length === 1) {
            var el = f.sel[0];
            drag = {
                mode: 'resize', pid: 0, name: h.name, el: el,
                orig: {
                    x: el.x, y: el.y, w: el.width, h: el.height, cx: f.cx, cy: f.cy,
                    angle: f.angle, pts: el.points ? deepCopy(el.points) : null
                }
            };
        } else {
            var b = boundsOf(f.sel);
            drag = {
                mode: 'resizeMulti', pid: 0, name: h.name, b: b,
                orig: f.sel.map(function (el) {
                    return { el: el, x: el.x, y: el.y, w: el.width, h: el.height, pts: el.points ? deepCopy(el.points) : null };
                })
            };
        }
    }
    function doResize(wp, e) {
        var o = drag.orig, el = drag.el, name = drag.name;
        var p = rotP(wp.x - o.cx, wp.y - o.cy, -o.angle);
        var left = -o.w / 2, right = o.w / 2, top = -o.h / 2, bottom = o.h / 2;
        if (name.indexOf('w') >= 0) left = p.x;
        if (name.indexOf('e') >= 0) right = p.x;
        if (name.indexOf('n') >= 0) top = p.y;
        if (name.indexOf('s') >= 0) bottom = p.y;
        var nw = Math.max(6, right - left), nh = Math.max(6, bottom - top);
        if (e.shiftKey && o.w > 2 && o.h > 2) {
            var ratio = o.w / o.h;
            if (nw / nh > ratio) nw = nh * ratio; else nh = nw / ratio;
            if (name.indexOf('w') >= 0) left = right - nw; else right = left + nw;
            if (name.indexOf('n') >= 0) top = bottom - nh; else bottom = top + nh;
        }
        var cLocal = { x: (left + right) / 2, y: (top + bottom) / 2 };
        var wc = rotP(cLocal.x, cLocal.y, o.angle);
        el.width = nw; el.height = nh;
        el.x = o.cx + wc.x - nw / 2;
        el.y = o.cy + wc.y - nh / 2;
        if (el.points && o.pts && o.w > 0 && o.h > 0) {
            for (var i = 0; i < el.points.length; i++) {
                el.points[i].x = o.pts[i].x * (nw / o.w);
                el.points[i].y = o.pts[i].y * (nh / o.h);
            }
        }
        if (el.type === 'text') measureTextEl(el, nw);
        if (isContainerType(el)) layoutLabel(el);
        syncArrows();
    }
    function doResizeMulti(wp, e) {
        var b = drag.b, name = drag.name;
        var left = b.minX, right = b.maxX, top = b.minY, bottom = b.maxY;
        if (name.indexOf('w') >= 0) left = wp.x;
        if (name.indexOf('e') >= 0) right = wp.x;
        if (name.indexOf('n') >= 0) top = wp.y;
        if (name.indexOf('s') >= 0) bottom = wp.y;
        if (right - left < 8) right = left + 8;
        if (bottom - top < 8) bottom = top + 8;
        var sx = (right - left) / ((b.maxX - b.minX) || 1);
        var sy = (bottom - top) / ((b.maxY - b.minY) || 1);
        if (e.shiftKey) { sx = sy = Math.max(sx, sy); }
        for (var i = 0; i < drag.orig.length; i++) {
            var o = drag.orig[i], el = o.el;
            el.x = left + (o.x - b.minX) * sx;
            el.y = top + (o.y - b.minY) * sy;
            el.width = Math.max(1, o.w * sx);
            el.height = Math.max(1, o.h * sy);
            if (el.points && o.pts) {
                for (var k = 0; k < el.points.length; k++) {
                    el.points[k].x = o.pts[k].x * sx;
                    el.points[k].y = o.pts[k].y * sy;
                }
            }
            if (isContainerType(el)) layoutLabel(el);
        }
        syncArrows();
    }
    function startRotate(wp) {
        var f = frameOf();
        if (!f || f.sel.length !== 1) return;
        var rel = f.sel[0];
        if (rel.type === 'arrow') { rel.startBinding = null; rel.endBinding = null; }
        drag = {
            mode: 'rotate', pid: 0, el: rel, cx: f.cx, cy: f.cy,
            startAngle: Math.atan2(wp.y - f.cy, wp.x - f.cx), origAngle: f.angle
        };
    }
    function startEndpoint(index, wp) {
        var f = frameOf();
        if (!f || f.sel.length !== 1) return;
        drag = { mode: 'endpoint', pid: 0, el: f.sel[0], index: index };
    }
    function doEndpoint(wp) {
        var el = drag.el, p = w2c(el, wp.x, wp.y);
        var lx = p.x + el.width / 2, ly = p.y + el.height / 2;
        var idx = drag.index;
        if (!el.points[idx]) return;
        el.points[idx] = { x: lx, y: ly };
        if (el.type === 'arrow') {
            if (idx === 0) el.startBinding = null;
            if (idx === el.points.length - 1) el.endBinding = null;
        }
        var pts = pointsToWorld(el);
        var tip = pts[idx];
        normLine(el);
        if (el.type === 'arrow') {
            var ni = idx === 0 ? 0 : el.points.length - 1;
            bindArrowEnd(el, ni, tip);
            syncArrows();
        }
    }
    function eraseAt(wp) {
        var changed = false;
        for (var i = els.length - 1; i >= 0; i--) {
            var el = els[i];
            if (el.locked) continue;
            if (hitEl(el, wp.x, wp.y, 4 / view.zoom)) {
                removeEls([el]);
                var gm = groupMembers(el);
                if (gm.length > 1) removeEls(gm);
                changed = true;
                break;
            }
        }
        if (changed) {
            if (drag) drag.changed = true;
            queueRender();
        }
    }

    /* ---------------- 화살표 연결 ---------------- */
    function bindArrowEnd(a, idx, tip) {
        var cand = hitTest(tip.x, tip.y, 20 / view.zoom, a.id);
        if (!cand || cand.type === 'arrow' || cand.type === 'text') cand = null;
        if (cand && (cand.type === 'freedraw' || cand.type === 'line' || cand.type === 'image')) cand = null;
        var binding = cand ? { elementId: cand.id, focus: 0, gap: 4 } : null;
        if (idx === 0) a.startBinding = binding; else a.endBinding = binding;
    }
    function syncArrows() {
        for (var i = 0; i < els.length; i++) {
            var a = els[i];
            if (a.type !== 'arrow') continue;
            if (!a.startBinding && !a.endBinding) continue;
            if (!a.points || a.points.length !== 2) continue;
            var pts = pointsToWorld(a);
            var p0 = pts[0], p1 = pts[1];
            var sEl = a.startBinding ? elById(a.startBinding.elementId) : null;
            var eEl = a.endBinding ? elById(a.endBinding.elementId) : null;
            if (a.startBinding && !sEl) a.startBinding = null;
            if (a.endBinding && !eEl) a.endBinding = null;
            if (eEl) p1 = edgePoint(eEl, p0);
            if (sEl) p0 = edgePoint(sEl, p1);
            if (eEl && sEl) p1 = edgePoint(eEl, p0);
            setArrowEnds(a, p0, p1);
            if (findLabel(a)) layoutLabel(a);
        }
    }

    /* ---------------- 글자 편집 ---------------- */
    function layoutLabel(c) {
        var t = findLabel(c);
        if (!t) return;
        var wrap = Math.max(40, c.width - 14);
        measureTextEl(t, wrap);
        t.width = wrap;
        t.angle = c.angle || 0;
        t.x = c.x + c.width / 2 - t.width / 2;
        t.y = c.y + c.height / 2 - t.height / 2;
        t.baseline = Math.round(t.fontSize * 0.9);
    }
    function createTextAt(wp) {
        var el = makeText(wp.x, wp.y, '');
        els.push(el);
        selectOnly(el);
        openEditor(el, true);
    }
    function openEditor(el, isNew) {
        var t = el;
        if (el.type !== 'text') {
            var c = el;
            t = findLabel(c);
            if (!t) {
                t = makeText(0, 0, '', c.id);
                t.strokeColor = c.strokeColor;
                els.push(t);
                c.boundElements = [{ type: 'text', id: t.id }];
                layoutLabel(c);
            }
            isNew = !t.text;
        }
        textCtx = { el: t, isNew: !!isNew, container: t.containerId ? elById(t.containerId) : null, before: t.text };
        var ta = $('textEditor');
        ta.value = t.text;
        ta.hidden = false;
        ta.style.display = 'block';
        ta.classList.add('on');
        positionEditor();
        queueRender();
        setTimeout(function () {
            try { ta.focus(); } catch (err) {}
            if (!t.text) { try { ta.setSelectionRange(0, 0); } catch (err2) {} }
        }, 30);
        syncPanel();
    }
    function positionEditor() {
        if (!textCtx) return;
        var t = textCtx.el, c = textCtx.container, ta = $('textEditor');
        var z = view.zoom, fz = t.fontSize * z;
        var wWorld = c ? Math.max(30, c.width - 10) : Math.max(70, t.width + 36);
        var hWorld = c ? Math.max(30, t.height + 6) : Math.max(t.height + 8, t.fontSize * 1.35);
        var xWorld = c ? (c.x + 5) : (t.x - 3);
        var yWorld = c ? (c.y + 4) : (t.y - 3);
        ta.style.left = (xWorld * z + view.x) + 'px';
        ta.style.top = (yWorld * z + view.y) + 'px';
        ta.style.width = Math.max(40, wWorld * z) + 'px';
        ta.style.height = Math.max(28, hWorld * z + 8) + 'px';
        ta.style.fontSize = Math.max(9, fz) + 'px';
        ta.style.fontFamily = fontCss(t.fontFamily);
        ta.style.lineHeight = String(t.lineHeight || 1.25);
        ta.style.color = inkColor(t.strokeColor === 'transparent' ? '#1e1e1e' : t.strokeColor);
        ta.style.caretColor = ta.style.color;
        ta.style.textAlign = c ? 'center' : (t.textAlign || 'left');
        ta.style.whiteSpace = c ? 'pre-wrap' : 'pre';
        try { ta.setAttribute('wrap', c ? 'soft' : 'off'); } catch (e) {}
        ta.style.transform = t.angle ? 'rotate(' + t.angle + 'rad)' : 'none';
        ta.style.transformOrigin = 'center center';
        try { ta.scrollTop = 0; ta.scrollLeft = 0; } catch (e2) {}
    }
    function onTextInput() {
        if (!textCtx) return;
        var t = textCtx.el, ta = $('textEditor');
        t.text = ta.value;
        t.originalText = ta.value;
        if (textCtx.container) {
            layoutLabel(textCtx.container);
            positionEditor();
        } else {
            measureTextEl(t, 0);
            positionEditor();
        }
        queueRender();
    }
    function commitText() {
        if (!textCtx) return;
        var t = textCtx.el, c = textCtx.container, ta = $('textEditor');
        textCtx = null;
        ta.classList.remove('on');
        ta.hidden = true;
        ta.style.display = 'none';
        ta.value = '';
        try { ta.blur(); } catch (e) {}
        if (!String(t.text || '').trim()) {
            removeEls([t]);
            if (c) c.boundElements = null;
            queueSave(); queueRender(); syncPanel();
            return;
        }
        if (c) layoutLabel(c); else measureTextEl(t, 0);
        commit();
    }
    function cancelEdit() {
        if (!textCtx) return;
        commitText();
    }

    /* ---------------- 요소 삭제 ---------------- */
    function removeEls(list) {
        var ids = {}, i;
        for (i = 0; i < list.length; i++) ids[list[i].id] = true;
        for (i = 0; i < list.length; i++) {
            if (isContainerType(list[i])) {
                var t = findLabel(list[i]);
                if (t) ids[t.id] = true;
            }
        }
        var next = [];
        for (i = 0; i < els.length; i++) if (!ids[els[i].id]) next.push(els[i]);
        els = next;
        for (i = 0; i < els.length; i++) {
            var a = els[i];
            if (a.type === 'arrow') {
                if (a.startBinding && ids[a.startBinding.elementId]) a.startBinding = null;
                if (a.endBinding && ids[a.endBinding.elementId]) a.endBinding = null;
            }
            if (a.boundElements) {
                a.boundElements = a.boundElements.filter(function (b) { return !ids[b.id]; });
                if (!a.boundElements.length) a.boundElements = null;
            }
        }
        for (var k in ids) delete selected[k];
        pruneSelection();
        syncPanel();
    }

    /* ---------------- 레이저 ---------------- */
    var laserBusy = false;
    function startLaser(wp) {
        laserStrokes.push({ pts: [wp], t0: Date.now(), color: '#e03131' });
        laserLoop();
    }
    function laserAdd(wp) {
        if (!laserStrokes.length) return;
        var s = laserStrokes[laserStrokes.length - 1];
        if (s.pts.length > 400) s.pts.shift();
        s.pts.push(wp);
    }
    function laserLoop() {
        if (laserBusy) return;
        laserBusy = true;
        var step = function () {
            queueRender();
            var alive = false, now = Date.now();
            for (var i = 0; i < laserStrokes.length; i++) if (now - laserStrokes[i].t0 < 1300) alive = true;
            if (alive || (drag && drag.mode === 'laser')) setTimeout(step, 55);
            else { laserBusy = false; queueRender(); }
        };
        setTimeout(step, 55);
    }

    /* ---------------- 휠·핀치 ---------------- */
    function zoomAt(factor, sx, sy) {
        var z = clamp(view.zoom * factor, 0.05, 8);
        var k = z / view.zoom;
        view.x = sx - (sx - view.x) * k;
        view.y = sy - (sy - view.y) * k;
        view.zoom = z;
        queueRender(); queueSave();
    }
    function onWheel(e) {
        e.preventDefault();
        var sp = screenPt(e);
        if (e.ctrlKey || e.metaKey) {
            zoomAt(Math.exp(-e.deltaY * 0.0028), sp.x, sp.y);
            return;
        }
        if (e.shiftKey && !e.deltaX) {
            view.x -= e.deltaY; view.y -= e.deltaY;
        } else {
            view.x -= e.deltaX; view.y -= e.deltaY;
        }
        queueRender(); queueSave();
    }

    /* ============================================================
       이력 · 저장 · 보드
       ============================================================ */
    var toastTimer = null;
    function toast(msg) {
        var t = $('toast');
        if (!t) return;
        t.textContent = msg || '';
        t.classList.add('on');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2600);
    }

    function pushHistory() {
        var s;
        try { s = JSON.stringify(els); } catch (e) { return; }
        if (hIdx >= 0 && history[hIdx] === s) return;
        history = history.slice(0, hIdx + 1);
        history.push(s);
        if (history.length > 60) history.shift();
        hIdx = history.length - 1;
        updateHud();
    }
    function resetHistory() {
        history = []; hIdx = -1;
        pushHistory();
    }
    function commit() {
        pruneSelection();
        pushHistory();
        queueSave();
        queueRender();
        syncPanel();
    }
    function applyHistory() {
        try { els = JSON.parse(history[hIdx]); } catch (e) { return; }
        pruneSelection();
        sanitizeEls();
        syncPanel();
        queueRender();
        queueSave();
        updateHud();
    }
    function undo() {
        if (textCtx) commitText();
        if (hIdx <= 0) { toast('더 되돌릴 것이 없습니다'); return; }
        hIdx--;
        applyHistory();
        toast('되돌렸습니다');
    }
    function redo() {
        if (textCtx) commitText();
        if (hIdx >= history.length - 1) { toast('다시 실행할 것이 없습니다'); return; }
        hIdx++;
        applyHistory();
        toast('다시 실행했습니다');
    }

    /* ---------------- 저장 ---------------- */
    function serializeEls(list) {
        return JSON.stringify(list, function (k, v) {
            if (k && k.charAt(0) === '_') return undefined;
            if (k === 'lastCommittedPoint') return undefined;
            return v;
        });
    }
    var quotaWarned = false;
    function onQuota() {
        if (quotaWarned) return;
        quotaWarned = true;
        toast('저장 공간이 부족합니다. 이미지를 줄이거나 .excalidraw로 백업해 두세요.');
    }
    function queueSave() {
        ui.dirty = true;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(saveNow, 450);
    }
    function writeIndex() {
        try { localStorage.setItem(LS_INDEX, JSON.stringify(boards)); } catch (e) { onQuota(); }
    }
    function saveNow() {
        if (!activeId) return;
        for (var i = 0; i < boards.length; i++) if (boards[i].id === activeId) boards[i].updated = Date.now();
        var payload = {
            v: 1, updated: Date.now(),
            els: JSON.parse(serializeEls(els)),
            files: files,
            view: { x: view.x, y: view.y, zoom: view.zoom }
        };
        try {
            localStorage.setItem(LS_PREFIX + activeId, JSON.stringify(payload));
            ui.dirty = false;
        } catch (e) { onQuota(); }
        writeIndex();
    }
    function loadIndex() {
        try { boards = JSON.parse(localStorage.getItem(LS_INDEX) || '[]'); } catch (e) { boards = []; }
        if (!Array.isArray(boards) || !boards.length) {
            boards = [{ id: 'bmain', name: '보드 1', created: Date.now(), updated: Date.now() }];
        }
        boards = boards.filter(function (b) { return b && b.id && b.name; });
        if (!boards.length) boards = [{ id: 'bmain', name: '보드 1', created: Date.now(), updated: Date.now() }];
        try { activeId = localStorage.getItem(LS_ACTIVE) || ''; } catch (e) { activeId = ''; }
        var found = false;
        for (var i = 0; i < boards.length; i++) if (boards[i].id === activeId) found = true;
        if (!found) activeId = boards[0].id;
    }
    function centerView() {
        view.zoom = 1;
        view.x = Math.round((canvasW || stage.clientWidth) / 2);
        view.y = Math.round((canvasH || stage.clientHeight) / 2) - 40;
    }
    function loadBoard(id) {
        els = []; files = {}; selected = {}; draft = null; drag = null;
        imgCache = {};
        var raw = null;
        try { raw = localStorage.getItem(LS_PREFIX + id); } catch (e) { raw = null; }
        if (raw) {
            try {
                var d = JSON.parse(raw);
                if (d && Array.isArray(d.els)) els = d.els;
                if (d && d.files && typeof d.files === 'object') files = d.files;
                if (d && d.view && isFinite(d.view.zoom)) {
                    view = { x: +d.view.x || 0, y: +d.view.y || 0, zoom: clamp(+d.view.zoom || 1, 0.05, 8) };
                } else centerView();
            } catch (e2) { centerView(); }
        } else centerView();
        sanitizeEls();
        remeasureAll();
        resetHistory();
        syncPanel();
        queueRender();
        updateHud();
    }
    function switchBoard(id) {
        if (id === activeId) return;
        saveNow();
        activeId = id;
        try { localStorage.setItem(LS_ACTIVE, id); } catch (e) {}
        loadBoard(id);
        renderTabs();
    }
    function newBoard() {
        saveNow();
        var n = boards.length + 1, name = '보드 ' + n;
        var exists = true;
        while (exists) {
            exists = false;
            for (var i = 0; i < boards.length; i++) if (boards[i].name === name) exists = true;
            if (exists) { n++; name = '보드 ' + n; }
        }
        var id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        boards.push({ id: id, name: name, created: Date.now(), updated: Date.now() });
        activeId = id;
        try { localStorage.setItem(LS_ACTIVE, id); } catch (e) {}
        els = []; files = {}; selected = {}; imgCache = {};
        centerView();
        resetHistory();
        writeIndex();
        renderTabs();
        syncPanel();
        queueRender();
        saveNow();
        toast(name + '을(를) 만들었습니다');
    }
    function deleteBoard(id) {
        if (boards.length <= 1) { toast('보드는 하나 이상 있어야 합니다'); return; }
        var target = null;
        for (var i = 0; i < boards.length; i++) if (boards[i].id === id) target = boards[i];
        if (!target) return;
        if (!window.confirm('「' + target.name + '」 보드를 지울까요? 되돌릴 수 없습니다.')) return;
        try { localStorage.removeItem(LS_PREFIX + id); } catch (e) {}
        boards = boards.filter(function (b) { return b.id !== id; });
        if (activeId === id) {
            activeId = boards[0].id;
            try { localStorage.setItem(LS_ACTIVE, activeId); } catch (e2) {}
            loadBoard(activeId);
        }
        writeIndex();
        renderTabs();
        toast('보드를 지웠습니다');
    }
    function renameBoard(id) {
        var target = null;
        for (var i = 0; i < boards.length; i++) if (boards[i].id === id) target = boards[i];
        if (!target) return;
        var name = window.prompt('보드 이름', target.name);
        if (name == null) return;
        name = String(name).replace(/\s+/g, ' ').trim().slice(0, 40);
        if (!name) return;
        target.name = name;
        writeIndex();
        renderTabs();
        saveNow();
    }
    function duplicateBoard() {
        saveNow();
        var src = null;
        for (var i = 0; i < boards.length; i++) if (boards[i].id === activeId) src = boards[i];
        if (!src) return;
        var copy = JSON.parse(serializeEls(els));
        var id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        var name = (src.name + ' (복사)').slice(0, 40);
        boards.push({ id: id, name: name, created: Date.now(), updated: Date.now() });
        try {
            localStorage.setItem(LS_PREFIX + id, JSON.stringify({ v: 1, updated: Date.now(), els: copy, files: files, view: view }));
        } catch (e) { onQuota(); }
        activeId = id;
        try { localStorage.setItem(LS_ACTIVE, id); } catch (e2) {}
        writeIndex();
        loadBoard(id);
        renderTabs();
        toast('보드를 복제했습니다');
    }
    function renderTabs() {
        var box = $('boardTabs');
        if (!box) return;
        box.innerHTML = '';
        for (var i = 0; i < boards.length; i++) {
            (function (b) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'wb-tab' + (b.id === activeId ? ' on' : '');
                btn.setAttribute('role', 'tab');
                btn.setAttribute('aria-selected', b.id === activeId ? 'true' : 'false');
                var n = document.createElement('span');
                n.className = 'n'; n.textContent = b.name;
                var x = document.createElement('span');
                x.className = 'x'; x.textContent = '×'; x.setAttribute('role', 'button'); x.title = '보드 삭제';
                btn.appendChild(n); btn.appendChild(x);
                btn.addEventListener('click', function (ev) {
                    if (ev.target === x) { ev.stopPropagation(); deleteBoard(b.id); return; }
                    if (b.id !== activeId) switchBoard(b.id);
                });
                btn.addEventListener('dblclick', function (ev) {
                    if (ev.target === x) return;
                    renameBoard(b.id);
                });
                box.appendChild(btn);
            })(boards[i]);
        }
    }

    function sanitizeEls() {
        if (!Array.isArray(els)) els = [];
        els = els.filter(function (el) { return el && typeof el === 'object' && el.id && el.type; });
        /* 편집 중 빈 글자는 남기지 않는다 */
        els = els.filter(function (el) { return !(el.type === 'text' && !String(el.text == null ? '' : el.text).trim()); });
        var alive = {};
        for (var q = 0; q < els.length; q++) alive[els[q].id] = true;
        for (var q2 = 0; q2 < els.length; q2++) {
            var be = els[q2].boundElements;
            if (be) {
                els[q2].boundElements = be.filter(function (b) { return b && alive[b.id]; });
                if (!els[q2].boundElements.length) els[q2].boundElements = null;
            }
        }
        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            el.x = +el.x || 0; el.y = +el.y || 0;
            el.width = Math.max(0, +el.width || 0);
            el.height = Math.max(0, +el.height || 0);
            el.angle = +el.angle || 0;
            if (el.opacity == null) el.opacity = 100;
            if (el.strokeWidth == null) el.strokeWidth = 2;
            if (el.roughness == null) el.roughness = 1;
            if (!el.strokeColor) el.strokeColor = '#1e1e1e';
            if (el.backgroundColor == null) el.backgroundColor = 'transparent';
            if (!el.fillStyle) el.fillStyle = 'hachure';
            if (!el.strokeStyle) el.strokeStyle = 'solid';
            if (!Array.isArray(el.groupIds)) el.groupIds = [];
            if (typeof el.locked !== 'boolean') el.locked = false;
            if (el.type === 'text') {
                el.text = String(el.text == null ? '' : el.text);
                el.fontSize = +el.fontSize || 20;
                el.fontFamily = +el.fontFamily || 1;
                el.lineHeight = +el.lineHeight || 1.25;
                el.textAlign = el.containerId ? 'center' : (el.textAlign || 'left');
                measureTextEl(el, el.containerId ? Math.max(20, el.width || 100) : 0);
            } else if (el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw') {
                if (!Array.isArray(el.points) || !el.points.length) {
                    el.points = [{ x: 0, y: 0 }, { x: el.width, y: el.height }];
                }
                el.points = el.points.map(function (p) { return { x: +p.x || 0, y: +p.y || 0 }; });
                if (el.type === 'freedraw') el.roundness = null;
                /* Excalidraw는 x,y를 첫 점으로 두므로, 우리 좌표(좌상단 기준)로 정규화한다 */
                normLine(el);
            }
            if (el.type === 'arrow') {
                if (!el.startArrowhead) el.startArrowhead = 'none';
                if (!el.endArrowhead) el.endArrowhead = 'arrow';
            }
            if (el.type === 'image' && !el.fileId) el.fileId = el.id;
            if (el.type === 'rectangle' || el.type === 'diamond') {
                if (el.roundness === undefined) el.roundness = { type: 3 };
            }
        }
        for (var k = 0; k < els.length; k++) if (isContainerType(els[k])) layoutLabel(els[k]);
    }
    function remeasureAll() {
        for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (el.type === 'text') {
                measureTextEl(el, el.containerId ? Math.max(20, el.width || 100) : 0);
                el._lkey = null;
            }
        }
        for (var k = 0; k < els.length; k++) if (isContainerType(els[k])) layoutLabel(els[k]);
    }

    /* ---------------- 테마 ---------------- */
    function applyTheme(dark) {
        ui.theme = dark ? 'dark' : 'light';
        document.body.classList.toggle('dark', !!dark);
        var g = $('themeGlyph');
        if (g) g.textContent = dark ? '☀️' : '🌙';
        try { localStorage.setItem(LS_THEME, ui.theme); } catch (e) {}
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', dark ? '#0d1418' : '#f4f7f6');
        syncMenuLabels();
        var libBox = $('libItems');
        if (libBox && libBox.children.length) buildLibrary();
        queueRender();
    }
    function toggleTheme() { applyTheme(ui.theme !== 'dark'); }

    /* ---------------- 화면 맞춤 ---------------- */
    function fitView() {
        var b = boundsOf(els);
        var pad = 60;
        if (!b || !els.length) { centerView(); }
        else {
            var w = Math.max(1, b.maxX - b.minX), h = Math.max(1, b.maxY - b.minY);
            var z = Math.min((canvasW - pad * 2) / w, (canvasH - pad * 2) / h);
            view.zoom = clamp(z, 0.05, 1);
            view.x = canvasW / 2 - (b.minX + b.maxX) / 2 * view.zoom;
            view.y = canvasH / 2 - (b.minY + b.maxY) / 2 * view.zoom;
        }
        queueRender(); queueSave();
    }
    function zoomBy(f) { zoomAt(f, canvasW / 2, canvasH / 2); }
    function setZoom(z) {
        var cx = canvasW / 2, cy = canvasH / 2;
        var world = { x: (cx - view.x) / view.zoom, y: (cy - view.y) / view.zoom };
        view.zoom = clamp(z, 0.05, 8);
        view.x = cx - world.x * view.zoom;
        view.y = cy - world.y * view.zoom;
        queueRender(); queueSave();
    }

    /* ============================================================
       스타일 패널
       ============================================================ */
    function buildSwatches() {
        var box = $('strokeSwatches');
        var i, b;
        for (i = 0; i < PALETTE_STROKE.length; i++) {
            (function (color) {
                b = document.createElement('button');
                b.type = 'button'; b.dataset.color = color; b.title = color;
                b.style.background = color;
                if (color === '#ffffff') b.style.borderColor = '#c9d3d0';
                b.addEventListener('click', function () { setProp('strokeColor', color); });
                box.appendChild(b);
            })(PALETTE_STROKE[i]);
        }
        box = $('bgSwatches');
        for (i = 0; i < PALETTE_BG.length; i++) {
            (function (color) {
                b = document.createElement('button');
                b.type = 'button'; b.dataset.color = color;
                b.title = color === 'transparent' ? '투명' : color;
                if (color === 'transparent') {
                    b.style.background = '#fff';
                    b.innerHTML = '<span class="none"></span>';
                } else b.style.background = color;
                b.addEventListener('click', function () { setProp('backgroundColor', color); });
                box.appendChild(b);
            })(PALETTE_BG[i]);
        }
    }
    function setProp(prop, value) {
        var sel = selectedEls(), i, el, any = false;
        for (i = 0; i < sel.length; i++) {
            el = sel[i];
            if (el.locked) continue;
            if (prop === 'edge') el.roundness = value === 'round' ? { type: 3 } : null;
            else if (prop === 'opacity') el.opacity = +value;
            else el[prop] = value;
            if (el.type === 'text') {
                if (prop === 'fontSize' || prop === 'fontFamily' || prop === 'textAlign') {
                    measureTextEl(el, el.containerId ? Math.max(20, el.width) : 0);
                }
            }
            if (isContainerType(el)) {
                var lb = findLabel(el);
                if (lb) {
                    if (prop === 'strokeColor') lb.strokeColor = value;
                    else if (prop === 'fontSize' || prop === 'fontFamily' || prop === 'textAlign') {
                        lb[prop] = value;
                        measureTextEl(lb, Math.max(20, lb.width));
                    }
                }
                layoutLabel(el);
            }
            any = true;
        }
        if (any) {
            commit();
        } else {
            if (prop === 'edge') style.roundness = value === 'round' ? 3 : null;
            else if (prop === 'opacity') style.opacity = +value;
            else style[prop] = value;
            syncPanel();
        }
    }
    function curVal(prop, def) {
        var sel = selectedEls();
        if (!sel.length) return def;
        if (prop === 'edge') return sel[0].roundness ? 'round' : 'sharp';
        return sel[0][prop];
    }
    function markBtns(boxId, attr, val) {
        var box = $(boxId);
        if (!box) return;
        var btns = box.querySelectorAll('button'), i;
        for (i = 0; i < btns.length; i++) {
            btns[i].classList.toggle('on', String(btns[i].getAttribute(attr)) === String(val));
        }
    }
    function markSwatches(boxId, val) {
        var box = $(boxId);
        if (!box) return;
        var btns = box.querySelectorAll('button'), i;
        for (i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.color === val);
    }
    function showSec(name, on) {
        var el = document.querySelector('.wb-props .ps[data-sec="' + name + '"]');
        if (el) el.hidden = !on;
    }
    function syncPanel() {
        if (!style) return;
        var sel = selectedEls(), rep = sel.length ? sel[0] : null;
        var title = $('propsTitle');
        if (title) {
            title.textContent = sel.length
                ? (sel.length === 1 ? '선택한 요소' : '선택 ' + sel.length + '개')
                : '새로 그릴 스타일';
        }
        var t = rep ? rep.type : ((ui.tool === 'select' || ui.tool === 'hand') ? 'rectangle' : ui.tool);
        var shape = (t === 'rectangle' || t === 'diamond' || t === 'ellipse');
        var linear = (t === 'arrow' || t === 'line');
        showSec('stroke', t !== 'image');
        showSec('fill', shape);
        showSec('strokeStyle', t !== 'text' && t !== 'image');
        showSec('rough', t !== 'text' && t !== 'image');
        showSec('edges', t === 'rectangle' || t === 'diamond');
        showSec('arrow', t === 'arrow');
        showSec('text', t === 'text' || !!(rep && isContainerType(rep) && findLabel(rep)));
        showSec('opacity', t !== 'image' ? true : true);

        var stroke = rep ? rep.strokeColor : style.strokeColor;
        var bg = rep ? rep.backgroundColor : style.backgroundColor;
        markSwatches('strokeSwatches', stroke);
        markSwatches('bgSwatches', bg);
        var cs = $('strokeCustom'); if (cs && /^#[0-9a-f]{6}$/i.test(stroke || '')) cs.value = stroke;
        var cb = $('bgCustom'); if (cb && /^#[0-9a-f]{6}$/i.test(bg || '')) cb.value = bg;
        markBtns('fillBtns', 'data-fillstyle', rep ? rep.fillStyle : style.fillStyle);
        markBtns('widthBtns', 'data-width', rep ? rep.strokeWidth : style.strokeWidth);
        markBtns('styleBtns', 'data-sstyle', rep ? rep.strokeStyle : style.strokeStyle);
        markBtns('roughBtns', 'data-rough', rep ? rep.roughness : style.roughness);
        markBtns('edgeBtns', 'data-edge', rep ? (rep.roundness ? 'round' : 'sharp') : (style.roundness ? 'round' : 'sharp'));
        markBtns('fsizeBtns', 'data-fsize', rep ? rep.fontSize : style.fontSize);
        markBtns('alignBtns', 'data-align', rep ? rep.textAlign : style.textAlign);
        var ff = $('fontFamily'); if (ff) ff.value = String(rep ? rep.fontFamily : style.fontFamily);
        var op = rep ? rep.opacity : style.opacity;
        var or = $('opacityRange'); if (or) or.value = String(op == null ? 100 : op);
        var ov = $('opacityVal'); if (ov) ov.textContent = (op == null ? 100 : op) + '%';
        var as = $('arrowStart'); if (as) as.value = rep ? (rep.startArrowhead || 'none') : style.arrowStart;
        var ae = $('arrowEnd'); if (ae) ae.value = rep ? (rep.endArrowhead || 'arrow') : style.arrowEnd;
        var lb = $('lockSelBtn');
        if (lb) {
            lb.disabled = !sel.length;
            lb.textContent = (rep && rep.locked) ? '🔓 풀기' : '🔒 잠금';
        }
        var db = $('dupSelBtn'); if (db) db.disabled = !sel.length;
        var xb = $('delSelBtn'); if (xb) xb.disabled = !sel.length;
        var lbtns = document.querySelectorAll('#layerBtns button');
        for (var i = 0; i < lbtns.length; i++) lbtns[i].disabled = !sel.length;
        var pbody = $('propsBody');
        if (pbody) pbody.scrollTop = pbody.scrollTop;
    }

    /* ============================================================
       과학 스탬프
       ============================================================ */
    function stBase(type, opts) {
        var e = baseEl(type, 0, 0, 0, 0);
        e.strokeColor = '#1e1e1e'; e.strokeWidth = 2; e.roughness = 1;
        e.backgroundColor = 'transparent'; e.fillStyle = 'hachure';
        e.roundness = (type === 'rectangle' || type === 'diamond') ? { type: 3 } : null;
        if (opts) for (var k in opts) e[k] = opts[k];
        return e;
    }
    function stLine(pts, color, lw, opts) {
        var e = stBase('line', opts);
        e.points = pts.map(function (p) { return { x: p[0], y: p[1] }; });
        e.strokeColor = color || '#1e1e1e';
        e.strokeWidth = lw || 2;
        normLine(e);
        return e;
    }
    function stEll(x, y, w, h, opts) {
        var e = stBase('ellipse', opts);
        e.x = x; e.y = y; e.width = w; e.height = h;
        return e;
    }
    function stRect(x, y, w, h, opts) {
        var e = stBase('rectangle', opts);
        e.x = x; e.y = y; e.width = w; e.height = h;
        return e;
    }
    function stText(x, y, text, size, color, opts) {
        var e = stBase('text', opts);
        e.text = text; e.originalText = text; e.x = x; e.y = y;
        e.fontSize = size || 16; e.fontFamily = 1; e.lineHeight = 1.25; e.textAlign = 'center';
        e.strokeColor = color || '#1e1e1e';
        measureTextEl(e, 0);
        e.x = x - e.width / 2; e.y = y - e.height / 2;
        return e;
    }

    var STAMPS = [
        { id: 'beaker', name: '비커', build: function () {
            var out = [];
            out.push(stLine([[20, 24], [20, 88], [100, 88], [100, 24]], '#1e1e1e', 2.5));
            out.push(stLine([[14, 24], [106, 24]], '#1e1e1e', 2.5));
            out.push(stRect(26, 52, 68, 34, { backgroundColor: '#a5d8ff', fillStyle: 'solid', strokeColor: 'transparent', strokeWidth: 1, roughness: 0 }));
            out.push(stLine([[100, 42], [88, 42]], '#868e96', 1.6));
            out.push(stLine([[100, 60], [88, 60]], '#868e96', 1.6));
            return out;
        } },
        { id: 'flask', name: '삼각 플라스크', build: function () {
            var out = [];
            out.push(stLine([[52, 10], [52, 40], [24, 86], [96, 86], [68, 40], [68, 10]], '#1e1e1e', 2.4));
            out.push(stLine([[46, 10], [74, 10]], '#1e1e1e', 2.4));
            out.push(stRect(34, 70, 52, 14, { backgroundColor: '#b2f2bb', fillStyle: 'solid', strokeColor: 'transparent', strokeWidth: 1, roughness: 0 }));
            return out;
        } },
        { id: 'testtube', name: '시험관', build: function () {
            var pts = [[44, 12], [44, 74]];
            for (var i = 1; i <= 10; i++) {
                var a = Math.PI - i / 10 * Math.PI;
                pts.push([60 + Math.cos(a) * 16, 74 + Math.sin(a) * 16 * 0.9]);
            }
            pts.push([76, 74], [76, 12]);
            var out = [stLine(pts, '#1e1e1e', 2.4)];
            out.push(stLine([[40, 12], [80, 12]], '#1e1e1e', 2.4));
            out.push(stRect(47, 48, 26, 28, { backgroundColor: '#ffc9c9', fillStyle: 'solid', strokeColor: 'transparent', strokeWidth: 1, roughness: 0 }));
            return out;
        } },
        { id: 'battery', name: '전지', build: function () {
            return [
                stLine([[20, 50], [44, 50]], '#1e1e1e', 2.4),
                stLine([[44, 28], [44, 72]], '#1e1e1e', 3),
                stLine([[58, 38], [58, 62]], '#1e1e1e', 3),
                stLine([[58, 50], [92, 50]], '#1e1e1e', 2.4)
            ];
        } },
        { id: 'resistor', name: '저항', build: function () {
            return [
                stLine([[16, 50], [34, 50]], '#1e1e1e', 2.4),
                stRect(34, 38, 48, 24, { strokeColor: '#1e1e1e', strokeWidth: 2.2, roughness: 0, roundness: null }),
                stLine([[82, 50], [104, 50]], '#1e1e1e', 2.4)
            ];
        } },
        { id: 'bulb', name: '전구', build: function () {
            return [
                stEll(38, 28, 44, 44, { strokeColor: '#1e1e1e', strokeWidth: 2.2 }),
                stLine([[50, 40], [70, 60]], '#1e1e1e', 2),
                stLine([[70, 40], [50, 60]], '#1e1e1e', 2),
                stLine([[16, 50], [38, 50]], '#1e1e1e', 2.4),
                stLine([[82, 50], [104, 50]], '#1e1e1e', 2.4)
            ];
        } },
        { id: 'switch', name: '스위치', build: function () {
            return [
                stLine([[12, 50], [36, 50]], '#1e1e1e', 2.4),
                stEll(36, 45, 9, 9, { backgroundColor: '#1e1e1e', fillStyle: 'solid', strokeColor: '#1e1e1e', roughness: 0 }),
                stEll(76, 45, 9, 9, { backgroundColor: '#1e1e1e', fillStyle: 'solid', strokeColor: '#1e1e1e', roughness: 0 }),
                stLine([[85, 50], [108, 50]], '#1e1e1e', 2.4),
                stLine([[44, 46], [78, 36]], '#1e1e1e', 2.6)
            ];
        } },
        { id: 'magnet', name: '자석', build: function () {
            var out = [];
            out.push(stRect(28, 32, 32, 36, { backgroundColor: '#ff8787', fillStyle: 'solid', strokeColor: '#c92a2a', strokeWidth: 1.5, roughness: 0, roundness: null }));
            out.push(stRect(60, 32, 32, 36, { backgroundColor: '#4dabf7', fillStyle: 'solid', strokeColor: '#1864ab', strokeWidth: 1.5, roughness: 0, roundness: null }));
            out.push(stText(44, 50, 'N', 20, '#ffffff'));
            out.push(stText(76, 50, 'S', 20, '#ffffff'));
            return out;
        } },
        { id: 'convex', name: '볼록 렌즈', build: function () {
            return [stEll(48, 16, 24, 66, { backgroundColor: '#d0ebff', fillStyle: 'solid', strokeColor: '#1971c2', strokeWidth: 2.2 })];
        } },
        { id: 'concave', name: '오목 렌즈', build: function () {
            return [stLine([[42, 16], [52, 30], [56, 50], [52, 70], [42, 84], [42, 84]], '#1971c2', 2.4),
                    stLine([[66, 16], [56, 30], [52, 50], [56, 70], [66, 84]], '#1971c2', 2.4),
                    stLine([[42, 16], [66, 16]], '#1971c2', 2.4),
                    stLine([[42, 84], [66, 84]], '#1971c2', 2.4)];
        } },
        { id: 'atom', name: '원자 모형', build: function () {
            var out = [];
            var e1 = stEll(24, 30, 72, 36, { strokeColor: '#1971c2', strokeWidth: 1.8, roughness: 0 });
            e1.angle = 0;
            out.push(e1);
            var e2 = stEll(24, 30, 72, 36, { strokeColor: '#1971c2', strokeWidth: 1.8, roughness: 0 });
            e2.angle = Math.PI / 3; out.push(e2);
            var e3 = stEll(24, 30, 72, 36, { strokeColor: '#1971c2', strokeWidth: 1.8, roughness: 0 });
            e3.angle = -Math.PI / 3; out.push(e3);
            out.push(stEll(52, 40, 16, 16, { backgroundColor: '#e03131', fillStyle: 'solid', strokeColor: '#c92a2a', roughness: 0 }));
            out.push(stEll(45, 43, 6, 6, { backgroundColor: '#1971c2', fillStyle: 'solid', strokeColor: '#1971c2', roughness: 0 }));
            out.push(stEll(73, 47, 6, 6, { backgroundColor: '#2f9e44', fillStyle: 'solid', strokeColor: '#2f9e44', roughness: 0 }));
            return out;
        } },
        { id: 'arrow', name: '화살표', build: function () {
            var e = stBase('arrow', { strokeColor: '#e03131', strokeWidth: 4, roughness: 0 });
            e.points = [{ x: 0, y: 0 }, { x: 90, y: 0 }];
            e.x = 15; e.y = 50; e.width = 90; e.height = 0;
            e.startArrowhead = 'none'; e.endArrowhead = 'triangle';
            return [e];
        } }
    ];

    function buildLibrary() {
        var box = $('libItems');
        if (!box) return;
        box.innerHTML = '';
        for (var i = 0; i < STAMPS.length; i++) {
            (function (st) {
                var btn = document.createElement('button');
                btn.type = 'button'; btn.className = 'lib-item'; btn.title = st.name + ' 추가';
                var cv = document.createElement('canvas');
                var dprT = Math.min(window.devicePixelRatio || 1, 2);
                cv.width = Math.round(168 * dprT);
                cv.height = Math.round(78 * dprT);
                cv.style.height = '52px';
                var nm = document.createElement('span');
                nm.className = 'nm'; nm.textContent = st.name;
                btn.appendChild(cv); btn.appendChild(nm);
                btn.addEventListener('click', function () { insertStamp(st); });
                box.appendChild(btn);
                var list = st.build();
                var g = cv.getContext('2d');
                g.setTransform(dprT, 0, 0, dprT, 0, 0);
                drawStampThumbScaled(g, list, 168, 78);
            })(STAMPS[i]);
        }
    }
    function drawStampThumbScaled(g, list, w, h) {
        var b = boundsOf(list);
        if (!b) return;
        var pad = 8;
        var sc = Math.min((w - pad * 2) / Math.max(1, b.maxX - b.minX), (h - pad * 2) / Math.max(1, b.maxY - b.minY));
        sc = Math.min(sc, 2.2);
        g.clearRect(0, 0, w, h);
        g.save();
        g.translate(w / 2, h / 2);
        g.scale(sc, sc);
        g.translate(-(b.minX + b.maxX) / 2, -(b.minY + b.maxY) / 2);
        for (var i = 0; i < list.length; i++) drawEl(g, list[i]);
        g.restore();
    }
    function insertStamp(st) {
        var list = st.build();
        var b = boundsOf(list);
        if (!b) return;
        var maxW = 170, maxH = 140;
        var sc = Math.min(maxW / Math.max(1, b.maxX - b.minX), maxH / Math.max(1, b.maxY - b.minY));
        sc = clamp(sc, 0.4, 2.2);
        var cw = (b.minX + b.maxX) / 2, ch = (b.minY + b.maxY) / 2;
        var target = { x: (canvasW / 2 - view.x) / view.zoom, y: (canvasH / 2 - view.y) / view.zoom };
        var gid = 'g' + uid();
        var added = [];
        for (var i = 0; i < list.length; i++) {
            var el = list[i];
            el.x = target.x + (el.x - cw) * sc;
            el.y = target.y + (el.y - ch) * sc;
            el.width *= sc; el.height *= sc;
            if (el.points) {
                for (var k = 0; k < el.points.length; k++) { el.points[k].x *= sc; el.points[k].y *= sc; }
            }
            if (el.type === 'text') {
                el.fontSize *= sc;
                measureTextEl(el, 0);
            }
            el.id = uid();
            el.groupIds = [gid];
            els.push(el);
            added.push(el);
        }
        selected = {};
        for (var j = 0; j < added.length; j++) selected[added[j].id] = true;
        commit();
        closeLibOnMobile();
        toast(st.name + '을(를) 넣었습니다');
    }
    function closeLibOnMobile() {
        if (window.innerWidth <= 760) setLibOpen(false);
    }

    /* ============================================================
       패널·모달 열고 닫기
       ============================================================ */
    function isMobile() { return window.innerWidth <= 760; }
    function setPropsOpen(open) {
        ui.propsOpen = open;
        var p = $('propsPanel');
        if (!p) return;
        if (isMobile()) {
            p.classList.toggle('open', !!open);
            p.classList.remove('closed');
        } else {
            p.classList.toggle('closed', !open);
        }
        var b = $('propsToggle');
        if (b) b.setAttribute('aria-pressed', open ? 'true' : 'false');
    }
    function setLibOpen(open) {
        ui.libOpen = !!open;
        var p = $('libPanel');
        if (p) p.classList.toggle('open', !!open);
        var b = $('libToggle');
        if (b) b.setAttribute('aria-pressed', open ? 'true' : 'false');
    }
    function openModal(id) {
        var m = $(id);
        if (m) m.hidden = false;
    }
    function closeModal(id) {
        var m = $(id);
        if (m) m.hidden = true;
    }
    function closeAllModals() {
        closeModal('exportModal'); closeModal('menuModal'); closeModal('helpModal');
    }
    function syncMenuLabels() {
        var a = $('mmGridR'), b = $('mmSnapR'), c = $('mmDarkR');
        if (a) a.textContent = ui.grid ? '켜짐' : '꺼짐';
        if (b) b.textContent = ui.snap ? '켜짐' : '꺼짐';
        if (c) c.textContent = ui.theme === 'dark' ? '켜짐' : '꺼짐';
        var gb = $('gridBtn'), sb = $('snapBtn');
        if (gb) { gb.classList.toggle('on', ui.grid); gb.setAttribute('aria-pressed', ui.grid ? 'true' : 'false'); }
        if (sb) { sb.classList.toggle('on', ui.snap); sb.setAttribute('aria-pressed', ui.snap ? 'true' : 'false'); }
    }
    function storageKB() {
        var total = 0;
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(LS_PREFIX) === 0) total += (localStorage.getItem(k) || '').length;
            }
        } catch (e) {}
        return Math.round(total / 1024);
    }
    function openExport() {
        var list = $('exportSel').checked ? selectedEls() : els;
        var st = $('exportStat');
        if (st) st.textContent = '보드: ' + (boards.filter(function (b) { return b.id === activeId; })[0] || {}).name +
            ' · 요소 ' + list.length + '개 · 저장 ' + storageKB() + 'KB';
        openModal('exportModal');
    }
    function openMenu() {
        syncMenuLabels();
        var st = $('mmStats');
        if (st) st.textContent = '보드 ' + boards.length + '개 · 요소 ' + els.length + '개 · 이 브라우저 저장 ' + storageKB() + 'KB';
        openModal('menuModal');
    }

    /* ============================================================
       요소 편집 명령
       ============================================================ */
    function deleteSelection() {
        var sel = selectedEls();
        if (!sel.length) return;
        removeEls(sel);
        commit();
        toast('삭제했습니다');
    }
    function duplicateSelection() {
        if (!selectedEls().length) return;
        var sel = selectionWithLabels();
        var list = deepCopy(sel), idMap = {}, gmap = {}, i;
        for (i = 0; i < list.length; i++) idMap[list[i].id] = uid();
        for (i = 0; i < list.length; i++) {
            var el = list[i];
            el.id = idMap[el.id];
            if (el.groupIds) el.groupIds = el.groupIds.map(function (g) { if (!gmap[g]) gmap[g] = 'g' + uid(); return gmap[g]; });
            if (el.containerId && idMap[el.containerId]) el.containerId = idMap[el.containerId];
            if (el.startBinding && el.startBinding.elementId && idMap[el.startBinding.elementId]) el.startBinding.elementId = idMap[el.startBinding.elementId];
            else if (el.startBinding) el.startBinding = null;
            if (el.endBinding && el.endBinding.elementId && idMap[el.endBinding.elementId]) el.endBinding.elementId = idMap[el.endBinding.elementId];
            else if (el.endBinding) el.endBinding = null;
            if (el.boundElements) {
                el.boundElements = el.boundElements.map(function (b) { return { type: b.type, id: idMap[b.id] || b.id }; });
            }
            el.x += 24; el.y += 24;
            els.push(el);
        }
        selected = {};
        for (i = 0; i < list.length; i++) selected[list[i].id] = true;
        commit();
        toast('복제했습니다');
    }
    function toggleLock() {
        var sel = selectedEls();
        if (!sel.length) return;
        var lock = !sel[0].locked;
        for (var i = 0; i < sel.length; i++) sel[i].locked = lock;
        if (lock) clearSel();
        commit();
        toast(lock ? '잠갔습니다' : '잠금을 풀었습니다');
    }
    function unlockAll() {
        var n = 0;
        for (var i = 0; i < els.length; i++) if (els[i].locked) { els[i].locked = false; n++; }
        commit();
        toast(n ? n + '개 요소의 잠금을 풀었습니다' : '잠긴 요소가 없습니다');
    }
    function groupSel() {
        var sel = selectedEls();
        if (sel.length < 2) { toast('두 개 이상 골라야 그룹으로 묶을 수 있습니다'); return; }
        var gid = 'g' + uid();
        for (var i = 0; i < sel.length; i++) if (sel[i].groupIds.indexOf(gid) < 0) sel[i].groupIds.push(gid);
        commit();
        toast('그룹으로 묶었습니다');
    }
    function ungroupSel() {
        var sel = selectedEls();
        if (!sel.length) return;
        var changed = false;
        for (var i = 0; i < sel.length; i++) if (sel[i].groupIds.length) { sel[i].groupIds = []; changed = true; }
        commit();
        toast(changed ? '그룹을 풀었습니다' : '그룹이 아닙니다');
    }
    function reorder(dir) {
        var sel = selectedEls();
        if (!sel.length) return;
        var set = {}, i;
        for (i = 0; i < sel.length; i++) set[sel[i].id] = true;
        var others = els.filter(function (e) { return !set[e.id]; });
        var picked = els.filter(function (e) { return set[e.id]; });
        if (dir === 'front') els = others.concat(picked);
        else if (dir === 'back') els = picked.concat(others);
        else if (dir === 'forward') {
            for (i = els.length - 2; i >= 0; i--) {
                if (set[els[i].id] && !set[els[i + 1].id]) {
                    var t = els[i]; els[i] = els[i + 1]; els[i + 1] = t;
                }
            }
        } else if (dir === 'backward') {
            for (i = 1; i < els.length; i++) {
                if (set[els[i].id] && !set[els[i - 1].id]) {
                    var u = els[i]; els[i] = els[i - 1]; els[i - 1] = u;
                }
            }
        }
        commit();
    }

    /* ============================================================
       복사 · 붙여넣기
       ============================================================ */
    function copySelection(cut) {
        if (!selectedEls().length) { toast('먼저 요소를 고르세요'); return; }
        var sel = selectionWithLabels();
        clip = { els: deepCopy(sel), files: {} };
        for (var i = 0; i < sel.length; i++) {
            if (sel[i].type === 'image' && files[sel[i].fileId]) clip.files[sel[i].fileId] = deepCopy(files[sel[i].fileId]);
        }
        var data = { type: 'excalidraw', version: 2, elements: clip.els, files: clip.files };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try { navigator.clipboard.writeText(JSON.stringify(data)).catch(function () {}); } catch (e) {}
        }
        if (cut) { removeEls(sel); commit(); toast('잘라냈습니다'); }
        else toast('복사했습니다');
    }
    function pasteClip() {
        if (!clip || !clip.els || !clip.els.length) { toast('붙여넣을 것이 없습니다'); return; }
        if (clip.files) for (var k in clip.files) files[k] = deepCopy(clip.files[k]);
        pasteElements(deepCopy(clip.els));
    }
    function pasteElements(list) {
        var idMap = {}, gmap = {}, i, el;
        for (i = 0; i < list.length; i++) idMap[list[i].id] = uid();
        for (i = 0; i < list.length; i++) {
            el = list[i];
            el.id = idMap[el.id];
            if (el.groupIds) el.groupIds = el.groupIds.map(function (g) { if (!gmap[g]) gmap[g] = 'g' + uid(); return gmap[g]; });
            if (el.containerId && idMap[el.containerId]) el.containerId = idMap[el.containerId];
            if (el.startBinding && el.startBinding.elementId) {
                if (idMap[el.startBinding.elementId]) el.startBinding.elementId = idMap[el.startBinding.elementId];
                else el.startBinding = null;
            }
            if (el.endBinding && el.endBinding.elementId) {
                if (idMap[el.endBinding.elementId]) el.endBinding.elementId = idMap[el.endBinding.elementId];
                else el.endBinding = null;
            }
            if (el.boundElements) el.boundElements = el.boundElements.map(function (b) { return { type: b.type, id: idMap[b.id] || b.id }; });
            el.x += 24; el.y += 24;
            els.push(el);
        }
        selected = {};
        for (i = 0; i < list.length; i++) selected[list[i].id] = true;
        commit();
        toast(list.length + '개 요소를 붙여넣었습니다');
    }

    /* ============================================================
       이미지 넣기
       ============================================================ */
    function addImageFile(file, at) {
        if (!file || !/^image\//.test(file.type)) return;
        var fr = new FileReader();
        fr.onload = function () {
            var src = String(fr.result || '');
            var im = new Image();
            im.onload = function () {
                var w = im.naturalWidth || 480, h = im.naturalHeight || 360;
                var maxDim = 1800;
                if (Math.max(w, h) > maxDim || src.length > 1100000) {
                    var k = Math.min(1, maxDim / Math.max(w, h));
                    var cvt = document.createElement('canvas');
                    cvt.width = Math.max(1, Math.round(w * k));
                    cvt.height = Math.max(1, Math.round(h * k));
                    var g2 = cvt.getContext('2d');
                    g2.fillStyle = '#fff'; g2.fillRect(0, 0, cvt.width, cvt.height);
                    g2.drawImage(im, 0, 0, cvt.width, cvt.height);
                    src = cvt.toDataURL('image/jpeg', 0.87);
                    w = cvt.width; h = cvt.height;
                }
                var sc = Math.min(1, 460 / w, 380 / h);
                var iw = Math.max(24, w * sc), ih = Math.max(24, h * sc);
                var center = at || { x: (canvasW / 2 - view.x) / view.zoom, y: (canvasH / 2 - view.y) / view.zoom };
                var el = baseEl('image', center.x - iw / 2, center.y - ih / 2, iw, ih);
                el.strokeColor = 'transparent';
                el.backgroundColor = 'transparent';
                el.roughness = 0;
                el.fileId = 'f' + uid();
                files[el.fileId] = { id: el.fileId, mimeType: 'image/jpeg', dataURL: src, created: Date.now() };
                imgCache = imgCache || {};
                els.push(el);
                selectOnly(el);
                commit();
                toast('이미지를 넣었습니다');
            };
            im.onerror = function () { toast('이미지를 읽지 못했습니다'); };
            im.src = src;
        };
        fr.onerror = function () { toast('파일을 읽지 못했습니다'); };
        fr.readAsDataURL(file);
    }
    function addImageFiles(fl, at) {
        if (!fl || !fl.length) return;
        for (var i = 0; i < fl.length; i++) {
            var p = at ? { x: at.x + i * 22, y: at.y + i * 22 } : null;
            addImageFile(fl[i], p);
        }
    }

    /* ============================================================
       내보내기 (PNG · SVG · .excalidraw)
       ============================================================ */
    function exportList() {
        var box = $('exportSel');
        return (box && box.checked) ? selectedEls() : els;
    }
    function activeBoardName() {
        for (var i = 0; i < boards.length; i++) if (boards[i].id === activeId) return boards[i].name;
        return '화이트보드';
    }
    function fileName(ext) {
        var d = new Date();
        var pad = function (n) { return (n < 10 ? '0' : '') + n; };
        var name = activeBoardName().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 40) || '화이트보드';
        return name + '-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.' + ext;
    }
    function download(blob, name) {
        try {
            var a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = name;
            document.body.appendChild(a);
            a.click();
            setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
            toast(name + ' 저장');
        } catch (e) { toast('저장하지 못했습니다'); }
    }
    function ensureImages(list, cb) {
        var need = false, i, el, im;
        for (i = 0; i < list.length; i++) {
            el = list[i];
            if (el.type === 'image' && files[el.fileId]) {
                im = imgCache[el.fileId];
                if (!im) im = imgOf(el);
                if (!im || !im.complete || !im.naturalWidth) need = true;
            }
        }
        if (!need) { cb(); return; }
        var t0 = Date.now();
        var timer = setInterval(function () {
            var ok = true, k, e2, i2;
            for (k = 0; k < list.length; k++) {
                e2 = list[k];
                if (e2.type === 'image' && files[e2.fileId]) {
                    i2 = imgCache[e2.fileId];
                    if (!i2 || !i2.complete || !i2.naturalWidth) ok = false;
                }
            }
            if (ok || Date.now() - t0 > 3000) { clearInterval(timer); cb(); }
        }, 90);
    }
    function sceneCanvas(list, transparent, scale, pad) {
        var b = boundsOf(list);
        if (!b) return null;
        var wWorld = Math.max(1, b.maxX - b.minX), hWorld = Math.max(1, b.maxY - b.minY);
        var sc = scale || 2;
        var maxPx = 8000;
        if (wWorld * sc > maxPx || hWorld * sc > maxPx) sc = Math.min(maxPx / wWorld, maxPx / hWorld);
        var w = Math.max(2, Math.ceil((wWorld + pad * 2) * sc));
        var h = Math.max(2, Math.ceil((hWorld + pad * 2) * sc));
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        var g = cv.getContext('2d');
        if (!transparent) {
            g.fillStyle = ui.theme === 'dark' ? '#121b20' : '#ffffff';
            g.fillRect(0, 0, w, h);
        }
        g.setTransform(sc, 0, 0, sc, 0, 0);
        g.translate(-b.minX + pad, -b.minY + pad);
        for (var i = 0; i < list.length; i++) drawEl(g, list[i]);
        return cv;
    }
    function exportPNG(transparent) {
        var list = exportList();
        if (!list.length) { toast('내보낼 요소가 없습니다'); return; }
        ensureImages(list, function () {
            var cv = sceneCanvas(list, transparent, 2, 24);
            if (!cv) { toast('내보낼 요소가 없습니다'); return; }
            if (cv.toBlob) {
                cv.toBlob(function (blob) {
                    if (!blob) { toast('PNG를 만들지 못했습니다'); return; }
                    download(blob, fileName('png'));
                }, 'image/png');
            } else {
                var a = document.createElement('a');
                a.href = cv.toDataURL('image/png');
                a.download = fileName('png');
                a.click();
            }
            closeModal('exportModal');
        });
    }
    function copyPNG() {
        var list = exportList();
        if (!list.length) { toast('복사할 요소가 없습니다'); return; }
        if (!navigator.clipboard || !window.ClipboardItem) { toast('이 브라우저는 이미지 복사를 지원하지 않습니다. PNG로 저장해 주세요'); return; }
        ensureImages(list, function () {
            var cv = sceneCanvas(list, true, 2, 24);
            if (!cv) return;
            cv.toBlob(function (blob) {
                if (!blob) { toast('복사하지 못했습니다'); return; }
                try {
                    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () {
                        toast('이미지를 복사했습니다');
                    }, function () { toast('이미지 복사가 막혀 있습니다. PNG로 저장해 주세요'); });
                } catch (e) { toast('이미지 복사가 막혀 있습니다. PNG로 저장해 주세요'); }
            }, 'image/png');
        });
    }
    function filesFor(list) {
        var out = {}, i, el;
        for (i = 0; i < list.length; i++) {
            el = list[i];
            if (el.type === 'image' && el.fileId && files[el.fileId]) out[el.fileId] = files[el.fileId];
        }
        return out;
    }
    function excalidrawData(list) {
        return {
            type: 'excalidraw', version: 2,
            source: 'https://chaneww.github.io/class/whiteboard.html',
            elements: JSON.parse(serializeEls(list)).map(function (o) {
                if (o.type === 'image') { o.status = 'saved'; o.scale = [1, 1]; }
                return o;
            }),
            appState: {
                gridSize: 20,
                viewBackgroundColor: ui.theme === 'dark' ? '#121b20' : '#ffffff',
                currentItemStrokeColor: style.strokeColor,
                currentItemBackgroundColor: style.backgroundColor,
                currentItemFillStyle: style.fillStyle,
                currentItemStrokeWidth: style.strokeWidth,
                currentItemRoughness: style.roughness
            },
            files: filesFor(list)
        };
    }
    function exportJSON() {
        var list = exportList();
        if (!list.length) { toast('내보낼 요소가 없습니다'); return; }
        var data = excalidrawData(list);
        download(new Blob([JSON.stringify(data)], { type: 'application/json' }), fileName('excalidraw'));
        closeModal('exportModal');
    }
    function copyJSON() {
        var list = exportList();
        if (!list.length) { toast('복사할 요소가 없습니다'); return; }
        var txt = JSON.stringify(excalidrawData(list));
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () { toast('JSON을 복사했습니다'); }, function () { toast('복사하지 못했습니다'); });
        } else toast('이 브라우저에서는 복사할 수 없습니다');
    }

    /* ---------------- SVG 내보내기 ---------------- */
    function basePathD(el) {
        var x = el.x, y = el.y, w = el.width, h = el.height, r = Math.min(cornerRadius(el), w / 2, h / 2), i, d, pts;
        if (el.type === 'rectangle') {
            if (r < 1) return 'M' + x + ' ' + y + 'H' + (x + w) + 'V' + (y + h) + 'H' + x + 'Z';
            return 'M' + (x + r) + ' ' + y + 'H' + (x + w - r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + w) + ' ' + (y + r) +
                'V' + (y + h - r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + w - r) + ' ' + (y + h) +
                'H' + (x + r) + 'A' + r + ' ' + r + ' 0 0 1 ' + x + ' ' + (y + h - r) +
                'V' + (y + r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + r) + ' ' + y + 'Z';
        }
        if (el.type === 'ellipse') {
            return 'M' + x + ' ' + (y + h / 2) + 'A' + (w / 2) + ' ' + (h / 2) + ' 0 1 0 ' + (x + w) + ' ' + (y + h / 2) +
                'A' + (w / 2) + ' ' + (h / 2) + ' 0 1 0 ' + x + ' ' + (y + h / 2) + 'Z';
        }
        pts = outlineLocal(el);
        d = '';
        for (i = 0; i < pts.length; i++) d += (i === 0 ? 'M' : 'L') + (x + pts[i].x) + ' ' + (y + pts[i].y) + ' ';
        return d + 'Z';
    }
    function smoothD(pts, closed) {
        if (!pts.length) return '';
        var d = 'M' + pts[0].x + ' ' + pts[0].y, i, mx, my;
        for (i = 1; i < pts.length - 1; i++) {
            mx = (pts[i].x + pts[i + 1].x) / 2;
            my = (pts[i].y + pts[i + 1].y) / 2;
            d += 'Q' + pts[i].x + ' ' + pts[i].y + ' ' + mx + ' ' + my + ' ';
        }
        d += 'L' + pts[pts.length - 1].x + ' ' + pts[pts.length - 1].y;
        if (closed) d += ' Z';
        return d;
    }
    function roughD(el, pts, closed) {
        var amp = roughAmp(el), rand = rng(el.seed), jp = [], i;
        for (i = 0; i < pts.length; i++) jp.push({ x: pts[i].x + (rand() - 0.5) * amp, y: pts[i].y + (rand() - 0.5) * amp });
        return smoothD(jp, closed);
    }
    function svgDash(el) {
        if (el.strokeStyle === 'dashed') return ' stroke-dasharray="' + (el.strokeWidth * 4 + 4) + ' ' + (el.strokeWidth * 2.5 + 5) + '"';
        if (el.strokeStyle === 'dotted') return ' stroke-dasharray="1.5 ' + (el.strokeWidth * 2 + 4) + '" stroke-linecap="round"';
        return '';
    }
    function svgHatch(el, clipId) {
        var x = el.x, y = el.y, w = el.width, h = el.height;
        var cx = x + w / 2, cy = y + h / 2;
        var spacing = Math.max(4, 5 + el.strokeWidth * 3.2 + (el.roughness ? 1.4 : 0));
        var diag = Math.sqrt(w * w + h * h) / 2 + spacing * 2;
        var angles = el.fillStyle === 'cross-hatch' ? [Math.PI / 4, -Math.PI / 4] : [-Math.PI / 5];
        var out = '<g clip-path="url(#' + clipId + ')" stroke="' + escXml(el.backgroundColor) + '" stroke-width="' + Math.max(0.8, el.strokeWidth * 0.85) + '">';
        var rand = rng(el.seed + 11);
        for (var a = 0; a < angles.length; a++) {
            var ang = angles[a], ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
            for (var t = -diag; t <= diag; t += spacing) {
                var ox = cx + nx * t, oy = cy + ny * t;
                var j = el.roughness > 0 ? roughAmp(el) * 0.8 : 0;
                var x1 = ox - ux * diag, y1 = oy - uy * diag, x2 = ox + ux * diag, y2 = oy + uy * diag;
                out += '<line x1="' + (x1 + (rand() - 0.5) * j) + '" y1="' + (y1 + (rand() - 0.5) * j) +
                    '" x2="' + (x2 + (rand() - 0.5) * j) + '" y2="' + (y2 + (rand() - 0.5) * j) + '"/>';
            }
        }
        return out + '</g>';
    }
    function svgArrowhead(tip, from, type, color, lw) {
        if (!type || type === 'none') return '';
        var dx = tip.x - from.x, dy = tip.y - from.y, l = Math.sqrt(dx * dx + dy * dy) || 1;
        dx /= l; dy /= l;
        var s = 9 + lw * 2.6, c = escXml(color);
        if (type === 'triangle') {
            return '<path d="M' + tip.x + ' ' + tip.y + ' L' + (tip.x - dx * s - dy * s * 0.5) + ' ' + (tip.y - dy * s + dx * s * 0.5) +
                ' L' + (tip.x - dx * s + dy * s * 0.5) + ' ' + (tip.y - dy * s - dx * s * 0.5) + ' Z" fill="' + c + '"/>';
        }
        if (type === 'arrow') {
            return '<path d="M' + (tip.x - dx * s - dy * s * 0.55) + ' ' + (tip.y - dy * s + dx * s * 0.55) + ' L' + tip.x + ' ' + tip.y +
                ' L' + (tip.x - dx * s + dy * s * 0.55) + ' ' + (tip.y - dy * s - dx * s * 0.55) + '" fill="none" stroke="' + c + '" stroke-width="' + lw + '"/>';
        }
        if (type === 'bar') {
            return '<line x1="' + (tip.x - dy * s * 0.6) + '" y1="' + (tip.y + dx * s * 0.6) + '" x2="' + (tip.x + dy * s * 0.6) + '" y2="' + (tip.y - dx * s * 0.6) + '" stroke="' + c + '" stroke-width="' + lw + '"/>';
        }
        if (type === 'dot') return '<circle cx="' + tip.x + '" cy="' + tip.y + '" r="' + Math.max(2.5, lw * 1.7) + '" fill="' + c + '"/>';
        return '';
    }
    function svgTextEl(el) {
        var lines = textLines(el), lh = el.fontSize * (el.lineHeight || 1.25);
        var out = '<text font-family="' + escXml(fontCss(el.fontFamily)) + '" font-size="' + el.fontSize + '" fill="' + escXml(inkColor(el.strokeColor)) + '" xml:space="preserve">';
        for (var i = 0; i < lines.length; i++) {
            var lw = measureW(lines[i], el.fontSize, el.fontFamily);
            var x = el.x;
            if (el.textAlign === 'center') x = el.x + (el.width - lw) / 2;
            else if (el.textAlign === 'right') x = el.x + el.width - lw;
            out += '<tspan x="' + x + '" y="' + (el.y + el.fontSize * 0.82 + i * lh) + '">' + escXml(lines[i] || ' ') + '</tspan>';
        }
        return out + '</text>';
    }
    function svgEl(el) {
        var parts = [], tr = el.angle ? ' transform="rotate(' + (el.angle * 180 / Math.PI) + ' ' + (el.x + el.width / 2) + ' ' + (el.y + el.height / 2) + ')"' : '';
        var alpha = (el.opacity == null ? 100 : el.opacity) / 100;
        var i;
        if (el.type === 'text') parts.push(svgTextEl(el));
        else if (el.type === 'image') {
            var f = files[el.fileId];
            if (f) parts.push('<image x="' + el.x + '" y="' + el.y + '" width="' + el.width + '" height="' + el.height + '" href="' + escXml(f.dataURL) + '" preserveAspectRatio="none"/>');
        } else if (el.type === 'line' || el.type === 'arrow' || el.type === 'freedraw') {
            var pts = pointsToWorld(el);
            var d = el.type === 'freedraw' ? smoothD(pts, false) : (el.roughness > 0 ? roughD(el, pts, false) : smoothD(pts, false));
            parts.push('<path d="' + d + '" fill="none" stroke="' + escXml(inkColor(el.strokeColor)) + '" stroke-width="' + el.strokeWidth +
                '" stroke-linejoin="round" stroke-linecap="round"' + svgDash(el) + '/>');
            if (el.type === 'arrow' && pts.length > 1) {
                var a1 = svgArrowhead(pts[0], pts[1], el.startArrowhead, inkColor(el.strokeColor), el.strokeWidth);
                var a2 = svgArrowhead(pts[pts.length - 1], pts[pts.length - 2], el.endArrowhead, inkColor(el.strokeColor), el.strokeWidth);
                if (a1) parts.push(a1);
                if (a2) parts.push(a2);
            }
        } else {
            var base = basePathD(el);
            if (hasFill(el)) {
                if (el.fillStyle === 'solid') {
                    parts.push('<path d="' + base + '" fill="' + escXml(el.backgroundColor) + '" stroke="none"/>');
                } else {
                    var cid = 'c' + String(el.id).replace(/[^a-zA-Z0-9_-]/g, '');
                    parts.push('<clipPath id="' + cid + '"><path d="' + base + '"/></clipPath>');
                    parts.push(svgHatch(el, cid));
                }
            }
            var pd = el.roughness > 0 ? roughD(el, outlinePts(el), true) : base;
            parts.push('<path d="' + pd + '" fill="none" stroke="' + escXml(inkColor(el.strokeColor)) + '" stroke-width="' + el.strokeWidth +
                '" stroke-linejoin="round" stroke-linecap="round"' + svgDash(el) + '/>');
        }
        return '<g opacity="' + alpha + '"' + tr + '>' + parts.join('') + '</g>';
    }
    function exportSVG() {
        var list = exportList();
        if (!list.length) { toast('내보낼 요소가 없습니다'); return; }
        var b = boundsOf(list), pad = 24;
        var w = Math.max(1, b.maxX - b.minX) + pad * 2, h = Math.max(1, b.maxY - b.minY) + pad * 2;
        var out = ['<?xml version="1.0" encoding="UTF-8"?>',
            '<svg xmlns="http://www.w3.org/2000/svg" width="' + Math.round(w) + '" height="' + Math.round(h) + '" viewBox="' +
            (b.minX - pad) + ' ' + (b.minY - pad) + ' ' + w + ' ' + h + '">'];
        out.push('<rect x="' + (b.minX - pad) + '" y="' + (b.minY - pad) + '" width="' + w + '" height="' + h + '" fill="' +
            (ui.theme === 'dark' ? '#121b20' : '#ffffff') + '"/>');
        for (var i = 0; i < list.length; i++) out.push(svgEl(list[i]));
        out.push('</svg>');
        download(new Blob([out.join('\n')], { type: 'image/svg+xml' }), fileName('svg'));
        closeModal('exportModal');
    }

    /* ---------------- 불러오기 ---------------- */
    var ALLOWED_TYPES = ['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'image'];
    function importData(data) {
        var list = (data && data.elements) || (Array.isArray(data) ? data : null);
        if (!list || !list.length) { toast('불러올 요소가 없습니다'); return; }
        if (els.length && !window.confirm('지금 보드의 요소를 불러온 파일로 바꿀까요?\n(먼저 필요하면 .excalidraw로 내보내 두세요.)')) return;
        var mapped = [], skipped = 0, i, o;
        for (i = 0; i < list.length; i++) {
            o = list[i];
            if (!o || ALLOWED_TYPES.indexOf(o.type) < 0) { skipped++; continue; }
            mapped.push(o);
        }
        if (!mapped.length) { toast('지원하는 요소가 없습니다'); return; }
        if (data && data.files && typeof data.files === 'object') {
            for (var k in data.files) {
                if (data.files[k] && data.files[k].dataURL) files[k] = data.files[k];
            }
        }
        els = mapped;
        selected = {}; imgCache = {};
        sanitizeEls();
        remeasureAll();
        fitView();
        resetHistory();
        commit();
        saveNow();
        hideHint();
        toast(mapped.length + '개 요소를 불러왔습니다' + (skipped ? ' (' + skipped + '개 미지원 제외)' : ''));
    }
    function importFile(file) {
        if (!file) return;
        var fr = new FileReader();
        fr.onload = function () {
            try { importData(JSON.parse(String(fr.result || ''))); }
            catch (e) { toast('파일 형식을 읽지 못했습니다'); }
        };
        fr.onerror = function () { toast('파일을 읽지 못했습니다'); };
        fr.readAsText(file);
    }

    /* ============================================================
       키보드
       ============================================================ */
    var NUM_TOOL = { '1': 'select', '2': 'hand', '3': 'rectangle', '4': 'diamond', '5': 'ellipse', '6': 'arrow', '7': 'line', '8': 'draw', '9': 'text', '0': 'image' };
    var KEY_TOOL = { v: 'select', h: 'hand', r: 'rectangle', d: 'diamond', o: 'ellipse', a: 'arrow', l: 'line', p: 'draw', t: 'text', e: 'eraser', k: 'laser' };
    var nudgeTimer = null;
    function scheduleNudgeCommit() {
        clearTimeout(nudgeTimer);
        nudgeTimer = setTimeout(function () { commit(); }, 500);
    }
    function toggleGrid() {
        ui.grid = !ui.grid;
        syncMenuLabels();
        queueRender();
        queueSave();
    }
    function toggleSnap() {
        ui.snap = !ui.snap;
        syncMenuLabels();
        toast(ui.snap ? '격자에 맞춰 그립니다' : '자유롭게 그립니다');
    }
    function toggleLockTool() {
        ui.lockTool = !ui.lockTool;
        var b = $('lockToolBtn'), g = $('lockToolGlyph');
        if (b) { b.classList.toggle('on', ui.lockTool); b.setAttribute('aria-pressed', ui.lockTool ? 'true' : 'false'); }
        if (g) g.textContent = ui.lockTool ? '🔒' : '🔓';
        toast(ui.lockTool ? '도구를 잠갔습니다 · 계속 같은 도구로 그립니다' : '도구 잠금을 풀었습니다');
    }
    function modalOpen() {
        var ids = ['exportModal', 'menuModal', 'helpModal'];
        for (var i = 0; i < ids.length; i++) {
            var m = $(ids[i]);
            if (m && !m.hidden) return true;
        }
        return false;
    }
    function onKeyDown(e) {
        var tgt = e.target || {};
        var tag = String(tgt.tagName || '').toLowerCase();
        var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || tgt.isContentEditable;

        if (e.key === 'Escape') {
            if (modalOpen()) { closeAllModals(); return; }
            if (textCtx) { e.preventDefault(); commitText(); return; }
            if (drag) { drag = null; draft = null; queueRender(); return; }
            if (ui.libOpen) { setLibOpen(false); return; }
            clearSel();
            return;
        }
        if (typing) return;
        if (e.code === 'Space') {
            if (!spaceDown) { spaceDown = true; stage.classList.add('spacepan'); }
            e.preventDefault();
            return;
        }
        var key = e.key, lower = key.toLowerCase();
        if (e.ctrlKey || e.metaKey) {
            if (lower === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
            if (lower === 'y') { e.preventDefault(); redo(); return; }
            if (lower === 'c') { e.preventDefault(); copySelection(false); return; }
            if (lower === 'x') { e.preventDefault(); copySelection(true); return; }
            if (lower === 'v') { e.preventDefault(); pasteClip(); return; }
            if (lower === 'd') { e.preventDefault(); duplicateSelection(); return; }
            if (lower === 'a') { e.preventDefault(); selectAll(); return; }
            if (lower === 'g') { e.preventDefault(); if (e.shiftKey) ungroupSel(); else groupSel(); return; }
            if (lower === 's') { e.preventDefault(); saveNow(); toast('이 브라우저에 저장했습니다'); return; }
            if (key === ']') { e.preventDefault(); reorder(e.shiftKey ? 'front' : 'forward'); return; }
            if (key === '[') { e.preventDefault(); reorder(e.shiftKey ? 'back' : 'backward'); return; }
            if (key === '=' || key === '+') { e.preventDefault(); zoomBy(1.15); return; }
            if (key === '-' || key === '_') { e.preventDefault(); zoomBy(1 / 1.15); return; }
            if (key === '0') { e.preventDefault(); setZoom(1); return; }
            return;
        }
        if (e.shiftKey && (key === '!' || (e.code === 'Digit1'))) { e.preventDefault(); fitView(); return; }
        if (key === 'Delete' || key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
        if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
            var sel = selectedEls();
            if (!sel.length) return;
            e.preventDefault();
            var step = e.shiftKey ? 10 : 1;
            var dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
            var dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
            for (var i = 0; i < sel.length; i++) {
                if (sel[i].locked) continue;
                if (sel[i].type === 'arrow') { sel[i].startBinding = null; sel[i].endBinding = null; }
                sel[i].x += dx; sel[i].y += dy;
                if (isContainerType(sel[i])) layoutLabel(sel[i]);
            }
            syncArrows();
            queueRender();
            scheduleNudgeCommit();
            return;
        }
        if (lower === 'q') { toggleLockTool(); return; }
        if (NUM_TOOL[key]) { setTool(NUM_TOOL[key]); return; }
        if (KEY_TOOL[lower]) { setTool(KEY_TOOL[lower]); return; }
        if (key === '?') { openModal('helpModal'); }
    }
    function onKeyUp(e) {
        if (e.code === 'Space') { spaceDown = false; stage.classList.remove('spacepan'); }
    }

    /* ============================================================
       이벤트 연결
       ============================================================ */
    function onDblClick(e) {
        if (ui.tool !== 'select') return;
        var wp = worldPt(e);
        var hit = hitTest(wp.x, wp.y);
        hideHint();
        if (hit && hit.type === 'text' && hit.containerId) {
            var hostD = elById(hit.containerId);
            if (hostD) hit = hostD;
        }
        if (hit) {
            if (hit.type === 'text') { selectOnly(hit); openEditor(hit, false); }
            else if (isContainerType(hit)) { selectOnly(hit); openEditor(hit, false); }
        } else {
            createTextAt(wp);
        }
    }
    function wire() {
        canvas.addEventListener('pointerdown', onDown);
        canvas.addEventListener('pointermove', onMove);
        canvas.addEventListener('pointerup', onUp);
        canvas.addEventListener('pointercancel', onCancel);
        canvas.addEventListener('wheel', onWheel, { passive: false });
        canvas.addEventListener('dblclick', onDblClick);

        /* 도구 모음 */
        $('toolbar').addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('.tb[data-tool]') : null;
            if (!b) return;
            setTool(b.getAttribute('data-tool'));
        });
        $('lockToolBtn').addEventListener('click', toggleLockTool);
        $('libToggle').addEventListener('click', function () { setLibOpen(!ui.libOpen); });
        $('libClose').addEventListener('click', function () { setLibOpen(false); });
        $('propsToggle').addEventListener('click', function () {
            setPropsOpen(isMobile() ? !$('propsPanel').classList.contains('open') : $('propsPanel').classList.contains('closed'));
        });
        $('propsClose').addEventListener('click', function () { setPropsOpen(false); });

        /* 줌 */
        $('undoBtn').addEventListener('click', undo);
        $('redoBtn').addEventListener('click', redo);
        $('zoomOutBtn').addEventListener('click', function () { zoomBy(1 / 1.15); });
        $('zoomInBtn').addEventListener('click', function () { zoomBy(1.15); });
        $('zoomLabel').addEventListener('click', function () { setZoom(1); });
        $('zoomFitBtn').addEventListener('click', fitView);
        $('gridBtn').addEventListener('click', toggleGrid);
        $('snapBtn').addEventListener('click', toggleSnap);
        $('canvasThemeBtn').addEventListener('click', toggleTheme);
        $('themeToggle').addEventListener('click', toggleTheme);

        /* 보드 */
        $('newBoardBtn').addEventListener('click', newBoard);
        $('openBtn').addEventListener('click', function () { $('openInput').click(); });
        $('exportBtn').addEventListener('click', openExport);
        $('menuBtn').addEventListener('click', openMenu);

        /* 스타일 패널 */
        segWire('fillBtns', 'data-fillstyle', function (v) { setProp('fillStyle', v); });
        segWire('widthBtns', 'data-width', function (v) { setProp('strokeWidth', +v); });
        segWire('styleBtns', 'data-sstyle', function (v) { setProp('strokeStyle', v); });
        segWire('roughBtns', 'data-rough', function (v) { setProp('roughness', +v); });
        segWire('edgeBtns', 'data-edge', function (v) { setProp('edge', v); });
        segWire('fsizeBtns', 'data-fsize', function (v) { setProp('fontSize', +v); });
        segWire('alignBtns', 'data-align', function (v) { setProp('textAlign', v); });
        $('strokeCustom').addEventListener('change', function () { setProp('strokeColor', this.value); });
        $('bgCustom').addEventListener('change', function () { setProp('backgroundColor', this.value); });

        $('arrowStart').addEventListener('change', function () {
            var v = this.value, sel = selectedEls();
            if (sel.length) {
                for (var i = 0; i < sel.length; i++) if (!sel[i].locked) sel[i].startArrowhead = v;
                commit();
            } else { style.arrowStart = v; syncPanel(); }
        });
        $('arrowEnd').addEventListener('change', function () {
            var v = this.value, sel = selectedEls();
            if (sel.length) {
                for (var i = 0; i < sel.length; i++) if (!sel[i].locked) sel[i].endArrowhead = v;
                commit();
            } else { style.arrowEnd = v; syncPanel(); }
        });
        $('fontFamily').addEventListener('change', function () {
            var v = +this.value, sel = selectedEls();
            if (sel.length) {
                for (var i = 0; i < sel.length; i++) {
                    if (sel[i].locked) continue;
                    sel[i].fontFamily = v;
                    if (sel[i].type === 'text') measureTextEl(sel[i], sel[i].containerId ? Math.max(20, sel[i].width) : 0);
                    if (isContainerType(sel[i])) layoutLabel(sel[i]);
                }
                commit();
            } else { style.fontFamily = v; syncPanel(); }
        });
        var or = $('opacityRange');
        or.addEventListener('input', function () {
            var v = +this.value, sel = selectedEls();
            $('opacityVal').textContent = v + '%';
            if (sel.length) {
                for (var i = 0; i < sel.length; i++) if (!sel[i].locked) sel[i].opacity = v;
                queueRender();
            } else style.opacity = v;
        });
        or.addEventListener('change', function () {
            if (selectedEls().length) commit(); else syncPanel();
        });
        $('layerBtns').addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('button[data-layer]') : null;
            if (!b) return;
            reorder(b.getAttribute('data-layer'));
        });
        $('lockSelBtn').addEventListener('click', toggleLock);
        $('dupSelBtn').addEventListener('click', duplicateSelection);
        $('delSelBtn').addEventListener('click', deleteSelection);

        /* 내보내기 */
        $('exPng').addEventListener('click', function () { exportPNG(false); });
        $('exPngT').addEventListener('click', function () { exportPNG(true); });
        $('exSvg').addEventListener('click', exportSVG);
        $('exJson').addEventListener('click', exportJSON);
        $('exClip').addEventListener('click', copyPNG);
        $('exCopyJson').addEventListener('click', copyJSON);
        $('exClose').addEventListener('click', function () { closeModal('exportModal'); });
        $('exportSel').addEventListener('change', openExport);

        /* 메뉴 */
        $('mmGrid').addEventListener('click', toggleGrid);
        $('mmSnap').addEventListener('click', toggleSnap);
        $('mmDark').addEventListener('click', function () { toggleTheme(); });
        $('mmRename').addEventListener('click', function () { closeModal('menuModal'); renameBoard(activeId); });
        $('mmDup').addEventListener('click', function () { closeModal('menuModal'); duplicateBoard(); });
        $('mmUnlock').addEventListener('click', unlockAll);
        $('mmClear').addEventListener('click', function () {
            if (!els.length) { toast('비울 요소가 없습니다'); return; }
            if (!window.confirm('이 보드의 모든 요소를 지울까요? 되돌릴 수 없습니다.')) return;
            els = []; files = {}; selected = {}; imgCache = {};
            centerView();
            commit();
            closeModal('menuModal');
            toast('보드를 비웠습니다');
        });
        $('mmHelp').addEventListener('click', function () { closeModal('menuModal'); openModal('helpModal'); });
        $('mmClose').addEventListener('click', function () { closeModal('menuModal'); });
        $('helpClose').addEventListener('click', function () { closeModal('helpModal'); });

        /* 파일 */
        $('imgInput').addEventListener('change', function () {
            var fl = this.files;
            if (fl && fl.length) addImageFiles(fl);
            this.value = '';
        });
        $('openInput').addEventListener('change', function () {
            if (this.files && this.files[0]) importFile(this.files[0]);
            this.value = '';
        });

        /* 드래그 앤 드롭 */
        var drop = $('dropOverlay');
        stage.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('on'); });
        stage.addEventListener('dragleave', function (e) {
            if (e.relatedTarget && stage.contains(e.relatedTarget)) return;
            drop.classList.remove('on');
        });
        stage.addEventListener('drop', function (e) {
            e.preventDefault();
            drop.classList.remove('on');
            var fl = e.dataTransfer && e.dataTransfer.files;
            if (!fl || !fl.length) return;
            var imgFiles = [], jsonFile = null, i;
            for (i = 0; i < fl.length; i++) {
                if (/^image\//.test(fl[i].type)) imgFiles.push(fl[i]);
                else if (/\.excalidraw$|json$/i.test(fl[i].name)) jsonFile = fl[i];
            }
            if (imgFiles.length) addImageFiles(imgFiles);
            else if (jsonFile) importFile(jsonFile);
        });

        /* 붙여넣기 (이미지·excalidraw JSON) */
        document.addEventListener('paste', function (e) {
            var tgt = e.target || {}, tag = String(tgt.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tgt.isContentEditable) return;
            var cd = e.clipboardData;
            if (!cd) return;
            var img = null, i;
            if (cd.items) {
                for (i = 0; i < cd.items.length; i++) {
                    if (cd.items[i].type && cd.items[i].type.indexOf('image/') === 0) { img = cd.items[i].getAsFile(); break; }
                }
            }
            if (img) { e.preventDefault(); addImageFile(img); return; }
            var txt = cd.getData ? cd.getData('text/plain') : '';
            if (txt && txt.indexOf('"type": "excalidraw"') >= 0 || (txt && txt.indexOf('"type":"excalidraw"') >= 0)) {
                try {
                    var data = JSON.parse(txt);
                    if (data && data.elements && data.elements.length) {
                        e.preventDefault();
                        if (data.files) for (var k in data.files) if (data.files[k] && data.files[k].dataURL) files[k] = data.files[k];
                        pasteElements(data.elements);
                    }
                } catch (err) {}
            }
        });

        /* 글자 편집기 */
        var ta = $('textEditor');
        ta.addEventListener('input', onTextInput);
        ta.addEventListener('blur', function () { if (textCtx) commitText(); });
        ta.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') { e.preventDefault(); commitText(); }
            e.stopPropagation();
        });

        /* 창 */
        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('keyup', onKeyUp);
        window.addEventListener('resize', function () {
            resizeCanvas();
            if (isMobile()) setPropsOpen(false);
        });
        window.addEventListener('pagehide', saveNow);
        document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(); });

        /* 모달 바깥 누르면 닫기 */
        var modals = ['exportModal', 'menuModal', 'helpModal'];
        for (var mi = 0; mi < modals.length; mi++) {
            (function (id) {
                var m = $(id);
                if (!m) return;
                m.addEventListener('click', function (ev) { if (ev.target === m) closeModal(id); });
            })(modals[mi]);
        }
        var lm = $('lockBtn');
        if (lm) lm.addEventListener('click', function () {
            if (textCtx) commitText();
            saveNow();
            try {
                sessionStorage.removeItem('svl_work_unlocked');
                sessionStorage.removeItem('svl_tt_pin');
            } catch (e) {}
            location.replace('../work.html');
        });
    }
    function segWire(id, attr, fn) {
        var box = $(id);
        if (!box) return;
        box.addEventListener('click', function (e) {
            var b = e.target.closest ? e.target.closest('button[' + attr + ']') : null;
            if (!b) return;
            fn(b.getAttribute(attr));
        });
    }

    /* ============================================================
       시작
       ============================================================ */
    function boot() {
        canvas = $('canvas');
        ctx = canvas.getContext('2d');
        stage = $('stage');
        style = defaultStyle();
        var savedTheme = 'light';
        try { savedTheme = localStorage.getItem(LS_THEME) || 'light'; } catch (e) {}
        applyTheme(savedTheme === 'dark');
        buildSwatches();
        buildLibrary();
        loadIndex();
        resizeCanvas();
        loadBoard(activeId);
        renderTabs();
        wire();
        setPropsOpen(!isMobile());
        setLibOpen(false);
        updateHint();
        syncPanel();
        updateHud();
        if (els.length) hideHint();
        if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
            document.fonts.ready.then(function () { remeasureAll(); queueRender(); });
        }
        WB.state = { els: els, view: view, files: files };
    }

    WB.version = '20261207';
    WB.exportPNG = exportPNG;
    WB.exportSVG = exportSVG;
    WB.excalidrawData = excalidrawData;
    WB.loadBoard = loadBoard;

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();




