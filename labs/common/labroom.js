/* ============================================================
   Science Virtual LAB — 사실적인 과학실 장면 (SVLRoom)
   window.SVL 을 쓰는 화학 실험에 <script defer> 한 줄로 붙인다.
   · 둥근 판 → 에폭시 상판 + 나무 실험대 · 타일 벽 · 창 · 시약 선반 · 수도꼭지
   · 조명 과다 노출 보정 (유리 · 액체가 하얗게 날아가지 않게)
   · 휴대폰에서는 해상도 · 그림자 · 소품 수를 낮춘다
   이미지 파일 없이 코드로만 그린다. three.js r128 + realism.js 필요.
   ============================================================ */
(function () {
  'use strict';
  var R = window.SVLReal;
  if (!R || !window.THREE) return;

  /* 바닥으로 쓰던 큰 평면이나 둥근 판을 찾아 숨기고 그 높이를 돌려준다 */
  function hideFloor(scene) {
    var y = 0;
    scene.children.forEach(function (o) {
      var p = o.isMesh && o.geometry && o.geometry.parameters;
      if (!p) return;
      if (p.width >= 25 && p.height >= 25 && p.depth == null) { y = o.position.y; o.visible = false; }
      if (o.geometry.type === 'CircleGeometry' && p.radius >= 15) { y = o.position.y; o.visible = false; }
      if (p.radiusTop === 6.6 || (p.radius === 6.6 && p.tube)) o.visible = false;
    });
    return y;
  }
  function isLow() { return Math.min(window.innerWidth, window.innerHeight) < 600 || (navigator.deviceMemory || 8) <= 4; }

  /* o = { scene, renderer, camera, scale, y, tune } */
  function lab(o) {
  var scene = o.scene, renderer = o.renderer, camera = o.camera, k0 = o.scale || 1;
  var low = isLow();
  if (low) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  var floorY = hideFloor(scene);
  if (o.y != null) floorY = o.y;
  if (low) scene.children.forEach(function (c) { if (c.isDirectionalLight && c.castShadow) c.shadow.mapSize.set(1024, 1024); });

  /* 새하얀 받침판은 빛에 날아가므로 한 톤 낮춘다 */
  scene.traverse(function (o) {
    var p = o.isMesh && o.geometry && o.geometry.parameters;
    var c = p && o.material && o.material.color;
    if (c && p.width > 2.5 && p.height < 0.3 && c.r > 0.8 && c.g > 0.8 && c.b > 0.8) c.setHex(0xc6ccd2);
  });

  var room = new THREE.Group(), back = new THREE.Group();
  [room, back].forEach(function (g) { g.scale.setScalar(k0); g.position.y = floorY; scene.add(g); });

  function std(o) { return new THREE.MeshStandardMaterial(o); }
  function box(g, w, h, d, m, x, y, z, receive) {
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = receive !== false;
    g.add(mesh);
    return mesh;
  }
  function cyl(g, r1, r2, h, m, x, y, z, seg) {
    var mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg || (low ? 14 : 24)), m);
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  }
  function canvasTex(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = 4;
    return t;
  }

  /* ---------- 실험대 ---------- */
  var top = std({ map: R.benchTexture('dark', [2.2, 1.6]), color: 0x8b9098, roughness: 0.42, metalness: 0.05 });
  box(room, 19, 0.34, 12.6, top, 0, -0.172, -0.3);
  var wood = R.wood(0xa9753f, { rings: 14 });
  box(room, 18.6, 0.6, 12.2, wood, 0, -0.64, -0.3);
  var door = R.wood(0x93622f, { rings: 8 });
  var steel = R.metal('steel');
  for (var i = -2; i <= 2; i++) {
    box(room, 3.56, 5.4, 0.2, door, i * 3.66, -3.75, 5.7);
    box(room, 1.1, 0.09, 0.12, steel, i * 3.66, -1.75, 5.86);
  }
  box(room, 18.2, 5.5, 11.6, std({ color: 0x5b3d20, roughness: 0.8 }), 0, -3.7, -0.3);
  box(room, 70, 0.2, 50, std({ color: 0x8d8a84, roughness: 0.9 }), 0, -6.55, 4);

  /* ---------- 뒷벽(타일) ---------- */
  var tiles = canvasTex(512, 512, function (g, w, h) {
    g.fillStyle = '#9fadb8'; g.fillRect(0, 0, w, h);
    var r = R.rng(31);
    for (var y = 0; y < 8; y++) for (var x = -1; x < 4; x++) {
      var v = 196 + Math.floor(r() * 12), px = x * 128 + (y % 2) * 64;
      g.fillStyle = 'rgb(' + (v - 10) + ',' + v + ',' + (v + 8) + ')';
      g.fillRect(px + 2, y * 64 + 2, 124, 60);
      g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(px + 6, y * 64 + 6, 116, 5);
    }
  });
  tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping; tiles.repeat.set(5, 2.4);
  var WZ = -7.4;
  box(back, 46, 7.2, 0.3, std({ map: tiles, roughness: 0.55 }), 0, 3.0, WZ);
  box(back, 46, 14, 0.3, std({ color: 0xc9ccc4, roughness: 0.95 }), 0, 13.6, WZ);
  box(back, 46, 0.16, 0.42, wood, 0, 6.65, WZ);

  /* ---------- 창문 ---------- */
  var sky = canvasTex(512, 320, function (g, w, h) {
    var gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#8fc3ee'); gr.addColorStop(1, '#e8f4fb');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    var r = R.rng(8);
    for (var i = 0; i < 260; i++) {
      var x = r() * w, y = h - r() * r() * 120, s = 10 + r() * 22;
      g.fillStyle = 'hsla(' + (95 + r() * 35) + ',34%,' + (28 + r() * 26) + '%,.85)';
      g.beginPath(); g.arc(x, y, s, 0, 6.29); g.fill();
    }
  });
  var frame = std({ color: 0xf1efe8, roughness: 0.6 });
  var win = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 4.4), new THREE.MeshBasicMaterial({ map: sky }));
  win.position.set(-7.6, 6.2, WZ + 0.2);
  back.add(win);
  [-3.65, 0, 3.65].forEach(function (dx) { box(back, 0.18, 4.6, 0.16, frame, -7.6 + dx, 6.2, WZ + 0.26, false); });
  [-2.25, 2.25].forEach(function (dy) { box(back, 7.5, 0.18, 0.2, frame, -7.6, 6.2 + dy, WZ + 0.26, false); });

  /* ---------- 시약 선반 ---------- */
  var amber = R.glossy(0x7a3f0e, { roughness: 0.18 });
  var clear = R.glass({ color: 0xcfe6ee, opacity: 0.34 });
  var cap = std({ color: 0x23272e, roughness: 0.5 });
  var label = std({ color: 0xf2ecdc, roughness: 0.85 });
  var liquids = [0x2f7fc4, 0x5aa86a, 0xc9962f, 0xb65a7a];
  var rnd = R.rng(17);
  [3.9, 6.2].forEach(function (y) {
    box(back, 9.4, 0.18, 1.1, wood, 7.2, y, WZ + 0.7);
    var n = low ? 6 : 10;
    for (var k = 0; k < n; k++) {
      var x = 2.9 + k * (8.6 / (n - 1)), h = 0.8 + rnd() * 0.55, rad = 0.26 + rnd() * 0.08;
      var isAmber = rnd() < 0.55, by = y + 0.09;
      cyl(back, rad, rad, h, isAmber ? amber : clear, x, by + h / 2, WZ + 0.75);
      if (!isAmber) cyl(back, rad * 0.9, rad * 0.9, h * 0.55, std({ color: liquids[k % 4], roughness: 0.3 }), x, by + h * 0.29, WZ + 0.75);
      cyl(back, rad * 0.45, rad * 0.45, 0.2, cap, x, by + h + 0.1, WZ + 0.75);
      cyl(back, rad * 1.015, rad * 1.015, h * 0.34, label, x, by + h * 0.45, WZ + 0.75);
    }
  });

  /* ---------- 수도꼭지 · 개수대 ---------- */
  var chrome = R.metal('chrome');
  box(room, 2.3, 0.06, 1.7, std({ color: 0x3f454d, roughness: 0.25, metalness: 0.6 }), -7.6, 0.02, -4.9);
  var pipe = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-7.6, 0, -6), new THREE.Vector3(-7.6, 1.7, -6),
    new THREE.Vector3(-7.6, 2.15, -5.55), new THREE.Vector3(-7.6, 1.95, -5.05), new THREE.Vector3(-7.6, 1.6, -4.95)
  ]);
  room.add(new THREE.Mesh(new THREE.TubeGeometry(pipe, 30, 0.11, 10, false), chrome));
  cyl(room, 0.24, 0.28, 0.22, chrome, -7.6, 0.11, -6);

  /* ---------- 노출 보정 ---------- */
  function tune() {
    var dark = document.body.classList.contains('dark-mode');
    scene.children.forEach(function (o) {
      if (o.isHemisphereLight) o.intensity = dark ? 0.26 : 0.40;
      else if (o.isAmbientLight) o.intensity = dark ? 0.08 : 0.07;
      else if (o.isDirectionalLight) o.intensity = o.castShadow ? (dark ? 0.55 : 0.82) : 0.22;
    });
    win.material.color.setHex(dark ? 0x26344f : 0xffffff);
  }
  if (o.tune) {
    tune();
    new MutationObserver(tune).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  /* 카메라가 벽 뒤로 돌아가면 벽을 숨긴다 */
  (function watch() {
    back.visible = camera.position.z > (WZ + 1) * k0;
    requestAnimationFrame(watch);
  })();
  }

  /* ---------- 야외 정원: 하늘 · 흙과 풀 · 나무 · 울타리 ---------- */
  function garden(o) {
    var scene = o.scene, renderer = o.renderer, k0 = o.scale || 1, low = isLow();
    if (low) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    var y = hideFloor(scene);
    if (o.y != null) y = o.y;
    var g = new THREE.Group(); g.scale.setScalar(k0); g.position.y = y; scene.add(g);
    var rnd = R.rng(41);

    var c = document.createElement('canvas'); c.width = 4; c.height = 256;
    var x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#5f9fe0'); gr.addColorStop(0.45, '#b9dcf5'); gr.addColorStop(0.55, '#eaf3ee'); gr.addColorStop(1, '#8aa06a');
    x.fillStyle = gr; x.fillRect(0, 0, 4, 256);
    var st = new THREE.CanvasTexture(c); st.encoding = THREE.sRGBEncoding;
    g.add(new THREE.Mesh(new THREE.SphereGeometry(90, 24, 16), new THREE.MeshBasicMaterial({ map: st, side: THREE.BackSide, fog: false })));

    var gm = R.grass({ repeat: [14, 14] }); gm.color.setHex(0xa9b596);
    var ground = new THREE.Mesh(new THREE.CircleGeometry(60, 48), gm);
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true;
    g.add(ground);

    /* 풀잎: 한 번에 그리는 인스턴스 */
    var blade = new THREE.PlaneGeometry(0.09, 0.55, 1, 3);
    var bp = blade.attributes.position;
    for (var i = 0; i < bp.count; i++) {
      var t = (bp.getY(i) + 0.275) / 0.55;
      bp.setXYZ(i, bp.getX(i) * (1 - t * 0.9), t * 0.55, t * t * 0.18);
    }
    blade.computeVertexNormals();
    var n = low ? 900 : 2600;
    var blades = new THREE.InstancedMesh(blade, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide }), n);
    var d = new THREE.Object3D(), col = new THREE.Color();
    var keep = o.clear || 7;
    for (var k = 0; k < n; k++) {
      var a = rnd() * Math.PI * 2, rad = keep + Math.pow(rnd(), 1.6) * 22;
      d.position.set(Math.cos(a) * rad, 0, Math.sin(a) * rad);
      d.rotation.set((rnd() - 0.5) * 0.4, rnd() * 6.28, (rnd() - 0.5) * 0.4);
      d.scale.setScalar(0.5 + rnd() * 1.1);
      d.updateMatrix();
      blades.setMatrixAt(k, d.matrix);
      blades.setColorAt(k, col.setHSL(0.24 + rnd() * 0.07, 0.42, 0.18 + rnd() * 0.16));
    }
    g.add(blades);

    /* 먼 나무와 덤불 */
    var trunk = R.wood(0x6b4a2b, { rings: 30 });
    var leafGeo = new THREE.IcosahedronGeometry(1, 2);
    var lp = leafGeo.attributes.position, v = new THREE.Vector3();
    for (var q = 0; q < lp.count; q++) {
      v.fromBufferAttribute(lp, q);
      v.multiplyScalar(1 + 0.22 * Math.sin(v.x * 9 + v.y * 7) * Math.sin(v.z * 8));
      lp.setXYZ(q, v.x, v.y, v.z);
    }
    leafGeo.computeVertexNormals();
    var greens = [0x4f7d3a, 0x5f8f45, 0x3f6b34, 0x6d9a4a].map(function (h) { return new THREE.MeshStandardMaterial({ color: h, roughness: 0.95, flatShading: true }); });
    var trees = low ? 14 : 26;
    for (var m = 0; m < trees; m++) {
      var ang = Math.PI * (0.62 + m / trees * 1.76) + rnd() * 0.12, far = 24 + rnd() * 10;
      var tx = Math.cos(ang) * far, tz = Math.sin(ang) * far, h = 2.4 + rnd() * 2;
      var tr = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, h, 8), trunk);
      tr.position.set(tx, h / 2, tz); g.add(tr);
      for (var e = 0; e < 4; e++) {
        var cr = new THREE.Mesh(leafGeo, greens[(m + e) % 4]);
        cr.position.set(tx + (rnd() - 0.5) * 2, h + rnd() * 1.6, tz + (rnd() - 0.5) * 2);
        cr.scale.setScalar(1.1 + rnd());
        g.add(cr);
      }
    }
  }

  window.SVLRoom = { lab: lab, garden: garden };
  if (window.SVL && window.SVL.scene) lab({ scene: window.SVL.scene, renderer: window.SVL.renderer, camera: window.SVL.camera, tune: true });
})();
