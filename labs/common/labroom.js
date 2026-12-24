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
  var S = window.SVL, R = window.SVLReal;
  if (!S || !R || !window.THREE) return;
  var scene = S.scene, renderer = S.renderer, camera = S.camera;

  var low = Math.min(window.innerWidth, window.innerHeight) < 600 || (navigator.deviceMemory || 8) <= 4;
  if (low) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));

  /* 원래의 둥근 판과 테두리는 숨긴다 */
  scene.children.forEach(function (o) {
    var p = o.isMesh && o.geometry && o.geometry.parameters;
    if (p && (p.radiusTop === 6.6 || (p.radius === 6.6 && p.tube))) o.visible = false;
    if (o.isDirectionalLight && o.castShadow && low) o.shadow.mapSize.set(1024, 1024);
  });

  /* 새하얀 받침판은 빛에 날아가므로 한 톤 낮춘다 */
  scene.traverse(function (o) {
    var p = o.isMesh && o.geometry && o.geometry.parameters;
    var c = p && o.material && o.material.color;
    if (c && p.width > 2.5 && p.height < 0.3 && c.r > 0.8 && c.g > 0.8 && c.b > 0.8) c.setHex(0xc6ccd2);
  });

  var room = new THREE.Group(), back = new THREE.Group();
  scene.add(room, back);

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
  tune();
  new MutationObserver(tune).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  /* 카메라가 벽 뒤로 돌아가면 벽을 숨긴다 */
  (function watch() {
    back.visible = camera.position.z > WZ + 1;
    requestAnimationFrame(watch);
  })();
})();
