/* ============================================================
   Science Virtual LAB — 생물 모형 (SVLOrganic)
   잎 · 꽃잎 · 동물. 이미지 파일 없이 코드로 만든다.
   three.js r128 + realism.js(SVLReal.sdf) 필요.
   ============================================================ */
(function () {
  'use strict';
  var R = window.SVLReal;
  if (!R || !window.THREE) return;
  var O = {};
  var low = Math.min(window.innerWidth, window.innerHeight) < 600 || (navigator.deviceMemory || 8) <= 4;

  function canvasTex(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
    return t;
  }

  /* ---------- 잎 · 꽃잎 ----------
     길이 x = -1(잎자루) ~ 1(끝), 폭 z, y 는 접힘·휨.
     flat: 실험 코드가 y 를 아주 작게 늘이는(scale.y≈0.05) 잎이면 그만큼 y 를 키워 둔다. */
  function blade(width, lift, edge) {
    var nu = low ? 12 : 22, nv = low ? 6 : 10;
    var g = new THREE.PlaneGeometry(2, 2, nu, nv), p = g.attributes.position;
    for (var i = 0; i < p.count; i++) {
      var u = p.getX(i), v = p.getY(i), t = (u + 1) / 2;
      var w = width(t) * (1 + edge * Math.sin(t * 38) * Math.abs(v));
      p.setXYZ(i, u, lift(t, v), v * w);
    }
    g.computeVertexNormals();
    return g;
  }
  O.leaf = function (size, flat) {
    var f = flat || 1;
    var g = blade(function (t) { return Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.02)), 0.8) * (1 - 0.35 * t); },
      function (t, v) { return (Math.abs(v) * 0.16 - (t - 0.5) * (t - 0.5) * 0.45 + 0.08) * 0.55 * f; }, 0.05);
    if (size) g.scale(size, size, size);
    return g;
  };
  O.petal = function (size, flat) {
    var f = flat || 1;
    var g = blade(function (t) { return 0.16 + 0.84 * Math.pow(Math.sin(Math.PI * Math.min(0.97, t * 0.82)), 1.2); },
      function (t, v) { return (v * v * 0.28 + t * t * 0.22 - 0.06) * f; }, 0.012);
    if (size) g.scale(size, size, size);
    return g;
  };
  /* 잎맥 무늬: material.map 에 넣는다 (재질 색과 곱해지므로 밝은 바탕) */
  var veins = null, petals = null;
  O.veinTexture = function () {
    return veins || (veins = canvasTex(256, 128, function (g, w, h) {
      var r = R.rng(3);
      g.fillStyle = '#e4eedc'; g.fillRect(0, 0, w, h);
      for (var i = 0; i < 700; i++) { g.fillStyle = 'rgba(40,90,30,' + r() * 0.14 + ')'; g.fillRect(r() * w, r() * h, 3 + r() * 5, 3 + r() * 4); }
      g.strokeStyle = '#ffffff'; g.lineCap = 'round';
      g.lineWidth = 3.4; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w * 0.96, h / 2); g.stroke();
      g.lineWidth = 1.5;
      for (var k = 0; k < 8; k++) {
        var x = 14 + k * 28;
        [-1, 1].forEach(function (s) { g.beginPath(); g.moveTo(x, h / 2); g.quadraticCurveTo(x + 22, h / 2 + s * 18, x + 46, h / 2 + s * 52); g.stroke(); });
      }
    }));
  };
  O.petalTexture = function () {
    return petals || (petals = canvasTex(256, 128, function (g, w, h) {
      var gr = g.createLinearGradient(0, 0, w, 0);
      gr.addColorStop(0, '#fff3c4'); gr.addColorStop(0.3, '#ffffff'); gr.addColorStop(1, '#f2d9ee');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(190,60,120,.28)'; g.lineWidth = 1.2;
      for (var k = -6; k <= 6; k++) { g.beginPath(); g.moveTo(0, h / 2 + k); g.quadraticCurveTo(w * 0.4, h / 2 + k * 7, w * 0.92, h / 2 + k * 9); g.stroke(); }
    }));
  };

  /* ---------- 동물 ---------- */
  var cache = {};
  function fur(color, mottle, seed) {
    var t = canvasTex(256, 256, function (g, w, h) {
      var r = R.rng(seed);
      g.fillStyle = color; g.fillRect(0, 0, w, h);
      for (var i = 0; i < 2600; i++) {
        g.strokeStyle = r() < 0.5 ? 'rgba(0,0,0,' + r() * mottle + ')' : 'rgba(255,255,255,' + r() * mottle + ')';
        var x = r() * w, y = r() * h; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 2, y + 6); g.stroke();
      }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }
  /* 매끈한 몸통: 타원·원뿔을 부드럽게 이어 하나의 면으로. 질감은 옆에서 투영한다. */
  function body(key, parts, mirrored, map, rough) {
    if (!cache[key]) {
      var S = R.sdf;
      var sdf = S.union(parts, mirrored);
      var geo = S.mesh(sdf, [-0.75, -0.08, -1.0], [0.75, 1.0, 0.95], low ? 0.045 : 0.03);
      var p = geo.attributes.position, uv = new Float32Array(p.count * 2);
      for (var i = 0; i < p.count; i++) { uv[i * 2] = (p.getZ(i) + p.getX(i) * 0.6) * 1.6; uv[i * 2 + 1] = (p.getY(i) + p.getX(i) * 0.4) * 1.6; }
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      cache[key] = { geo: geo, mat: new THREE.MeshStandardMaterial({ map: map, roughness: rough, metalness: 0 }) };
    }
    var m = new THREE.Mesh(cache[key].geo, cache[key].mat);
    m.castShadow = true;
    return m;
  }
  function plain(color, rough) { return new THREE.MeshStandardMaterial({ color: color, roughness: rough == null ? 0.6 : rough }); }
  function ball(g, r, mat, x, y, z, sx, sy, sz) {
    var m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 9), mat);
    m.position.set(x, y, z); m.scale.set(sx || 1, sy || 1, sz || 1); g.add(m);
    return m;
  }
  function eyes(g, x, y, z, r, iris) {
    var white = plain(iris, 0.15), dark = plain(0x0b0b0b, 0.08), shine = new THREE.MeshBasicMaterial({ color: 0xffffff });
    [-1, 1].forEach(function (s) {
      ball(g, r, white, s * x, y, z);
      ball(g, r * 0.62, dark, s * (x + r * 0.5), y, z + r * 0.35);
      ball(g, r * 0.16, shine, s * (x + r * 0.95), y + r * 0.3, z + r * 0.6);
    });
  }
  function rod(g, a, b, r, mat) {
    var va = new THREE.Vector3().fromArray(a), vb = new THREE.Vector3().fromArray(b), d = vb.clone().sub(va);
    var m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r, d.length(), 6), mat);
    m.position.copy(va).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    g.add(m);
    return m;
  }

  O.rabbit = function () {
    var S = R.sdf, E = S.ell, C = S.cone, g = new THREE.Group();
    g.add(body('rabbit', [
      [E([0, 0.27, -0.08], [0.2, 0.22, 0.3]), 0.08], [E([0, 0.34, 0.14], [0.14, 0.16, 0.17]), 0.1],
      [E([0, 0.5, 0.27], [0.125, 0.12, 0.14]), 0.07], [E([0, 0.46, 0.37], [0.07, 0.065, 0.08]), 0.05]
    ], [
      [C([0.06, 0.58, 0.24], [0.11, 0.86, 0.15], 0.045, 0.035), 0.03],
      [E([0.15, 0.17, -0.14], [0.09, 0.15, 0.18]), 0.05],
      [C([0.15, 0.06, -0.18], [0.17, 0.035, 0.12], 0.055, 0.035), 0.04],
      [C([0.07, 0.3, 0.18], [0.08, 0.035, 0.26], 0.05, 0.035), 0.04]
    ], fur('#a98c68', 0.2, 5), 0.95));
    ball(g, 0.08, plain(0xf6f1e8, 0.95), 0, 0.3, -0.38);
    ball(g, 0.022, plain(0xc97f7c), 0, 0.47, 0.45);
    eyes(g, 0.1, 0.53, 0.33, 0.028, 0x3a1f10);
    return g;
  };

  O.fox = function () {
    var S = R.sdf, E = S.ell, C = S.cone, g = new THREE.Group();
    g.add(body('fox', [
      [E([0, 0.4, -0.08], [0.17, 0.18, 0.36]), 0.08], [E([0, 0.43, 0.18], [0.16, 0.19, 0.19]), 0.1],
      [C([0, 0.46, 0.24], [0, 0.63, 0.4], 0.11, 0.09), 0.07], [E([0, 0.66, 0.43], [0.14, 0.115, 0.13]), 0.05],
      [C([0, 0.63, 0.5], [0, 0.6, 0.71], 0.07, 0.024), 0.05]
    ], [
      [C([0.075, 0.73, 0.4], [0.12, 0.93, 0.36], 0.065, 0.008), 0.02],
      [C([0.11, 0.38, 0.22], [0.11, 0.03, 0.25], 0.065, 0.035), 0.05],
      [E([0.11, 0.34, -0.27], [0.08, 0.14, 0.13]), 0.05],
      [C([0.12, 0.28, -0.32], [0.12, 0.03, -0.28], 0.055, 0.033), 0.04]
    ], fur('#c4621f', 0.2, 9), 0.9));
    var tail = new THREE.Group();
    tail.add(body('foxtail', [
      [C([0, 0.42, -0.36], [0, 0.38, -0.62], 0.07, 0.14), 0.03], [C([0, 0.38, -0.62], [0, 0.3, -0.88], 0.14, 0.03), 0.05]
    ], null, fur('#cf7a32', 0.24, 11), 0.95));
    ball(tail, 0.07, plain(0xf5efe4, 0.95), 0, 0.31, -0.86, 1, 0.95, 1.4);
    g.add(tail);
    var white = plain(0xf2e9da, 0.95), black = plain(0x17110d, 0.5);
    ball(g, 0.1, white, 0, 0.45, 0.31, 0.9, 1.15, 0.6);
    ball(g, 0.055, white, 0, 0.585, 0.59, 1.1, 0.6, 1.7);
    ball(g, 0.028, black, 0, 0.605, 0.735);
    [-1, 1].forEach(function (s) { ball(g, 0.045, black, s * 0.11, 0.05, 0.26, 1, 0.8, 1.4); ball(g, 0.045, black, s * 0.12, 0.05, -0.27, 1, 0.8, 1.4); });
    eyes(g, 0.085, 0.69, 0.53, 0.022, 0xd8a018);
    return g;
  };

  function frog(key, scale, skin, belly, spots) {
    var S = R.sdf, E = S.ell, C = S.cone, g = new THREE.Group(), inner = new THREE.Group();
    var tex = canvasTex(256, 256, function (c, w, h) {
      var r = R.rng(21);
      c.fillStyle = skin; c.fillRect(0, 0, w, h);
      for (var i = 0; i < 170; i++) { c.fillStyle = 'rgba(20,45,10,' + (0.15 + r() * spots) + ')'; c.beginPath(); c.ellipse(r() * w, r() * h, 2 + r() * 9, 2 + r() * 6, r() * 3, 0, 6.29); c.fill(); }
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    inner.add(body(key, [
      [E([0, 0.17, -0.06], [0.19, 0.12, 0.26]), 0.08], [E([0, 0.2, 0.17], [0.17, 0.09, 0.15]), 0.08]
    ], [
      [E([0.09, 0.28, 0.17], [0.065, 0.06, 0.065]), 0.04],
      [C([0.14, 0.14, 0.14], [0.22, 0.03, 0.25], 0.045, 0.025), 0.03],
      [C([0.13, 0.13, -0.18], [0.34, 0.16, -0.02], 0.085, 0.05), 0.05],
      [C([0.34, 0.16, -0.02], [0.27, 0.04, -0.23], 0.05, 0.03), 0.03],
      [C([0.27, 0.04, -0.23], [0.39, 0.02, -0.05], 0.03, 0.022), 0.03]
    ], tex, 0.35));
    ball(inner, 0.13, plain(belly, 0.45), 0, 0.12, 0.11, 1.15, 0.6, 1.35);
    eyes(inner, 0.115, 0.31, 0.2, 0.036, 0xd9a51c);
    inner.scale.setScalar(scale);
    g.add(inner);
    return g;
  }
  O.frog = function () { return frog('frog', 1, '#5c9b34', 0xe8e4b0, 0.45); };
  O.bullfrog = function () { return frog('frog', 1.4, '#6f7a3a', 0xe4d488, 0.6); };

  O.hawk = function () {
    var S = R.sdf, E = S.ell, C = S.cone, g = new THREE.Group();
    g.add(body('hawk', [
      [E([0, 0.34, -0.02], [0.16, 0.2, 0.22]), 0.06], [C([0, 0.42, 0.06], [0, 0.56, 0.14], 0.11, 0.085), 0.06],
      [E([0, 0.58, 0.16], [0.095, 0.09, 0.11]), 0.04], [C([0, 0.24, -0.16], [0, 0.13, -0.46], 0.1, 0.05), 0.05]
    ], [
      [E([0.165, 0.33, -0.08], [0.055, 0.13, 0.27], 0.12), 0.02],
      [C([0.15, 0.3, -0.25], [0.05, 0.19, -0.48], 0.05, 0.012), 0.03]
    ], fur('#6d4a2c', 0.34, 13), 0.8));
    ball(g, 0.12, plain(0xe6d8bd, 0.9), 0, 0.33, 0.12, 0.95, 1.25, 0.7);
    var yellow = plain(0xe3b12f, 0.4), dark = plain(0x2a2a2e, 0.3);
    ball(g, 0.038, yellow, 0, 0.58, 0.265, 1, 0.9, 1.1);
    var tip = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.085, 8), dark);
    tip.position.set(0, 0.555, 0.31); tip.rotation.x = Math.PI * 0.72; g.add(tip);
    [-1, 1].forEach(function (s) {
      rod(g, [s * 0.07, 0.2, 0.02], [s * 0.08, 0.02, 0.04], 0.028, yellow);
      [-0.55, 0, 0.55, 3.14].forEach(function (a) { rod(g, [s * 0.08, 0.025, 0.04], [s * 0.08 + Math.sin(a) * 0.085, 0.005, 0.04 + Math.cos(a) * 0.085], 0.014, yellow); });
    });
    eyes(g, 0.068, 0.6, 0.21, 0.024, 0xf2b41a);
    return g;
  };

  O.hopper = function () {
    var g = new THREE.Group();
    var green = plain(0x739a2c, 0.5), dark = plain(0x4f6b1c, 0.5), wing = plain(0x8aa53e, 0.35);
    ball(g, 0.085, green, 0, 0.17, 0.04, 0.9, 1, 1.5);
    for (var i = 0; i < 6; i++) ball(g, 0.075 - i * 0.008, i % 2 ? green : dark, 0, 0.16 - i * 0.004, -0.06 - i * 0.055, 0.85, 0.9, 0.75);
    ball(g, 0.072, green, 0, 0.19, 0.19, 0.9, 1.15, 0.95);
    ball(g, 0.05, dark, 0, 0.14, 0.235, 0.9, 1.1, 0.7);
    [-1, 1].forEach(function (s) {
      ball(g, 0.027, plain(0x2a1c10, 0.15), s * 0.055, 0.22, 0.225);
      ball(g, 0.09, wing, s * 0.05, 0.22, -0.14, 0.18, 0.4, 2.3);
      rod(g, [s * 0.025, 0.25, 0.22], [s * 0.13, 0.42, 0.34], 0.006, dark);
      rod(g, [s * 0.07, 0.14, -0.02], [s * 0.17, 0.33, -0.2], 0.032, green);
      rod(g, [s * 0.17, 0.33, -0.2], [s * 0.19, 0.02, -0.31], 0.015, dark);
      rod(g, [s * 0.19, 0.02, -0.31], [s * 0.22, 0.01, -0.21], 0.01, dark);
      [[0.13, 0.2], [0.04, 0.02]].forEach(function (l) {
        rod(g, [s * 0.05, 0.13, l[0]], [s * 0.15, 0.1, l[1]], 0.015, green);
        rod(g, [s * 0.15, 0.1, l[1]], [s * 0.19, 0.005, l[1] + 0.02], 0.01, dark);
      });
    });
    return g;
  };

  /* 풀 한 포기: 휘어진 잎 여러 장 */
  O.grassTuft = function () {
    var g = new THREE.Group(), r = R.rng(27);
    var geo = new THREE.PlaneGeometry(0.05, 1, 1, 6), p = geo.attributes.position;
    for (var i = 0; i < p.count; i++) {
      var t = p.getY(i) + 0.5;
      p.setXYZ(i, p.getX(i) * (1 - t * 0.92), t - t * t * 0.3, t * t * 0.55);
    }
    geo.computeVertexNormals();
    var mats = [0x4f8f3a, 0x67a544, 0x3f7a30].map(function (c) { return new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, side: THREE.DoubleSide }); });
    for (var k = 0; k < 14; k++) {
      var b = new THREE.Mesh(geo, mats[k % 3]);
      b.position.set((r() - 0.5) * 0.14, 0, (r() - 0.5) * 0.14);
      b.rotation.y = r() * 6.28;
      b.scale.set(1, 0.3 + r() * 0.3, 0.4 + r() * 0.5);
      g.add(b);
    }
    return g;
  };

  /* ---------- 사람 상반신 모형 ---------- */
  /* 몸통: 가운데가 0, 아래 -0.95(골반) ~ 위 1.15(어깨) */
  O.torso = function () {
    var S = R.sdf, E = S.ell, C = S.cone;
    var sdf = S.union([
      [E([0, 0.56, 0], [0.55, 0.52, 0.31]), 0.2], [E([0, -0.05, 0], [0.4, 0.55, 0.25]), 0.25],
      [E([0, -0.66, 0], [0.47, 0.36, 0.29]), 0.22], [C([0, 0.9, -0.02], [0, 1.2, -0.01], 0.19, 0.14), 0.16]
    ], [
      [C([0.12, 0.98, -0.02], [0.6, 0.8, -0.02], 0.15, 0.15), 0.16], [E([0.22, 0.58, 0.17], [0.23, 0.18, 0.14]), 0.12]
    ]);
    return S.mesh(sdf, [-0.85, -1.08, -0.45], [0.85, 1.35, 0.45], low ? 0.055 : 0.035);
  };
  /* 머리: 중심 0, 반지름 약 0.45 */
  O.head = function () {
    var S = R.sdf, E = S.ell, C = S.cone;
    var sdf = S.union([
      [E([0, 0.07, -0.03], [0.39, 0.41, 0.43]), 0.1], [E([0, -0.17, 0.08], [0.28, 0.27, 0.3]), 0.16],
      [C([0, 0.02, 0.37], [0, -0.1, 0.46], 0.03, 0.055), 0.05]
    ], [[E([0.39, -0.02, -0.03], [0.045, 0.11, 0.07]), 0.02]]);
    return S.mesh(sdf, [-0.55, -0.52, -0.55], [0.55, 0.55, 0.6], low ? 0.035 : 0.024);
  };
  O.brain = function () { return R.brainGeometry({ step: low ? 0.032 : 0.022 }); };

  /* ---------- 꿀벌: 머리가 +x. userData.wing 은 날갯짓용 ---------- */
  O.bee = function () {
    var g = new THREE.Group(), r = R.rng(61);
    var black = plain(0x1d1712, 0.75), gold = plain(0xd89b17, 0.8), tawny = plain(0xa87428, 0.95);
    ball(g, 0.1, tawny, 0.05, 0.01, 0, 1, 0.95, 0.95);
    /* 배: 띠가 번갈아 있는 마디 */
    for (var i = 0; i < 6; i++) {
      var t = i / 5, rad = 0.075 + Math.sin(Math.PI * (t * 0.75 + 0.15)) * 0.045;
      ball(g, rad, i % 2 ? black : gold, -0.07 - i * 0.045, -0.005 - t * t * 0.03, 0, 0.62, 1, 1);
    }
    ball(g, 0.078, black, 0.19, 0.01, 0, 0.9, 1, 1.05);
    [-1, 1].forEach(function (s) {
      ball(g, 0.038, plain(0x14100c, 0.1), 0.215, 0.025, s * 0.062, 0.8, 1.25, 0.6);
      rod(g, [0.245, 0.055, s * 0.028], [0.32, 0.13, s * 0.06], 0.008, black);
      rod(g, [0.32, 0.13, s * 0.06], [0.39, 0.09, s * 0.085], 0.007, black);
      [0.1, 0.03, -0.05].forEach(function (x, k) {
        var knee = [x + (1 - k) * 0.05, -0.11, s * 0.13];
        rod(g, [x, -0.05, s * 0.06], knee, 0.014, black);
        rod(g, knee, [knee[0] + (1 - k) * 0.045, -0.2, s * 0.15], 0.01, black);
      });
    });
    /* 가슴 털 */
    var hair = new THREE.CylinderGeometry(0.0015, 0.003, 0.04, 3), hm = plain(0xcaa050, 1);
    var up = new THREE.Vector3(0, 1, 0), n = low ? 60 : 160;
    for (var h = 0; h < n; h++) {
      var d = new THREE.Vector3(r() - 0.5, r() - 0.3, r() - 0.5).normalize();
      var m = new THREE.Mesh(hair, hm);
      m.position.set(0.05, 0.01, 0).addScaledVector(d, 0.11);
      m.quaternion.setFromUnitVectors(up, d);
      g.add(m);
    }
    var wingTex = canvasTex(128, 64, function (c, w, h2) {
      c.fillStyle = '#eef6fc'; c.fillRect(0, 0, w, h2);
      c.strokeStyle = 'rgba(90,75,55,.85)'; c.lineWidth = 1.6;
      [[0.25, 0.1], [0.45, 0.3], [0.55, 0.65], [0.72, 0.85]].forEach(function (v) { c.beginPath(); c.moveTo(0, h2 / 2); c.quadraticCurveTo(w * 0.4, h2 * v[0], w * 0.95, h2 * v[1]); c.stroke(); });
    });
    var wm = new THREE.MeshStandardMaterial({ map: wingTex, transparent: true, opacity: 0.55, roughness: 0.2, side: THREE.DoubleSide, depthWrite: false });
    var geo = O.petal(0.15);
    [-1, 1].forEach(function (s) {
      var w = new THREE.Group();
      [[1, 0.02], [0.72, -0.05]].forEach(function (k) {
        var leaf = new THREE.Mesh(geo, wm);
        leaf.scale.set(k[0], 0.15, k[0] * 0.55);
        leaf.position.set(0.15 * k[0], 0, 0);
        var arm = new THREE.Group();
        arm.add(leaf);
        arm.position.x = k[1];
        arm.rotation.y = -s * (1.9 + (k[0] < 1 ? 0.45 : 0));
        w.add(arm);
      });
      w.position.set(0.04, 0.095, s * 0.04);
      w.rotation.x = -s * 0.3;
      g.add(w);
      if (s === 1) g.userData.wing = w;
    });
    return g;
  };

  /* 쥐: 머리가 +x, 재질은 실험이 정한다(열화상 등) */
  O.mouseBody = function () {
    var S = R.sdf, E = S.ell, C = S.cone;
    var sdf = S.union([
      [E([-0.08, 0, 0], [0.28, 0.21, 0.21]), 0.08], [E([0.13, 0.01, 0], [0.19, 0.16, 0.16]), 0.12],
      [C([0.22, 0.05, 0], [0.46, 0, 0], 0.12, 0.025), 0.07]
    ], [[C([0.14, -0.1, 0.1], [0.22, -0.2, 0.12], 0.045, 0.025), 0.03], [E([-0.17, -0.11, 0.12], [0.13, 0.09, 0.08]), 0.05]]);
    var geo = S.mesh(sdf, [-0.42, -0.26, -0.26], [0.52, 0.27, 0.26], low ? 0.028 : 0.018);
    var p = geo.attributes.position, uv = new Float32Array(p.count * 2);
    for (var i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) + p.getZ(i); uv[i * 2 + 1] = p.getY(i) * 1.5 + p.getZ(i); }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return geo;
  };

  /* 잎이 우거진 덩어리(덤불·나무 머리): 반지름 r */
  O.foliage = function (r) {
    var geo = new THREE.IcosahedronGeometry(r, low ? 3 : 4), p = geo.attributes.position, v = new THREE.Vector3();
    for (var i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      var k = 30 / r;
      v.multiplyScalar(1 + 0.16 * Math.sin(v.x * k * 0.31) * Math.sin(v.y * k * 0.37) * Math.sin(v.z * k * 0.29) + 0.07 * Math.sin(v.x * k * 0.83 + v.z * k * 0.71));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    return geo;
  };

  window.SVLOrganic = O;
})();
