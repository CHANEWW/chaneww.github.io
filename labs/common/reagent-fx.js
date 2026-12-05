/* ============================================================
   reagent-fx.js · 시약 투입 연출 공용 모듈 (SVLReagent)
   - 스포이트가 (필요하면 시약병에서 시약을 빨아올린 뒤) 용액 위로 이동해
     고무 부분을 눌러 한 방울씩 떨어뜨리고, 수면 물결 + 색 번짐을 보여 줍니다.
   - 색 변화는 setHex 로 즉시 바꾸지 않고 tweenColor 로 천천히 보간합니다.
   - three.js r128 전역 THREE 만 사용합니다(외부 라이브러리 없음).
   - 좌표는 모두 parent(Group/Scene) 로컬 좌표입니다.

   사용 예
     var h = SVLReagent.dropper({
       parent: labGroup, color: 0x2dd4bf,
       target: {x: 2, z: 0.5}, surfaceY: 0.35, hoverY: 3.2,
       count: 2, scale: 1,
       onDrop: function (i, n, pos) { ... },   // 방울이 수면에 닿는 순간
       onDone: function () { ... }
     });
     h.cancel();                                   // 중간에 끊기
   ============================================================ */
(function (g) {
  'use strict';
  var T = g.THREE;
  if (!T) return;

  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
  function reduced() {
    try { return g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  /* ---------- 색을 천천히 바꾸기 ---------- */
  function tweenColor(mat, hex, ms, done) {
    if (!mat || !mat.color) { if (done) done(); return; }
    if (mat.__svlTw) { mat.__svlTw.cancelled = true; }
    var tw = { cancelled: false };
    mat.__svlTw = tw;
    var from = mat.color.clone();
    var to = new T.Color(hex);
    ms = reduced() ? 0 : (ms == null ? 900 : ms);
    if (ms <= 0) { mat.color.copy(to); if (done) done(); return; }
    var t0 = performance.now();
    (function step(now) {
      if (tw.cancelled) return;
      var k = clamp01((now - t0) / ms);
      mat.color.lerpColors(from, to, easeInOut(k));
      if (k < 1) requestAnimationFrame(step);
      else { mat.__svlTw = null; if (done) done(); }
    })(t0);
    return tw;
  }

  /* ---------- 수면 물결 ---------- */
  function ripple(parent, x, y, z, radius, color) {
    var m = new T.MeshBasicMaterial({ color: color == null ? 0xffffff : color, transparent: true, opacity: 0.7, side: T.DoubleSide, depthWrite: false });
    var ring = new T.Mesh(new T.RingGeometry(0.82, 1, 40), m);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, y + 0.012, z);
    ring.scale.setScalar(0.05);
    parent.add(ring);
    var t0 = performance.now(), D = 950;
    (function step(now) {
      var k = clamp01((now - t0) / D);
      ring.scale.setScalar(Math.max(0.05, radius * easeOut(k)));
      m.opacity = 0.7 * (1 - k);
      if (k < 1) requestAnimationFrame(step);
      else { parent.remove(ring); ring.geometry.dispose(); m.dispose(); }
    })(t0);
  }

  /* ---------- 용액 속으로 번지는 색 구름 ---------- */
  function plume(parent, x, surfaceY, z, color, radius, ms) {
    var m = new T.MeshBasicMaterial({ color: color, transparent: true, opacity: 0.55, depthWrite: false });
    var s = new T.Mesh(new T.SphereGeometry(1, 20, 14), m);
    s.position.set(x, surfaceY, z);
    parent.add(s);
    var t0 = performance.now();
    ms = ms || 1700;
    (function step(now) {
      var k = clamp01((now - t0) / ms);
      var r = Math.max(0.04, radius * easeOut(k));
      var ry = r * 0.8;
      s.scale.set(r, ry, r);
      s.position.y = surfaceY - ry * 0.95;      // 윗면이 수면에 붙은 채 아래로 퍼진다
      m.opacity = 0.55 * (1 - Math.pow(k, 1.4));
      if (k < 1) requestAnimationFrame(step);
      else { parent.remove(s); s.geometry.dispose(); m.dispose(); }
    })(t0);
  }

  /* ---------- 스포이트 모델 (끝이 원점, 아래를 향함) ---------- */
  function buildDropper(color) {
    var grp = new T.Group();
    var glassMat = new T.MeshPhongMaterial({ color: 0xffffff, transparent: true, opacity: 0.30, shininess: 100, specular: 0xffffff, depthWrite: false });
    var tip = new T.Mesh(new T.CylinderGeometry(0.13, 0.045, 0.55, 20), glassMat);
    tip.position.y = 0.275; grp.add(tip);
    var body = new T.Mesh(new T.CylinderGeometry(0.2, 0.13, 1.5, 24), glassMat);
    body.position.y = 1.3; grp.add(body);
    var liqMat = new T.MeshStandardMaterial({ color: color, transparent: true, opacity: 0.9, roughness: 0.25, metalness: 0 });
    var liq = new T.Mesh(new T.CylinderGeometry(0.16, 0.1, 1.15, 20), liqMat);
    liq.position.y = 1.0; grp.add(liq);
    var rubberMat = new T.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55, metalness: 0 });
    var collar = new T.Mesh(new T.CylinderGeometry(0.24, 0.21, 0.16, 24), rubberMat);
    collar.position.y = 2.1; grp.add(collar);
    var bulb = new T.Mesh(new T.SphereGeometry(0.34, 24, 18), rubberMat);
    bulb.position.y = 2.1; bulb.scale.set(1, 1.55, 1);
    var bulbPivot = new T.Group();            // 눌림은 아래(collar)를 기준으로 줄어들게
    bulbPivot.position.y = 2.18;
    bulb.position.y = 0.34 * 1.55 * 0.88;
    bulbPivot.add(bulb);
    grp.add(bulbPivot);
    grp.userData = { bulb: bulb, liq: liq, liqMat: liqMat };
    return grp;
  }

  function squeeze(grp, k) {            // k 0..1 (1 = 최대로 누름)
    var b = grp.userData.bulb;
    b.scale.set(1 + 0.22 * k, 1.55 - 0.62 * k, 1 + 0.22 * k);
  }
  function setFill(grp, f) {            // 시약 높이 0..1
    f = Math.max(0.04, Math.min(1, f));
    var l = grp.userData.liq;
    l.scale.y = f;
    l.position.y = 0.45 + 0.575 * f;
  }

  /* ---------- 스포이트 연출 ---------- */
  function dropper(o) {
    var parent = o.parent;
    var color = o.color == null ? 0x38bdf8 : o.color;
    var count = Math.max(1, o.count || 1);
    var speed = o.speed || 1;
    var scale = o.scale || 1;
    var surfaceY = o.surfaceY == null ? 0 : o.surfaceY;
    var tgt = o.target || { x: 0, z: 0 };
    var hoverY = o.hoverY == null ? surfaceY + 2.6 * scale : o.hoverY;   // 끝(tip) 높이
    var pickup = o.pickup || null;                                        // {x,y,z} 병 입구 위
    var dropR = o.dropRadius || 0.11 * scale;
    var rippleR = o.rippleRadius || dropR * 6;
    var enterFrom = o.from || { x: tgt.x + 2.6 * scale, y: hoverY + 1.6 * scale, z: tgt.z - 0.4 * scale };

    var grp = buildDropper(color);
    grp.scale.setScalar(scale);
    var dropMat = new T.MeshStandardMaterial({ color: color, transparent: true, opacity: 0.92, roughness: 0.15, metalness: 0 });
    var drop = new T.Mesh(new T.SphereGeometry(dropR, 16, 12), dropMat);
    drop.visible = false;
    var live = true, rafId = 0;

    var inst = {
      cancel: function () {
        if (!live) return;
        live = false;
        cancelAnimationFrame(rafId);
        try { parent.remove(grp); parent.remove(drop); } catch (e) {}
      }
    };

    /* 타임라인(ms). 병에서 시약을 빨아오는 단계는 pickup 이 있을 때만 */
    var tl = [];
    var P = { x: enterFrom.x, y: enterFrom.y, z: enterFrom.z };
    function leg(name, dur, fn) { tl.push({ name: name, dur: dur / speed, fn: fn }); }
    function moveTo(name, dur, to, fillFrom, fillTo, sqz) {
      var a = { x: P.x, y: P.y, z: P.z };
      var b = { x: to.x, y: to.y, z: to.z };
      leg(name, dur, function (k) {
        var e = easeInOut(k);
        P.x = a.x + (b.x - a.x) * e; P.y = a.y + (b.y - a.y) * e; P.z = a.z + (b.z - a.z) * e;
        if (fillFrom != null) setFill(grp, fillFrom + (fillTo - fillFrom) * e);
        if (sqz != null) squeeze(grp, sqz);
      });
      P.x = b.x; P.y = b.y; P.z = b.z;
    }

    if (pickup) {
      setFill(grp, 0.06);
      squeeze(grp, 0.8);
      moveTo('toBottle', 650, { x: pickup.x, y: pickup.y + 0.9 * scale, z: pickup.z }, 0.06, 0.06, 0.8);
      moveTo('dip', 420, { x: pickup.x, y: pickup.y - 0.25 * scale, z: pickup.z }, 0.06, 0.06, 0.8);
      leg('suck', 700, function (k) { setFill(grp, 0.06 + 0.94 * easeOut(k)); squeeze(grp, 0.8 * (1 - easeOut(k))); });
      moveTo('lift', 450, { x: pickup.x, y: pickup.y + 0.9 * scale, z: pickup.z }, 1, 1, 0);
      moveTo('toTarget', 750, { x: tgt.x, y: hoverY, z: tgt.z }, 1, 1, 0);
    } else {
      setFill(grp, 1);
      squeeze(grp, 0);
      moveTo('enter', 700, { x: tgt.x, y: hoverY, z: tgt.z }, 1, 1, 0);
    }

    var perFill = 1 / count;
    for (var i = 0; i < count; i++) {
      (function (idx) {
        var h = hoverY - surfaceY;
        var fall = (0.26 + 0.1 * Math.sqrt(Math.max(0.1, h))) * 1000;
        var hangDur = 520, squeezeDur = 380;
        /* 눌러서 끝에 방울이 맺힘 */
        leg('hang' + idx, hangDur, function (k) {
          var e = easeInOut(k);
          squeeze(grp, 0.25 + 0.65 * e);
          drop.visible = true;
          drop.position.set(P.x, P.y - dropR * (0.6 + 0.9 * e), P.z);
          drop.scale.set(0.25 + 0.75 * e, 0.25 + 0.95 * e, 0.25 + 0.75 * e);
          setFill(grp, 1 - perFill * idx - perFill * 0.4 * e);
        });
        /* 떨어짐 (중력 가속) */
        leg('fall' + idx, fall, function (k) {
          var y0 = P.y - dropR * 1.5, y1 = surfaceY;
          var yy = y0 + (y1 - y0) * (k * k);
          drop.position.set(P.x, yy, P.z);
          var st = 1 + 0.5 * k;        // 낙하하며 길쭉해짐
          drop.scale.set(1 / Math.sqrt(st), st, 1 / Math.sqrt(st));
          squeeze(grp, 0.9 * (1 - easeOut(Math.min(1, k * 2.2))));
          if (k === 1) {
            drop.visible = false;
            ripple(parent, P.x, surfaceY, P.z, rippleR, color);
            try { if (o.onDrop) o.onDrop(idx, count, { x: P.x, y: surfaceY, z: P.z }); } catch (e) { console.error(e); }
          }
        });
        leg('rest' + idx, idx < count - 1 ? 380 : 700, function () { squeeze(grp, 0); setFill(grp, 1 - perFill * (idx + 1)); });
      })(i);
    }
    moveTo('leave', 650, { x: enterFrom.x, y: enterFrom.y + 0.6 * scale, z: enterFrom.z }, null, null, 0);

    /* 실행기 */
    parent.add(grp);
    parent.add(drop);
    P.x = enterFrom.x; P.y = enterFrom.y; P.z = enterFrom.z;   // 타임라인 조립 중 바뀐 값을 시작 위치로
    var si = 0, st0 = performance.now();
    function frame(now) {
      if (!live) return;
      var s = tl[si];
      var k = s.dur <= 0 ? 1 : clamp01((now - st0) / s.dur);
      s.fn(k);
      grp.position.set(P.x, P.y, P.z);
      if (k >= 1) {
        si++; st0 = now;
        if (si >= tl.length) {
          live = false;
          parent.remove(grp); parent.remove(drop);
          try { if (o.onDone) o.onDone(); } catch (e) { console.error(e); }
          return;
        }
      }
      rafId = requestAnimationFrame(frame);
    }
    grp.position.set(P.x, P.y, P.z);
    rafId = requestAnimationFrame(frame);
    return inst;
  }

  g.SVLReagent = {
    dropper: dropper,
    tweenColor: tweenColor,
    ripple: ripple,
    plume: plume
  };
})(window);
