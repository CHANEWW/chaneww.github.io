/* ============================================================
   Science Virtual LAB — 사실적 재질 공통 모듈 (SVLReal)
   ------------------------------------------------------------
   이미지 파일 없이 코드로 질감을 만들어 용량을 늘리지 않는다.
   · 환경 반사맵(스튜디오 조명) — 유리 · 금속 · 액체가 실제처럼 반사
   · 유리 / 액체 / 금속 / 실험대 / 나무 / 종이 / 암석 / 흙 재질
   · 살아 움직이는 불꽃 (분젠 버너 · 알코올램프 · 양초)
   · 천체: 태양(쌀알무늬 · 주연감광 · 코로나), 지구 · 달 · 행성 표면, 고리
   three.js r128 기준. 모든 함수는 window.SVLReal 아래에 있다.
   ============================================================ */
(function () {
  'use strict';
  if (typeof THREE === 'undefined') return;
  var R = {};

  /* ---------- 기본 도구 ---------- */
  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  R.rng = rng;

  /* 가로·세로 모두 이어지는(타일 가능한) 값 노이즈. octs = [[격자 수, 세기], ...] → 0~1 */
  function noise(W, H, octs, seed) {
    var out = new Float32Array(W * H), rnd = rng(seed || 7), tot = 0;
    for (var o = 0; o < octs.length; o++) {
      var cx = Math.max(1, Math.round(octs[o][0])), cy = Math.max(1, Math.round(octs[o][0] * H / W)), amp = octs[o][1];
      tot += amp;
      var grid = new Float32Array(cx * cy);
      for (var k = 0; k < grid.length; k++) grid[k] = rnd();
      for (var y = 0; y < H; y++) {
        var gy = y / H * cy, iy = Math.floor(gy), fy = gy - iy; fy = fy * fy * (3 - 2 * fy);
        var y0 = iy % cy, y1 = (iy + 1) % cy;
        for (var x = 0; x < W; x++) {
          var gx = x / W * cx, ix = Math.floor(gx), fx = gx - ix; fx = fx * fx * (3 - 2 * fx);
          var x0 = ix % cx, x1 = (ix + 1) % cx;
          var a = grid[y0 * cx + x0], b = grid[y0 * cx + x1], c = grid[y1 * cx + x0], d = grid[y1 * cx + x1];
          out[y * W + x] += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy);
        }
      }
    }
    for (var i = 0; i < out.length; i++) out[i] /= tot;
    return out;
  }
  R.noise = noise;

  function canvas(W, H) { var c = document.createElement('canvas'); c.width = W; c.height = H; return c; }
  R.canvas = canvas;
  function tex(c, rx, ry) {
    var t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    if (rx || ry) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx || 1, ry || rx || 1); }
    return t;
  }
  R.tex = tex;
  function hexRGB(h) { if (typeof h === 'string') h = parseInt(h.replace('#', ''), 16); return [(h >> 16) & 255, (h >> 8) & 255, h & 255]; }
  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
  /* 노이즈 필드 → 색 캔버스 (fn(n, x, y) → [r,g,b]) */
  function paint(W, H, fn) {
    var c = canvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var col = fn(x, y), k = (y * W + x) * 4;
      d[k] = clamp(col[0]); d[k + 1] = clamp(col[1]); d[k + 2] = clamp(col[2]); d[k + 3] = col.length > 3 ? clamp(col[3]) : 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }
  R.paint = paint;

  /* ---------- 환경 반사맵 (밝은 실험실 스튜디오) ---------- */
  var envTex = null, envWaiting = [], envPending = false;
  function studioCanvas() {
    var W = 512, H = 256, c = canvas(W, H), g = c.getContext('2d');
    var gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#fdfdfd'); gr.addColorStop(0.42, '#e6eaef'); gr.addColorStop(0.5, '#c9d0d8');
    gr.addColorStop(0.56, '#8f98a3'); gr.addColorStop(1, '#5d6570');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // 천장 조명 띠 · 창문
    g.fillStyle = '#ffffff';
    for (var i = 0; i < 4; i++) g.fillRect(30 + i * 128, 22, 70, 16);
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.fillRect(200, 70, 110, 46); g.fillStyle = '#b9c3cd'; g.fillRect(253, 70, 4, 46); g.fillRect(200, 92, 110, 3);
    g.fillStyle = 'rgba(255,255,255,0.8)'; g.fillRect(440, 80, 50, 36);
    // 바닥 쪽의 어두운 가구 반사
    g.fillStyle = 'rgba(60,66,74,0.5)'; g.fillRect(0, 140, W, 10);
    return c;
  }
  function buildEnv(renderer) {
    if (envTex || !renderer) return envTex;
    try {
      var pm = new THREE.PMREMGenerator(renderer);
      var t = new THREE.CanvasTexture(studioCanvas());
      t.mapping = THREE.EquirectangularReflectionMapping;
      envTex = pm.fromEquirectangular(t).texture;
      pm.dispose(); t.dispose();
    } catch (e) { envTex = null; return null; }
    envWaiting.forEach(function (m) { m.envMap = envTex; m.needsUpdate = true; });
    envWaiting.length = 0;
    return envTex;
  }
  /* 실험에서 renderer 를 만든 뒤 한 번 부르면 된다 (안 불러도 첫 렌더 직후 자동으로 붙는다) */
  R.init = function (renderer) { return buildEnv(renderer); };
  function useEnv(m, intensity) {
    m.envMapIntensity = intensity == null ? 1 : intensity;
    if (envTex) { m.envMap = envTex; return m; }
    envWaiting.push(m);
    var prev = m.onBeforeCompile;
    m.onBeforeCompile = function (shader, renderer) {
      if (prev) prev.call(this, shader, renderer);
      if (!envTex && !envPending && renderer) { envPending = true; setTimeout(function () { buildEnv(renderer); }, 0); }
    };
    return m;
  }
  R.useEnv = useEnv;
  R.envMap = function () { return envTex; };

  /* [점검 P2-1] 단색 배경(0xf2f2f7)을 위(#f7fbff)→아래(#dbe7f4) 부드러운 그라데이션으로.
     실험 코드는 scene.background.setHex(...) 대신 SVLReal.applyBg(scene, hex) 를 부른다.
     밝은 모드 색(0xf2f2f7)일 때만 그라데이션, 그 밖의 색(야간·달 등)은 기존처럼 단색이다. */
  var bgTex = null;
  R.applyBg = function (scene, hex) {
    if (hex === 0xf2f2f7) {
      if (!bgTex) {
        var c = document.createElement('canvas'); c.width = 2; c.height = 256;
        var g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
        gr.addColorStop(0, '#f7fbff'); gr.addColorStop(1, '#dbe7f4');
        g.fillStyle = gr; g.fillRect(0, 0, 2, 256);
        bgTex = new THREE.CanvasTexture(c);
        bgTex.encoding = THREE.sRGBEncoding;
      }
      scene.background = bgTex;
    } else if (scene.background && scene.background.isColor) {
      scene.background.setHex(hex);
    } else {
      scene.background = new THREE.Color(hex);
    }
  };

  /* 시선과 표면이 비스듬할수록 불투명해지는 프레넬 (유리 가장자리가 진해 보이게). edge = 가장자리 불투명도 배율 */
  function fresnelAlpha(m, edge, key) {
    var prev = m.onBeforeCompile;
    m.onBeforeCompile = function (shader, renderer) {
      if (prev) prev.call(this, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <tonemapping_fragment>',
        'float svlFr = pow(max(0.0, 1.0 - abs(dot(normalize(vViewPosition), normal))), 2.5);\n' +
        'gl_FragColor.a = mix(gl_FragColor.a, min(0.95, gl_FragColor.a * ' + edge.toFixed(3) + '), svlFr);\n#include <tonemapping_fragment>');
    };
    m.customProgramCacheKey = function () { return key + edge.toFixed(3); };
    return m;
  }

  /* ---------- 재질 ---------- */
  /* 유리: 거의 투명 + 환경 반사 + 가장자리 진하게 */
  R.glass = function (o) {
    o = o || {};
    var m = new THREE.MeshPhysicalMaterial({
      color: o.color != null ? o.color : 0xf4fbff, transparent: true, opacity: o.opacity != null ? o.opacity : 0.14,
      roughness: o.roughness != null ? o.roughness : 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03,
      side: o.side != null ? o.side : THREE.DoubleSide, depthWrite: false
    });
    useEnv(m, o.env != null ? o.env : 1.3);
    return fresnelAlpha(m, (o.edge != null ? o.edge : 0.55) / m.opacity, 'svlglass');
  };
  /* 액체: 색이 있는 반투명 + 수면 광택 */
  R.liquid = function (color, opacity, o) {
    o = o || {};
    var m = new THREE.MeshPhysicalMaterial({
      color: color != null ? color : 0x9fd3f5, transparent: true, opacity: opacity != null ? opacity : 0.55,
      roughness: 0.12, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.08,
      side: o.side != null ? o.side : THREE.FrontSide, depthWrite: !!o.depthWrite
    });
    useEnv(m, o.env != null ? o.env : 0.35);
    return fresnelAlpha(m, 1.6, 'svlliquid');
  };
  /* 잔물결 노멀맵 — 수면에 쓰고 R.animateWater(mesh) 로 흐르게 한다 */
  var rippleTex = null;
  R.rippleNormal = function () {
    if (rippleTex) return rippleTex;
    var N = 256, h = noise(N, N, [[8, 0.5], [16, 0.3], [32, 0.2]], 101);
    var c = paint(N, N, function (x, y) {
      var nx = (h[y * N + (x + N - 1) % N] - h[y * N + (x + 1) % N]) * 6, ny = (h[((y + N - 1) % N) * N + x] - h[((y + 1) % N) * N + x]) * 6, l = Math.sqrt(nx * nx + ny * ny + 1);
      return [(nx / l * 0.5 + 0.5) * 255, (ny / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255];
    });
    rippleTex = tex(c, 3, 3);
    return rippleTex;
  };
  /* 물: 색이 있는 반투명 + 잔물결 반사 */
  R.water = function (color, opacity, o) {
    o = o || {};
    var m = new THREE.MeshPhysicalMaterial({
      color: color != null ? color : 0x2f8fcf, transparent: true, opacity: opacity != null ? opacity : 0.55,
      roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04, normalMap: R.rippleNormal(),
      normalScale: new THREE.Vector2(o.ripple || 0.35, o.ripple || 0.35), side: o.side != null ? o.side : THREE.FrontSide, depthWrite: false
    });
    return useEnv(m, o.env != null ? o.env : 0.8);
  };
  R.animateWater = function (mesh, speed) {
    var t0 = performance.now(), sp = speed || 1, prev = mesh.onBeforeRender;
    mesh.onBeforeRender = function (a, b, c, d, e, f) {
      if (prev) prev.call(this, a, b, c, d, e, f);
      var t = (performance.now() - t0) / 1000 * sp, nm = mesh.material.normalMap;
      if (nm) { nm.offset.set(t * 0.012, t * 0.007); }
    };
    return mesh;
  };

  /* 금속 (steel · chrome · alu · brass · copper · iron · gold) — 결 무늬가 있는 금속 */
  var metalCols = { steel: [0xc5cad0, 0.32], chrome: [0xf2f4f6, 0.1], alu: [0xd6dade, 0.38], brass: [0xd8b25a, 0.3], copper: [0xd0805a, 0.32], iron: [0x7e858c, 0.55], gold: [0xf0c552, 0.22], black: [0x2a2d31, 0.45] };
  var brushedTex = null;
  function brushed() {
    if (brushedTex) return brushedTex;
    var W = 256, H = 256, n = noise(W, H, [[256, 0.6], [64, 0.4]], 3), n2 = noise(W, H, [[4, 1]], 4);
    var c = paint(W, H, function (x, y) {
      // 가로 방향으로 길게 늘인 결
      var v = n[y * W + ((x * 0.05) | 0)] * 0.55 + n[y * W + x] * 0.15 + n2[y * W + x] * 0.3;
      var k = 180 + v * 75; return [k, k, k];
    });
    brushedTex = tex(c, 1, 1);
    return brushedTex;
  }
  R.metal = function (kind, o) {
    o = o || {};
    var mc = metalCols[kind] || metalCols.steel;
    var m = new THREE.MeshStandardMaterial({
      color: o.color != null ? o.color : mc[0], metalness: kind === 'black' ? 0.6 : 1, roughness: o.roughness != null ? o.roughness : mc[1],
      roughnessMap: o.brushed === false ? null : brushed()
    });
    if (o.brushed !== false) m.roughness = Math.min(1, m.roughness * 1.35);
    return useEnv(m, o.env != null ? o.env : 1);
  };
  /* 플라스틱 / 도자기 등 매끈한 표면 */
  R.glossy = function (color, o) {
    o = o || {};
    var m = new THREE.MeshPhysicalMaterial({ color: color, roughness: o.roughness != null ? o.roughness : 0.35, metalness: 0, clearcoat: o.clearcoat != null ? o.clearcoat : 0.6, clearcoatRoughness: 0.2 });
    return useEnv(m, o.env != null ? o.env : 0.7);
  };

  /* 실험대 상판 (dark = 검은 에폭시, light = 밝은 세라믹) */
  R.benchTexture = function (tone, size) {
    var W = 512, H = 512, n = noise(W, H, [[6, 0.5], [24, 0.3], [128, 0.2]], tone === 'light' ? 11 : 12), r = rng(5);
    var base = tone === 'light' ? [214, 218, 222] : [46, 50, 55];
    var c = paint(W, H, function (x, y) {
      var v = (n[y * W + x] - 0.5) * (tone === 'light' ? 18 : 22), s = r() < 0.02 ? (tone === 'light' ? -22 : 26) * r() : 0;
      return [base[0] + v + s, base[1] + v + s, base[2] + v + s + 2];
    });
    // 오래 쓴 실험대의 옅은 얼룩·자국
    var g = c.getContext('2d');
    for (var i = 0; i < 5; i++) {
      var x = r() * W, y = r() * H, rad = 30 + r() * 60, gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, tone === 'light' ? 'rgba(150,140,120,0.05)' : 'rgba(255,255,255,0.025)'); gr.addColorStop(0.7, tone === 'light' ? 'rgba(150,140,120,0.03)' : 'rgba(255,255,255,0.015)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, 6.29); g.fill();
    }
    return tex(c, size ? size[0] : 1, size ? size[1] : 1);
  };
  R.bench = function (tone, size) {
    var t = R.benchTexture(tone || 'dark', size);
    var m = new THREE.MeshPhysicalMaterial({ map: t, bumpMap: t, bumpScale: 0.002, color: tone === 'light' ? 0xffffff : 0x666a71, roughness: tone === 'light' ? 0.42 : 0.34, clearcoat: 0.4, clearcoatRoughness: 0.3 });
    return useEnv(m, tone === 'light' ? 0.5 : 0.35);
  };
  /* 나무 (결 · 옹이) */
  R.woodTexture = function (color, o) {
    o = o || {};
    var W = 512, H = 256, base = hexRGB(color != null ? color : 0xb5844f), n = noise(W, H, [[8, 0.6], [32, 0.4]], o.seed || 21), f = noise(W, H, [[256, 1]], 22);
    var rings = o.rings || 26;
    var c = paint(W, H, function (x, y) {
      var w = Math.sin((y / H * rings + n[y * W + x] * 1.6) * Math.PI * 2) * 0.5 + 0.5;
      var k = 1 - 0.22 * Math.pow(w, 3) + (f[y * W + ((x * 0.1) | 0)] - 0.5) * 0.12;
      return [base[0] * k, base[1] * k, base[2] * k];
    });
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  R.wood = function (color, o) {
    var t = R.woodTexture(color, o);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.004, roughness: (o && o.roughness) || 0.62, metalness: 0 });
  };
  /* 마루 바닥 (널빤지) */
  R.planksTexture = function (color, o) {
    o = o || {};
    var src = R.woodTexture(color != null ? color : 0xa97e52, { rings: 70, seed: 23 }).image;
    var W = 1024, H = 1024, rows = o.rows || 8, c = canvas(W, H), g = c.getContext('2d'), r = rng(29), ph = H / rows;
    for (var i = 0; i < rows; i++) {
      var off = r() * W, len = W * (0.45 + r() * 0.4);
      for (var x = -off; x < W; x += len) {
        g.save(); g.beginPath(); g.rect(x, i * ph, len, ph); g.clip();
        g.drawImage(src, r() * 200, r() * 100, 300, 60, x, i * ph, len, ph);
        g.fillStyle = 'rgba(' + (r() < 0.5 ? '0,0,0,' : '255,240,220,') + (r() * 0.12) + ')'; g.fillRect(x, i * ph, len, ph);
        g.restore();
        g.fillStyle = 'rgba(40,25,12,0.55)'; g.fillRect(x, i * ph, 2, ph);
      }
      g.fillStyle = 'rgba(40,25,12,0.6)'; g.fillRect(0, i * ph, W, 2);
    }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  R.planks = function (color, o) {
    var t = R.planksTexture(color, o);
    var m = new THREE.MeshPhysicalMaterial({ map: t, bumpMap: t, bumpScale: 0.002, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3, color: (o && o.tint) || 0xd6d0c8 });
    return useEnv(m, 0.4);
  };

  /* 종이 (거름종이 · 공책) — 섬유 질감 */
  R.paperTexture = function (color, o) {
    o = o || {};
    var W = 512, H = 512, base = hexRGB(color != null ? color : 0xf7f5ee), n = noise(W, H, [[16, 0.5], [96, 0.5]], o.seed || 31);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 16; return [base[0] + v, base[1] + v, base[2] + v * 0.9]; });
    var g = c.getContext('2d'), r = rng(33);
    g.lineWidth = 0.7;
    for (var i = 0; i < 1800; i++) {
      var x = r() * W, y = r() * H, a = r() * 6.28, l = 4 + r() * 14;
      g.strokeStyle = 'rgba(' + (r() < 0.5 ? '255,255,255' : '160,150,130') + ',' + (0.08 + r() * 0.12) + ')';
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + 0.5) * l * 0.5, y + Math.sin(a + 0.5) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  /* 당구대 펠트 (보풀 결) */
  R.feltTexture = function (color, o) {
    o = o || {};
    var W = 512, H = 512, base = hexRGB(color != null ? color : 0x1f7a4a), n = noise(W, H, [[16, 0.5], [128, 0.5]], 111), r = rng(112);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 10 + (r() - 0.5) * 14; return [base[0] + v * 0.6, base[1] + v, base[2] + v * 0.8]; });
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };

  /* 꼬인 밧줄 (TubeGeometry 의 u=길이, v=둘레 방향) */
  R.ropeTexture = function (color, o) {
    o = o || {};
    var W = 128, H = 128, base = hexRGB(color != null ? color : 0xc9a878), n = noise(W, H, [[32, 1]], 81);
    var c = paint(W, H, function (x, y) {
      var s1 = (x / W * 3 + y / H) % 1;                                  // 3가닥이 비스듬히 꼬임
      var ridge = Math.pow(Math.sin(s1 * Math.PI), 0.6);
      var fib = Math.sin((x * 0.9 - y * 2.2)) * 0.06 + (n[y * W + x] - 0.5) * 0.18;
      var k = 0.55 + 0.45 * ridge + fib;
      return [base[0] * k, base[1] * k, base[2] * k];
    });
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  R.rope = function (color, o) {
    var t = R.ropeTexture(color, o);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.01, roughness: 0.95, metalness: 0 });
  };
  /* 아스팔트 (자갈 알갱이 + 얼룩) */
  R.asphaltTexture = function (o) {
    o = o || {};
    var W = 512, H = 512, n = noise(W, H, [[6, 0.5], [30, 0.3], [128, 0.2]], 131), r = rng(132);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 26 + (r() - 0.5) * 40; return [70 + v, 72 + v, 76 + v]; });
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  /* 잎이 뭉게뭉게 달린 나무 (줄기 + 여러 덩어리 잎) */
  R.tree = function (o) {
    o = o || {};
    var h = o.height || 3, g = new THREE.Group(), r = rng(o.seed || 5);
    var barkT = R.rockTexture('basalt', { color: 0x5a4430, repeat: [1, 2] });
    var trunk = new THREE.Mesh(new THREE.CylinderGeometry(h * 0.05, h * 0.08, h * 0.55, 10), new THREE.MeshStandardMaterial({ map: barkT, bumpMap: barkT, bumpScale: 0.03, color: 0xb09a86, roughness: 0.95 }));
    trunk.position.y = h * 0.275; trunk.castShadow = true; g.add(trunk);
    var leafT = R.grassTexture({ color: o.leaf || 0x4f8f3a, repeat: [2, 2], seed: (o.seed || 5) + 3 });
    var leafM = new THREE.MeshStandardMaterial({ map: leafT, bumpMap: leafT, bumpScale: 0.05, roughness: 0.9, flatShading: true });
    for (var i = 0; i < 7; i++) {
      var gg = new THREE.IcosahedronGeometry(h * (0.2 + r() * 0.12), 1), pp = gg.attributes.position;
      for (var k = 0; k < pp.count; k++) { var f = 0.85 + r() * 0.3; pp.setXYZ(k, pp.getX(k) * f, pp.getY(k) * f, pp.getZ(k) * f); }
      gg.computeVertexNormals();
      var b = new THREE.Mesh(gg, leafM);
      var a = r() * 6.28, rr = i ? h * (0.12 + r() * 0.12) : 0;
      b.position.set(Math.cos(a) * rr, h * (0.68 + r() * 0.22), Math.sin(a) * rr);
      b.castShadow = true; g.add(b);
    }
    return g;
  };

  /* 스펀지 (크고 작은 구멍) */
  R.spongeTexture = function (color, o) {
    o = o || {};
    var W = 512, H = 512, base = hexRGB(color != null ? color : 0xf3cf6b), n = noise(W, H, [[20, 0.6], [80, 0.4]], 141);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 30; return [base[0] + v, base[1] + v, base[2] + v * 0.6]; });
    var g = c.getContext('2d'), r = rng(142);
    for (var i = 0; i < 2600; i++) {
      var x = r() * W, y = r() * H, rad = 0.8 + Math.pow(r(), 3) * 6;
      g.fillStyle = 'rgba(' + (base[0] * 0.45 | 0) + ',' + (base[1] * 0.4 | 0) + ',' + (base[2] * 0.3 | 0) + ',' + (0.35 + r() * 0.4) + ')';
      g.beginPath(); g.ellipse(x, y, rad, rad * (0.6 + r() * 0.5), r() * 3, 0, 6.29); g.fill();
    }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  /* 붉은 벽돌 (구운 흙 + 작은 구멍 · 모래 알갱이) */
  R.brickTexture = function (o) {
    o = o || {};
    var W = 512, H = 256, n = noise(W, H, [[6, 0.5], [30, 0.3], [120, 0.2]], 151), r = rng(152);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 50, s = (r() - 0.5) * 26; return [172 + v + s, 82 + v * 0.6 + s * 0.6, 58 + v * 0.4 + s * 0.4]; });
    var g = c.getContext('2d');
    for (var i = 0; i < 260; i++) { g.fillStyle = 'rgba(60,25,15,' + (0.3 + r() * 0.4) + ')'; g.beginPath(); g.arc(r() * W, r() * H, 0.6 + r() * 2, 0, 6.29); g.fill(); }
    for (var j = 0; j < 30; j++) { g.fillStyle = 'rgba(230,200,170,0.25)'; g.beginPath(); g.arc(r() * W, r() * H, 3 + r() * 8, 0, 6.29); g.fill(); }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };

  /* 콘크리트 */
  R.concreteTexture = function (o) {
    o = o || {};
    var W = 512, H = 512, n = noise(W, H, [[8, 0.5], [40, 0.3], [200, 0.2]], 91), r = rng(92);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 40 + (r() - 0.5) * 14; return [168 + v, 166 + v, 160 + v]; });
    var g = c.getContext('2d');
    for (var i = 0; i < 120; i++) { g.fillStyle = 'rgba(70,70,70,' + (0.2 + r() * 0.3) + ')'; g.beginPath(); g.arc(r() * W, r() * H, 0.6 + r() * 2, 0, 6.29); g.fill(); }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  R.concrete = function (o) {
    var t = R.concreteTexture(o);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.01, roughness: 0.95, color: (o && o.tint) || 0xffffff });
  };

  /* 흙 / 모래 */
  R.soilTexture = function (color, o) {
    o = o || {};
    var W = 512, H = 512, base = hexRGB(color != null ? color : 0x6b4a2f), n = noise(W, H, [[12, 0.5], [64, 0.3], [256, 0.2]], o.seed || 41), r = rng(42);
    var c = paint(W, H, function (x, y) {
      var v = (n[y * W + x] - 0.5) * 60, s = r() < 0.06 ? (r() - 0.4) * 70 : 0;
      return [base[0] + v + s, base[1] + v * 0.85 + s, base[2] + v * 0.7 + s * 0.8];
    });
    var g = c.getContext('2d');
    for (var i = 0; i < 260; i++) { // 작은 돌 · 알갱이
      var x = r() * W, y = r() * H, rad = 1 + r() * 3.5, k = 90 + r() * 90;
      g.fillStyle = 'rgba(' + (k + 20 | 0) + ',' + (k | 0) + ',' + (k - 20 | 0) + ',0.75)';
      g.beginPath(); g.ellipse(x, y, rad, rad * (0.6 + r() * 0.4), r() * 3, 0, 6.29); g.fill();
    }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  /* 잔디 (풀잎 결이 보이는) */
  R.grassTexture = function (o) {
    o = o || {};
    var W = 512, H = 512, n = noise(W, H, [[6, 0.5], [24, 0.3], [96, 0.2]], o.seed || 71), r = rng((o.seed || 71) + 1);
    var base = hexRGB(o.color != null ? o.color : 0x5a8f3a);
    var c = paint(W, H, function (x, y) { var v = (n[y * W + x] - 0.5) * 50; return [base[0] + v * 0.7, base[1] + v, base[2] + v * 0.5]; });
    var g = c.getContext('2d');
    for (var i = 0; i < 9000; i++) {
      var x = r() * W, y = r() * H, l = 3 + r() * 7, a = -Math.PI / 2 + (r() - 0.5) * 0.9, k = r();
      g.strokeStyle = k < 0.5 ? 'rgba(40,80,25,0.5)' : k < 0.85 ? 'rgba(120,170,70,0.45)' : 'rgba(170,160,90,0.4)';
      g.lineWidth = 0.8 + r() * 0.6;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  R.grass = function (o) {
    var t = R.grassTexture(o);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: 0.01, roughness: 0.95, metalness: 0 });
  };
  /* 달 표면 흙 (레골리스: 회색 가루 + 작은 크레이터) */
  R.regolithTexture = function (o) {
    o = o || {};
    var t = tex(R.moonCanvas(1024, { base: [158, 156, 150], noMaria: true, craters: 260, rays: false, seed: 77 }), o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
    return t;
  };
  /* 눈금자 (세로) — 높이 h(m), 1m 마다 숫자, 10cm 마다 눈금 */
  R.rulerTexture = function (meters, o) {
    o = o || {};
    var W = 128, H = 128 * meters, c = canvas(W, Math.min(4096, H)), g = c.getContext('2d'), ppm = c.height / meters;
    g.fillStyle = o.bg || '#f3e6b8'; g.fillRect(0, 0, W, c.height);
    g.fillStyle = 'rgba(0,0,0,0.05)'; for (var i = 0; i < 40; i++) g.fillRect(0, Math.random() * c.height, W, 1);
    g.strokeStyle = '#1f2328'; g.fillStyle = '#1f2328'; g.font = 'bold 34px sans-serif';
    for (var d = 0; d <= meters * 10; d++) {
      var y = c.height - d * ppm / 10, major = d % 10 === 0, mid = d % 5 === 0;
      g.lineWidth = major ? 4 : 2;
      g.beginPath(); g.moveTo(0, y); g.lineTo(major ? 70 : mid ? 46 : 28, y); g.stroke();
      if (major && d > 0) g.fillText((d / 10) + 'm', 62, y + 34);
    }
    return tex(c);
  };

  /* 암석 질감: sandstone · shale · limestone · conglomerate · mudstone · granite · basalt · coal */
  R.rockTexture = function (kind, o) {
    o = o || {};
    var W = 512, H = 256, r = rng((o.seed || 50) + kind.length * 13), n = noise(W, H, [[8, 0.4], [40, 0.35], [160, 0.25]], (o.seed || 50) + kind.length);
    var bands = noise(W, H, [[3, 1]], 61);
    var pal = {
      sandstone: [[212, 176, 122], 34], shale: [[96, 98, 104], 18], limestone: [[205, 203, 190], 22], conglomerate: [[170, 140, 104], 26],
      mudstone: [[140, 118, 96], 20], granite: [[200, 192, 188], 30], basalt: [[64, 64, 68], 16], coal: [[34, 33, 35], 12], tuff: [[186, 176, 160], 26]
    }[kind] || [[160, 150, 140], 24];
    var base = o.color != null ? hexRGB(o.color) : pal[0], amp = pal[1];
    var c = paint(W, H, function (x, y) {
      var v = (n[y * W + x] - 0.5) * amp * 2, lam = 0;
      if (kind === 'shale' || kind === 'mudstone') lam = Math.sin((y + bands[y * W + x] * 30) * 0.9) * (kind === 'shale' ? 10 : 5);
      if (kind === 'sandstone') lam = Math.sin((y * 0.35 + x * 0.06 + bands[y * W + x] * 12)) * 7;
      var s = (kind === 'sandstone' || kind === 'granite' || kind === 'tuff') ? (r() - 0.5) * (kind === 'granite' ? 40 : 26) : (r() - 0.5) * 8;
      return [base[0] + v + lam + s, base[1] + v + lam + s, base[2] + v * 0.9 + lam + s];
    });
    var g = c.getContext('2d'), i, x, y, rad;
    if (kind === 'granite') for (i = 0; i < 900; i++) { x = r() * W; y = r() * H; rad = 1 + r() * 3; g.fillStyle = r() < 0.5 ? 'rgba(30,30,32,0.8)' : 'rgba(225,180,170,0.6)'; g.fillRect(x, y, rad, rad * (0.5 + r())); }
    if (kind === 'conglomerate') for (i = 0; i < 170; i++) {
      x = r() * W; y = r() * H; rad = 3 + r() * 11; var k = 110 + r() * 120;
      var gr = g.createRadialGradient(x - rad * 0.3, y - rad * 0.3, 1, x, y, rad);
      gr.addColorStop(0, 'rgb(' + (k + 30 | 0) + ',' + (k + 25 | 0) + ',' + (k + 15 | 0) + ')'); gr.addColorStop(1, 'rgb(' + (k * 0.6 | 0) + ',' + (k * 0.55 | 0) + ',' + (k * 0.5 | 0) + ')');
      g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rad, rad * (0.6 + r() * 0.35), r() * 3, 0, 6.29); g.fill();
    }
    if (kind === 'limestone') for (i = 0; i < 26; i++) { // 조개 화석 조각
      x = r() * W; y = r() * H; rad = 3 + r() * 6; g.strokeStyle = 'rgba(120,115,100,0.5)'; g.lineWidth = 1;
      g.beginPath(); g.arc(x, y, rad, Math.PI, 0); g.stroke();
      for (var j = -2; j <= 2; j++) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + j * rad * 0.4, y - rad * 0.95 + Math.abs(j) * rad * 0.12); g.stroke(); }
    }
    if (kind === 'basalt') for (i = 0; i < 140; i++) { x = r() * W; y = r() * H; rad = 0.8 + r() * 2.2; g.fillStyle = 'rgba(15,15,18,0.7)'; g.beginPath(); g.arc(x, y, rad, 0, 6.29); g.fill(); }
    if (kind === 'coal') for (i = 0; i < 60; i++) { x = r() * W; y = r() * H; g.fillStyle = 'rgba(120,120,130,0.25)'; g.fillRect(x, y, 6 + r() * 18, 1); }
    return tex(c, o.repeat ? o.repeat[0] : 1, o.repeat ? o.repeat[1] : 1);
  };
  R.rock = function (kind, o) {
    var t = R.rockTexture(kind, o);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: (o && o.bump) || 0.02, color: (o && o.tint != null) ? o.tint : ({ limestone: 0xcfcfcf, granite: 0xdadada, tuff: 0xdadada }[kind] || 0xffffff), roughness: kind === 'coal' ? 0.55 : 0.92, metalness: 0 });
  };

  /* 비커 · 메스실린더 눈금 (투명 배경에 흰/검은 인쇄) — 원통 겉면에 덧씌운다 */
  R.gradTexture = function (o) {
    o = o || {};
    var W = 512, H = 512, c = canvas(W, H), g = c.getContext('2d'), n = o.lines || 10, col = o.color || 'rgba(40,50,60,0.85)';
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 3; g.font = 'bold 22px sans-serif';
    var x0 = o.x != null ? o.x : 40, top = o.top != null ? o.top : 0.12, bot = o.bottom != null ? o.bottom : 0.92;
    for (var i = 0; i <= n * 2; i++) {
      var y = H * (bot - (bot - top) * i / (n * 2)), major = i % 2 === 0;
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + (major ? 46 : 26), y); g.stroke();
      if (major && i > 0 && o.labels !== false) g.fillText(String((o.step || 10) * i / 2), x0 + 54, y + 8);
    }
    if (o.title) { g.font = 'bold 26px sans-serif'; g.fillText(o.title, x0, H * (top - 0.04)); }
    var t = tex(c); t.wrapS = THREE.RepeatWrapping;
    return t;
  };
  R.gradMaterial = function (o) {
    return new THREE.MeshBasicMaterial({ map: R.gradTexture(o), transparent: true, depthWrite: false, side: THREE.FrontSide });
  };

  /* 가로 눈금 띠 (광학대 · 레일 위) — 길이 len(단위), 1단위마다 숫자 */
  R.scaleStripTexture = function (len, o) {
    o = o || {};
    var ppu = 64, W = Math.min(4096, Math.round(len * ppu)), H = 64, c = canvas(W, H), g = c.getContext('2d'), u = W / len;
    g.fillStyle = o.bg || '#e9ecef'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#1f2328'; g.fillStyle = '#1f2328'; g.font = 'bold 20px sans-serif'; g.textAlign = 'center';
    var start = o.start != null ? o.start : -len / 2;
    for (var i = 0; i <= len * 10; i++) {
      var x = i * u / 10, major = i % 10 === 0;
      g.lineWidth = major ? 2.5 : 1.2;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, major ? 30 : i % 5 === 0 ? 20 : 12); g.stroke();
      if (major) g.fillText(String(Math.round(start + i / 10)), Math.min(W - 12, Math.max(12, x)), 54);
    }
    return tex(c);
  };

  /* 반원 각도기 (투명 아크릴에 인쇄된 눈금) — 지름 방향이 위쪽(0°가 아래) */
  R.protractorTexture = function () {
    var W = 1024, H = 512, c = canvas(W, H), g = c.getContext('2d'), cx = W / 2, cy = 0, R0 = 500;
    g.fillStyle = 'rgba(235,245,255,0.35)'; g.beginPath(); g.arc(cx, cy, R0, 0, Math.PI); g.fill();
    g.strokeStyle = 'rgba(20,30,45,0.85)'; g.fillStyle = 'rgba(20,30,45,0.9)'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center';
    for (var d = 0; d <= 180; d++) {
      var a = d * Math.PI / 180, l = d % 10 === 0 ? 46 : d % 5 === 0 ? 30 : 16;
      g.lineWidth = d % 10 === 0 ? 3 : 1.5;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * R0, cy + Math.sin(a) * R0); g.lineTo(cx + Math.cos(a) * (R0 - l), cy + Math.sin(a) * (R0 - l)); g.stroke();
      if (d % 10 === 0) { var lab = Math.abs(90 - d); g.fillText(lab + '°', cx + Math.cos(a) * (R0 - 72), cy + Math.sin(a) * (R0 - 72) + 9); }
    }
    g.lineWidth = 2; g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, R0); g.stroke();
    return tex(c);
  };

  /* 둥근 테두리와 두께가 있는 비커(LatheGeometry). r=반지름, h=높이 */
  R.beakerGeometry = function (r, h, o) {
    o = o || {};
    var t = o.wall || r * 0.035, pts = [], seg = o.segments || 48;
    pts.push(new THREE.Vector2(0, 0));
    pts.push(new THREE.Vector2(r - r * 0.08, 0));
    pts.push(new THREE.Vector2(r, r * 0.08));
    pts.push(new THREE.Vector2(r, h - t));
    pts.push(new THREE.Vector2(r + t * 1.6, h));            // 입구의 말린 테두리
    pts.push(new THREE.Vector2(r - t, h + t * 0.3));
    pts.push(new THREE.Vector2(r - t, r * 0.08 + t));
    pts.push(new THREE.Vector2(r - r * 0.08 - t, t));
    pts.push(new THREE.Vector2(0, t));
    return new THREE.LatheGeometry(pts, seg);
  };

  /* ---------- 불꽃 ---------- */
  var flameVS = [
    'uniform float uTime; uniform float uSeed; varying vec2 vUv; varying float vFace;',
    'void main(){ vUv = uv; vec3 p = position;',
    ' float h = clamp(uv.y, 0.0, 1.0);',
    ' p.x += sin(uTime*9.0 + h*6.0 + uSeed)*0.06*h*h; p.z += cos(uTime*7.3 + h*5.0 + uSeed)*0.05*h*h;',
    ' p.y *= 1.0 + sin(uTime*13.0 + uSeed)*0.04;',
    ' vec4 mv = modelViewMatrix*vec4(p,1.0); vec3 n = normalize(normalMatrix*normal); vFace = abs(dot(n, normalize(-mv.xyz)));',
    ' gl_Position = projectionMatrix*mv; }'
  ].join('\n');
  var flameFS = [
    'uniform vec3 uCol; uniform vec3 uCore; uniform float uTime; uniform float uAlpha; varying vec2 vUv; varying float vFace;',
    'float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);} ',
    'float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}',
    'void main(){ float h = vUv.y;',
    ' float n = vn(vec2(vUv.x*8.0, h*4.0 - uTime*3.5))*0.6 + vn(vec2(vUv.x*16.0, h*9.0 - uTime*6.0))*0.4;',
    ' float body = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.45 + n*0.35, 1.0, h));',
    ' float soft = pow(vFace, 0.8);',
    ' vec3 c = mix(uCore, uCol, smoothstep(0.0, 0.35, h)); c = mix(c, vec3(1.0,0.97,0.85), soft*0.35*(1.0-h));',
    ' float a = body * soft * uAlpha; if(a < 0.01) discard; gl_FragColor = vec4(c, a); }'
  ].join('\n');
  function flameGeom(r, h) {
    var pts = [], N = 18;
    for (var i = 0; i <= N; i++) {
      var t = i / N, y = t * h, w = r * Math.sin(Math.PI * Math.pow(t, 0.62)) * (1 - t * 0.35);
      pts.push(new THREE.Vector2(Math.max(0.0001, w), y));
    }
    return new THREE.LatheGeometry(pts, 24);
  }
  /* 불꽃 만들기 — 반환 group.setColor(hex), group.setPower(0~1). 흔들림은 자동.
     o.colorFrom 에 기존 재질을 주면 그 색을 매 프레임 따라간다 (기존 코드의 색 바꾸기 유지) */
  R.flame = function (o) {
    o = o || {};
    var r = o.radius || 0.1, h = o.height || 0.5, grp = new THREE.Group(), seed = Math.random() * 10;
    function mat(col, core, alpha, add) {
      return new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uSeed: { value: seed }, uCol: { value: new THREE.Color(col) }, uCore: { value: new THREE.Color(core) }, uAlpha: { value: alpha } },
        vertexShader: flameVS, fragmentShader: flameFS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: add ? THREE.AdditiveBlending : THREE.NormalBlending
      });
    }
    var add = !!o.additive;
    var outer = new THREE.Mesh(flameGeom(r, h), mat(o.color != null ? o.color : 0xff9a2e, o.core != null ? o.core : 0x3a7bff, o.alpha != null ? o.alpha : 0.85, add));
    var inner = new THREE.Mesh(flameGeom(r * 0.5, h * 0.38), mat(o.inner != null ? o.inner : 0x4f86ff, 0x2a55ff, 0.7, add));
    inner.renderOrder = 2; outer.renderOrder = 3;
    grp.add(inner); grp.add(outer);
    var t0 = performance.now();
    outer.onBeforeRender = function () {
      var t = (performance.now() - t0) / 1000;
      outer.material.uniforms.uTime.value = t; inner.material.uniforms.uTime.value = t * 1.1;
      if (o.colorFrom) outer.material.uniforms.uCol.value.copy(o.colorFrom.color);
    };
    grp.outer = outer; grp.inner = inner;
    grp.setColor = function (hex, core) { outer.material.uniforms.uCol.value.set(hex); if (core != null) outer.material.uniforms.uCore.value.set(core); };
    grp.setPower = function (p) { grp.scale.set(0.6 + p * 0.4, Math.max(0.05, p), 0.6 + p * 0.4); grp.visible = p > 0.02; };
    return grp;
  };

  /* ---------- 전구 ---------- */
  /* 서양배 모양 전구 유리 (반지름 r, 바닥 y=0 에서 위로) */
  R.bulbGeometry = function (r) {
    var pts = [], N = 24;
    for (var i = 0; i <= N; i++) {
      var t = i / N, a = Math.PI * t;
      var y = r * 0.35 + r * (1 - Math.cos(a)) * 0.95, w = Math.sin(a) * r;
      if (t < 0.5) w = Math.max(r * 0.42, w * (0.55 + t));
      pts.push(new THREE.Vector2(Math.max(0.0001, w), y));
    }
    pts.unshift(new THREE.Vector2(r * 0.42, 0));
    return new THREE.LatheGeometry(pts, 32);
  };
  /* 텅스텐 필라멘트 코일 (가로로 감긴 나선) */
  R.filamentGeometry = function (len, rad, turns) {
    var pts = [];
    for (var i = 0; i <= turns * 16; i++) { var t = i / (turns * 16), a = t * turns * Math.PI * 2; pts.push(new THREE.Vector3((t - 0.5) * len, Math.sin(a) * rad, Math.cos(a) * rad)); }
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), turns * 16, rad * 0.22, 6, false);
  };

  /* ---------- 빛 번짐 (스프라이트) ---------- */
  var glowCache = {};
  R.glowTexture = function (inner, outer) {
    var key = inner + '|' + outer;
    if (glowCache[key]) return glowCache[key];
    var c = canvas(256, 256), g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, inner || 'rgba(255,255,240,1)'); gr.addColorStop(0.22, outer || 'rgba(255,210,120,0.55)');
    gr.addColorStop(0.55, (outer || 'rgba(255,190,90,0.18)').replace(/[\d.]+\)$/, '0.12)')); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    return (glowCache[key] = tex(c));
  };
  R.glow = function (size, inner, outer, additive) {
    var s = new THREE.Sprite(new THREE.SpriteMaterial({ map: R.glowTexture(inner, outer), transparent: true, depthWrite: false, blending: additive === false ? THREE.NormalBlending : THREE.AdditiveBlending }));
    s.scale.set(size, size, 1);
    return s;
  };

  /* ============================================================
     천체
     ============================================================ */
  /* 태양: 쌀알무늬가 끓어오르고 가장자리가 어두워지는(주연감광) 셰이더 */
  var sunVS = 'varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }';
  var sunFS = [
    'uniform float uTime; uniform float uScale; uniform vec3 uHot; uniform vec3 uMid; uniform vec3 uCool; uniform float uBright; varying vec3 vP; varying vec3 vN; varying vec3 vV;',
    'float h3(vec3 p){ p = fract(p*0.3183099+0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }',
    'float n3(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);',
    ' return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),',
    '            mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }',
    'void main(){ vec3 p = normalize(vP)*uScale; float t = uTime*0.12;',
    ' float g = n3(p*11.0 + vec3(t,t*0.7,-t))*0.5 + n3(p*23.0 - vec3(t*1.3))*0.3 + n3(p*4.0 + vec3(0.0,t*0.5,0.0))*0.2;',
    ' float spot = smoothstep(0.78, 0.86, n3(p*1.6 + vec3(3.1)));',
    ' float mu = clamp(dot(vN, vV), 0.0, 1.0); float limb = 0.6 + 0.4*pow(mu, 0.5);',
    ' vec3 c = mix(uMid, uHot, 0.15 + 0.6*smoothstep(0.3, 0.75, g)); c = mix(c, uCool, (1.0-limb)*1.2);',
    ' c *= (0.75 + 0.25*limb) * uBright; c *= 1.0 - spot*0.45;',
    ' gl_FragColor = vec4(c, 1.0); }'
  ].join('\n');
  /* o.hot / o.mid / o.cool 로 별의 색(온도)을 바꿀 수 있다 */
  R.sunMaterial = function (o) {
    o = o || {};
    var m = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uScale: { value: o.scale || 1.0 }, uBright: { value: o.bright || 1.08 },
        uHot: { value: new THREE.Color(o.hot != null ? o.hot : 0xfffbe6) }, uMid: { value: new THREE.Color(o.mid != null ? o.mid : 0xffc53d) }, uCool: { value: new THREE.Color(o.cool != null ? o.cool : 0xff7a1c) }
      },
      vertexShader: sunVS, fragmentShader: sunFS
    });
    var t0 = performance.now();
    m.onBeforeCompile = function () { };
    m.userData.tick = function () { m.uniforms.uTime.value = (performance.now() - t0) / 1000; };
    return m;
  };
  /* 셰이더 대신 일반 재질에 쓰는 태양 표면 그림 (투명도 변화가 필요한 곳) */
  R.sunTexture = function (W) {
    W = W || 512; var H = W / 2, n = noise(W, H, [[48, 0.5], [120, 0.3], [10, 0.2]], 151);
    return tex(paint(W, H, function (x, y) {
      var v = n[y * W + x], k = 0.25 + 0.6 * Math.max(0, Math.min(1, (v - 0.3) / 0.45));
      return [255, 197 + 55 * k, 61 + 170 * k * k];
    }));
  };
  /* 태양 메시에 붙여 매 프레임 시간이 흐르도록 */
  R.animateSun = function (mesh) {
    var m = mesh.material; if (!m || !m.userData || !m.userData.tick) return mesh;
    var prev = mesh.onBeforeRender;
    mesh.onBeforeRender = function (a, b, c, d, e, f) { if (prev) prev.call(this, a, b, c, d, e, f); m.userData.tick(); };
    return mesh;
  };
  /* 태양 한 벌: 표면 + 코로나 빛 번짐. radius 기준 */
  R.makeSun = function (radius, o) {
    o = o || {};
    var grp = new THREE.Group();
    var surf = new THREE.Mesh(new THREE.SphereGeometry(radius, 64, 48), R.sunMaterial(o));
    R.animateSun(surf);
    grp.add(surf);
    if (o.glow !== false) {
      var gl1 = R.glow(radius * (o.glowSize || 4.2), 'rgba(255,250,225,0.9)', 'rgba(255,200,110,0.45)', o.additive);
      var gl2 = R.glow(radius * (o.glowSize || 4.2) * 2.1, 'rgba(255,230,170,0.35)', 'rgba(255,170,80,0.12)', o.additive);
      gl1.renderOrder = -1; gl2.renderOrder = -2;
      grp.add(gl2); grp.add(gl1);
      grp.glows = [gl1, gl2];
    }
    grp.surface = surf;
    return grp;
  };

  /* 지구: 실제 대륙 윤곽(경도·위도) → 숲 · 사막 · 툰드라 · 얼음 · 얕은/깊은 바다 */
  var LANDS = [
    // 북아메리카
    [[-168, 66], [-162, 70], [-140, 70], [-120, 72], [-95, 72], [-80, 73], [-68, 66], [-62, 58], [-56, 52], [-66, 45], [-70, 42], [-76, 35], [-81, 31], [-80, 26], [-82, 28], [-85, 30], [-90, 29.5], [-97, 27], [-97, 22], [-92, 18.5], [-87, 21.5], [-88, 16], [-83, 10], [-79, 9], [-77.5, 8], [-80, 7.3], [-85, 11], [-92, 14.5], [-100, 17], [-106, 23], [-112, 31], [-114, 30], [-110, 23], [-109.5, 23], [-112, 27], [-117, 32.5], [-121, 35], [-124, 40], [-124, 46], [-125, 50], [-132, 55], [-140, 60], [-150, 61], [-158, 57], [-165, 60], [-168, 66]],
    [[-120, 74], [-80, 74], [-65, 82], [-95, 82], [-120, 77]],           // 캐나다 북극 제도
    [[-50, 60], [-43, 60], [-22, 70], [-20, 77], [-30, 83], [-60, 82], [-72, 78], [-55, 70]],   // 그린란드
    [[-85, 22], [-74, 20], [-77, 19.8], [-80, 23]],                       // 쿠바
    // 남아메리카
    [[-77.5, 8], [-72, 12], [-62, 11], [-52, 5], [-50, 0], [-35, -5], [-35, -10], [-39, -15], [-41, -22], [-48, -26], [-53, -34], [-58, -38], [-62, -41], [-65, -45], [-68, -50], [-70, -55], [-74, -52], [-74, -46], [-73, -37], [-71, -30], [-70, -18], [-76, -14], [-81, -6], [-80, 0], [-77, 4], [-79, 7.5]],
    // 유라시아 (아라비아 · 인도 · 인도차이나 · 한반도 포함)
    [[-10, 36], [-9, 43], [-2, 43.5], [-4.5, 48], [2, 51], [5, 53], [8, 57], [10.5, 57.5], [11, 59], [5, 59], [5, 62], [14, 67], [20, 70], [30, 70], [40, 67], [45, 68], [60, 70], [70, 73], [80, 73], [100, 77], [115, 74], [130, 72], [140, 72], [160, 70], [170, 70], [180, 66], [180, 65], [175, 62], [163, 60], [160, 54], [156, 51], [155, 57], [142, 59], [136, 54], [141, 52], [140, 48], [135, 43], [130.5, 42.5], [129.6, 40.5], [128.5, 38.3], [129.4, 35.5], [127.5, 34.6], [126.3, 34.5], [126.2, 37], [125.2, 37.8], [124.5, 39.8], [121.5, 40.5], [122, 37.5], [119, 37], [120, 35], [122, 31], [121, 28], [117, 23.5], [110, 21], [108, 21.5], [106, 19], [109, 12], [105, 8.6], [104, 10.5], [100, 13], [99, 8], [101, 3], [104, 1.5], [103, 5], [100, 6.5], [98, 9], [98, 16], [94, 18], [92, 22], [88, 22], [86, 20], [80, 15.5], [80, 10], [77, 8], [73, 16], [72.5, 21], [68, 23.5], [62, 25], [57, 26], [56.5, 24], [59.5, 22.5], [55, 17], [52, 16], [45, 13], [43, 12.7], [43, 16], [39, 21], [35, 28], [34.2, 31], [35.5, 36], [30, 36.5], [27, 37], [26.5, 40], [29, 41], [28, 43.5], [24, 40.5], [23.5, 38], [22, 37], [21, 39], [19.5, 41.5], [13.5, 45.5], [12.3, 44.5], [14, 42], [18.5, 40], [16, 38], [15.6, 38], [12, 41.8], [10, 44], [7, 43.7], [3, 43], [0.5, 40.5], [-0.5, 37.6], [-5, 36]],
    [[-5.5, 50], [1.5, 51], [0, 53], [-2, 56], [-3, 58.6], [-6, 58], [-5, 55], [-3, 54], [-4.5, 52]],   // 영국
    [[-10, 51.5], [-6, 52], [-6, 55], [-8, 55.2], [-10, 53.5]],          // 아일랜드
    [[-24, 64], [-14, 64.5], [-15, 66.5], [-22, 66.5]],                   // 아이슬란드
    // 아프리카
    [[-17, 21], [-16, 28], [-10, 30], [-6, 35.8], [0, 35.5], [10, 37], [11, 33], [20, 31], [25, 31.5], [32, 31], [34, 28], [37, 22], [39, 15.5], [43, 12], [51, 11.8], [48, 5], [40, -3], [39, -8], [40.5, -15], [35, -21], [33, -26], [30, -31], [25, -34], [18, -34.5], [16, -28], [12, -17], [13, -9], [9, -1], [9, 4], [4, 6], [-4, 5], [-8, 4.5], [-13, 8], [-17, 14]],
    [[44, -25], [47, -25], [50.5, -15], [49, -12], [44, -17]],            // 마다가스카르
    [[80, 6], [81.8, 7.5], [80, 9.8]],                                    // 스리랑카
    // 일본 · 대만 · 동남아 섬
    [[130, 31], [132, 34], [135, 33.7], [139, 35], [141, 38], [141.5, 41], [140, 40.5], [139.5, 37.5], [136, 36.8], [133, 35.5], [130, 33.6]],
    [[140, 42], [143.5, 42], [145.5, 43.5], [142, 45.5]],
    [[120.3, 22.2], [121.9, 25], [121, 25.2], [120, 23.5]],
    [[95, 5.6], [98, 4], [106, -5.8], [104, -5.8], [100, -1]],
    [[109, 1.5], [114, 4.3], [117, 7], [119, 5], [117.5, 1], [116, -4], [111, -3], [109, -1]],
    [[105, -6], [114.5, -7.8], [106, -7.5]],
    [[131, -1], [141, -2.5], [147, -6], [150, -10.5], [143, -9], [138, -8], [132, -4]],
    [[119.5, 18.5], [122.5, 18.5], [124, 13], [126, 7], [125.5, 6], [122, 7], [121, 13.5]],
    // 오세아니아
    [[114, -22], [122, -18], [130, -12], [137, -12], [136, -15], [141, -12.5], [143, -11], [146, -19], [153, -25], [153, -32], [150, -37], [146, -39], [141, -38], [138, -35], [135, -35], [131, -31.5], [124, -34], [115, -34], [115, -26]],
    [[145, -41], [148, -41], [147, -43.5]],
    [[172.5, -34.5], [178, -37.5], [177, -39], [174.5, -41.5], [172, -41], [166.5, -46], [169, -46.5], [174, -41.5]]
  ];
  R.earthCanvas = function (W, o) {
    o = o || {};
    W = W || 1024; var H = W / 2;
    var mask = canvas(W, H), mg = mask.getContext('2d');
    mg.fillStyle = '#000'; mg.fillRect(0, 0, W, H); mg.fillStyle = '#fff';
    function X(lon) { return (lon + 180) / 360 * W; } function Y(lat) { return (90 - lat) / 180 * H; }
    LANDS.forEach(function (poly) { mg.beginPath(); poly.forEach(function (p, i) { mg[i ? 'lineTo' : 'moveTo'](X(p[0]), Y(p[1])); }); mg.closePath(); mg.fill(); });
    mg.fillRect(0, Y(-70), W, H);                            // 남극 대륙
    var md = mg.getImageData(0, 0, W, H).data;
    var blur = canvas(W, H), bg = blur.getContext('2d'); bg.filter = 'blur(' + (W / 110) + 'px)'; bg.drawImage(mask, 0, 0);
    var bd = bg.getImageData(0, 0, W, H).data;
    var n = noise(W, H, [[16, 0.45], [48, 0.35], [160, 0.2]], 101), dx = noise(W, H, [[40, 0.6], [120, 0.4]], 102), dy = noise(W, H, [[40, 0.6], [120, 0.4]], 103);
    var j = W / 170;
    return paint(W, H, function (x, y) {
      var i = y * W + x, lat = 90 - y / H * 180, al = Math.abs(lat), nn = n[i];
      var sx = Math.min(W - 1, Math.max(0, Math.round(x + (dx[i] - 0.5) * j))), sy = Math.min(H - 1, Math.max(0, Math.round(y + (dy[i] - 0.5) * j)));
      var land = md[(sy * W + sx) * 4] > 128;
      var r, g, b;
      if (land) {
        var dry = Math.max(0, 1 - Math.abs(al - 24) / 11) * 0.95 + (nn - 0.5) * 0.7;
        var lon = x / W * 360 - 180;
        if (lon > -20 && lon < 60 && lat > 14 && lat < 35) dry += 0.5;         // 사하라 · 아라비아
        if (lon > 115 && lon < 145 && lat < -18 && lat > -32) dry += 0.45;     // 오스트레일리아 내륙
        if (lon > 75 && lon < 110 && lat > 36 && lat < 48) dry += 0.35;        // 고비 · 타림
        if (lon > -120 && lon < -104 && lat > 30 && lat < 42) dry += 0.3;      // 미국 남서부
        dry = Math.max(0, Math.min(1, dry));
        var trop = Math.max(0, 1 - al / 18), cold = Math.max(0, (al - 50) / 20);
        var mtn = Math.max(0, nn - 0.6) * 2.4;
        r = 58 - 18 * trop + 150 * dry + 60 * cold; g = 98 + 8 * trop + 82 * dry + 40 * cold; b = 48 - 6 * trop + 70 * dry + 40 * cold;
        r += 70 * mtn; g += 40 * mtn; b += 40 * mtn;
        var v = (nn - 0.5) * 34; r += v; g += v; b += v * 0.8;
        if (al > 66 + (nn - 0.5) * 8 || lat < -62) { r = 236; g = 240; b = 246; }
      } else {
        var coast = bd[i * 4] / 255;                                            // 해안 가까울수록 얕은 바다
        r = 10 + 30 * coast + 10 * nn; g = 40 + 70 * coast + 16 * nn; b = 92 + 58 * coast + 20 * nn;
        if (al > 72 + (nn - 0.5) * 10) { r = 225; g = 232; b = 242; }           // 해빙
      }
      return [r, g, b];
    });
  };
  R.earthTexture = function (W) { return tex(R.earthCanvas(W || 1024)); };
  R.cloudTexture = function (W, o) {
    o = o || {};
    W = W || 1024; var H = W / 2, n = noise(W, H, [[14, 0.35], [48, 0.35], [160, 0.3]], o.seed || 111);
    var c = paint(W, H, function (x, y) {
      var lat = Math.abs(90 - y / H * 180), band = 0.08 * Math.exp(-lat * lat / 60) + 0.07 * Math.exp(-Math.pow(lat - 55, 2) / 120) - 0.07 * Math.exp(-Math.pow(lat - 25, 2) / 90);
      var a = Math.max(0, n[y * W + x] + band - (o.cut || 0.55)) * 3.0;
      return [255, 255, 255, Math.min(235, a * 255)];
    });
    return tex(c);
  };
  /* 구름까지 붙인 지구 한 벌 (mesh.clouds 를 따로 돌릴 수 있음) */
  R.earthMaterial = function (o) {
    o = o || {};
    var t = R.earthTexture(o.size || 1024);
    var Ctor = o.lambert ? THREE.MeshLambertMaterial : THREE.MeshPhongMaterial;
    var p = { map: t };
    if (!o.lambert) { p.specular = 0x2a3a4a; p.shininess = 16; }
    return new Ctor(p);
  };
  R.cloudMaterial = function (o) {
    o = o || {};
    return new THREE.MeshLambertMaterial({ map: R.cloudTexture(o.size || 1024, o), transparent: true, opacity: o.opacity != null ? o.opacity : 0.85, depthWrite: false });
  };

  /* 달: 바다(어두운 현무암 지대) + 크레이터 + 광조 */
  R.moonCanvas = function (W, o) {
    o = o || {};
    W = W || 1024; var H = W / 2, n = noise(W, H, [[6, 0.5], [24, 0.3], [96, 0.2]], o.seed || 121), m = noise(W, H, [[5, 0.7], [14, 0.3]], (o.seed || 121) + 1);
    var base = o.base || [190, 188, 182];
    var c = paint(W, H, function (x, y) {
      var i = y * W + x, mare = Math.max(0, Math.min(1, (m[i] - (o.mareCut || 0.56)) * 7));
      if (o.noMaria) mare = 0;
      var v = (n[i] - 0.5) * 46, k = 1 - mare * 0.38;
      return [base[0] * k + v, base[1] * k + v, base[2] * k + v * 0.95];
    });
    var g = c.getContext('2d'), r = rng((o.seed || 121) + 5), cnt = o.craters || 380;
    for (var i = 0; i < cnt; i++) {
      var x = r() * W, y = H * 0.06 + r() * H * 0.88, rad = Math.pow(r(), 3) * W * 0.028 + 1.2;
      var sq = 1 / Math.max(0.25, Math.cos((y / H - 0.5) * Math.PI));        // 극 쪽은 가로로 늘어남
      g.save(); g.translate(x, y); g.scale(sq, 1);
      var gr = g.createRadialGradient(-rad * 0.25, -rad * 0.25, rad * 0.1, 0, 0, rad);
      gr.addColorStop(0, 'rgba(70,70,68,0.35)'); gr.addColorStop(0.75, 'rgba(110,110,105,0.25)'); gr.addColorStop(0.9, 'rgba(245,245,238,0.45)'); gr.addColorStop(1, 'rgba(245,245,238,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, rad, 0, 6.29); g.fill();
      if (rad > W * 0.018 && o.rays !== false) {                              // 젊은 크레이터의 광조
        g.strokeStyle = 'rgba(250,250,245,0.10)'; g.lineWidth = 1.5;
        for (var k = 0; k < 14; k++) { var a = r() * 6.28, l = rad * (2 + r() * 4); g.beginPath(); g.moveTo(Math.cos(a) * rad, Math.sin(a) * rad); g.lineTo(Math.cos(a) * l, Math.sin(a) * l); g.stroke(); }
      }
      g.restore();
    }
    return c;
  };
  R.moonTexture = function (W, o) { return tex(R.moonCanvas(W, o)); };
  R.moonMaterial = function (o) {
    o = o || {};
    var t = R.moonTexture(o.size || 1024, o);
    return new THREE.MeshStandardMaterial({ map: t, bumpMap: t, bumpScale: o.bump != null ? o.bump : 0.025, roughness: 0.96, metalness: 0 });
  };

  /* 행성 표면: mercury · venus · mars · jupiter · saturn · uranus · neptune · pluto */
  R.planetCanvas = function (name, W) {
    W = W || 512; var H = W / 2, seed = name.length * 31 + name.charCodeAt(0);
    if (name === 'earth') return R.earthCanvas(W);
    if (name === 'moon') return R.moonCanvas(W);
    if (name === 'mercury') return R.moonCanvas(W, { base: [168, 158, 148], noMaria: false, mareCut: 0.66, craters: 520, seed: seed });
    if (name === 'pluto') return R.moonCanvas(W, { base: [214, 190, 160], mareCut: 0.6, craters: 120, rays: false, seed: seed });
    var n = noise(W, H, [[8, 0.45], [32, 0.35], [128, 0.2]], seed), t = noise(W, H, [[6, 0.6], [24, 0.4]], seed + 1);
    var gas = { jupiter: 1, saturn: 1, uranus: 1, neptune: 1 }[name];
    if (gas) {
      var pal = {
        jupiter: [[235, 222, 200], [196, 150, 108], [228, 210, 180], [170, 110, 80], [240, 230, 214], [150, 120, 100]],
        saturn: [[238, 222, 180], [214, 190, 140], [230, 210, 165], [196, 168, 120], [242, 228, 190]],
        uranus: [[176, 226, 232], [160, 214, 224], [184, 232, 236]],
        neptune: [[70, 110, 220], [54, 90, 200], [90, 130, 230], [60, 96, 206]]
      }[name];
      var bands = name === 'jupiter' ? 15 : name === 'saturn' ? 18 : 8, turb = name === 'jupiter' ? 0.07 : name === 'saturn' ? 0.03 : 0.015;
      var c = paint(W, H, function (x, y) {
        var i = y * W + x, v = y / H + (t[i] - 0.5) * turb * 2 + Math.sin(x / W * 6.283 * 3 + y * 0.05) * turb * 0.3;
        var f = v * bands, k = Math.floor(f), fr = f - k, a = pal[((k % pal.length) + pal.length) % pal.length], b = pal[(((k + 1) % pal.length) + pal.length) % pal.length];
        fr = fr * fr * (3 - 2 * fr);
        var s = (n[i] - 0.5) * (name === 'jupiter' ? 26 : 10);
        return [a[0] + (b[0] - a[0]) * fr + s, a[1] + (b[1] - a[1]) * fr + s, a[2] + (b[2] - a[2]) * fr + s];
      });
      var g = c.getContext('2d');
      if (name === 'jupiter') {                                               // 대적점
        var gx = W * 0.62, gy = H * 0.64, gr = g.createRadialGradient(gx, gy, 2, gx, gy, W * 0.045);
        gr.addColorStop(0, 'rgba(190,90,60,0.95)'); gr.addColorStop(0.7, 'rgba(200,110,75,0.7)'); gr.addColorStop(1, 'rgba(230,200,170,0)');
        g.save(); g.translate(gx, gy); g.scale(1.6, 1); g.translate(-gx, -gy); g.fillStyle = gr; g.beginPath(); g.arc(gx, gy, W * 0.045, 0, 6.29); g.fill(); g.restore();
      }
      if (name === 'neptune') { g.fillStyle = 'rgba(20,40,110,0.55)'; g.beginPath(); g.ellipse(W * 0.4, H * 0.62, W * 0.03, H * 0.035, 0, 0, 6.29); g.fill(); }
      return c;
    }
    if (name === 'venus') {
      return paint(W, H, function (x, y) {
        var i = y * W + x, v = Math.sin((y / H * 10 + t[i] * 3 + x / W * 2) * 3.14) * 0.5 + 0.5;
        var k = 0.82 + v * 0.12 + (n[i] - 0.5) * 0.18; return [236 * k, 206 * k, 150 * k];
      });
    }
    if (name === 'mars') {
      var cm = paint(W, H, function (x, y) {
        var i = y * W + x, lat = Math.abs(90 - y / H * 180), dark = Math.max(0, (t[i] - 0.52) * 3.2);
        var r = 190 - 70 * dark + (n[i] - 0.5) * 40, g = 96 - 34 * dark + (n[i] - 0.5) * 26, b = 58 - 18 * dark + (n[i] - 0.5) * 16;
        if (lat > 78 + (n[i] - 0.5) * 8) { r = 238; g = 232; b = 226; }
        return [r, g, b];
      });
      return cm;
    }
    return R.moonCanvas(W, { seed: seed });
  };
  R.planetTexture = function (name, W) { return tex(R.planetCanvas(name, W)); };
  R.planetMaterial = function (name, o) {
    o = o || {};
    var t = R.planetTexture(name, o.size || 512);
    var rocky = { mercury: 1, mars: 1, moon: 1, pluto: 1 }[name];
    var m = new THREE.MeshStandardMaterial({ map: t, roughness: rocky ? 0.95 : 0.8, metalness: 0 });
    if (rocky) { m.bumpMap = t; m.bumpScale = o.bump != null ? o.bump : 0.02; }
    if (o.emissive) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = t; m.emissiveIntensity = o.emissive; }
    return m;
  };
  /* 토성 고리: RingGeometry 에 바로 쓰는 반지름 방향 띠 텍스처 (카시니 간극 포함) */
  R.ringTexture = function () {
    var W = 512, H = 16, n = noise(W, H, [[64, 0.5], [256, 0.5]], 141);
    var c = paint(W, H, function (x) {
      var u = x / W, a = 0.25 + n[x] * 0.6;
      if (u > 0.58 && u < 0.64) a *= 0.08;                                  // 카시니 간극
      if (u < 0.12) a *= u / 0.12 * 0.5;
      if (u > 0.9) a *= (1 - u) / 0.1;
      var k = 0.8 + n[x] * 0.25;
      return [228 * k, 210 * k, 170 * k, a * 255];
    });
    return tex(c);
  };
  /* RingGeometry 의 UV 를 반지름 방향(u)으로 바꿔 띠 텍스처가 동심원이 되게 */
  R.ringGeometry = function (inner, outer, seg) {
    var geo = new THREE.RingGeometry(inner, outer, seg || 128, 1), pos = geo.attributes.position, uv = geo.attributes.uv, v = new THREE.Vector3();
    for (var i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5); }
    return geo;
  };
  R.ringMaterial = function () {
    return new THREE.MeshLambertMaterial({ map: R.ringTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false });
  };

  /* ============================================================
     부드러운 살결 모형 (SDF → 표면) — 손 같은 유기적인 형태
     (외르스테드 실험의 오른손과 같은 방식)
     ============================================================ */
    const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
  function sdEll(px, py, pz, cx, cy, cz, ax, ay, az, rz) {
      let x = px - cx, y = py - cy; const z = pz - cz;
      if (rz) { const c = Math.cos(rz), s = Math.sin(rz); const xx = c * x + s * y; y = -s * x + c * y; x = xx; }
      const k0 = Math.sqrt((x / ax) ** 2 + (y / ay) ** 2 + (z / az) ** 2);
      const k1 = Math.sqrt((x / (ax * ax)) ** 2 + (y / (ay * ay)) ** 2 + (z / (az * az)) ** 2);
      return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(ax, ay, az);
  }
  function sdRC(px, py, pz, a, b, r1, r2) {
      const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
      const l2 = bax * bax + bay * bay + baz * baz, rrd = r1 - r2, a2 = l2 - rrd * rrd, il2 = 1 / l2;
      const pax = px - a[0], pay = py - a[1], paz = pz - a[2];
      const y = pax * bax + pay * bay + paz * baz, z = y - l2;
      const xx = pax * l2 - bax * y, xy = pay * l2 - bay * y, xz = paz * l2 - baz * y;
      const x2 = xx * xx + xy * xy + xz * xz, y2 = y * y * l2, z2 = z * z * l2;
      const k = Math.sign(rrd) * rrd * rrd * x2;
      if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
      if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
      return (Math.sqrt(x2 * a2 * il2) + y * rrd) * il2 - r1;
  }
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
  const smax = (a, b, k) => -smin(-a, -b, k);
  const E = (c, r, rz) => ({ t: 'e', c, r, rz: rz || 0 });
  const RCn = (a, b, r1, r2) => ({ t: 'c', a, b, r1, r2 });
  const prim = (P, x, y, z) => P.t === 'e' ? sdEll(x, y, z, P.c[0], P.c[1], P.c[2], P.r[0], P.r[1], P.r[2], P.rz) : sdRC(x, y, z, P.a, P.b, P.r1, P.r2);
  function unionSDF(list, mirror) {
      return (x, y, z) => {
          let d = 1e9;
          for (const [P, k] of list) { const v = prim(P, x, y, z); d = k ? smin(d, v, k) : Math.min(d, v); }
          if (mirror) { const ax = Math.abs(x); for (const [P, k] of mirror) d = smin(d, prim(P, ax, y, z), k); }
          return d;
      };
  }
  function surfaceNets(sdf, bmin, bmax, step) {
      const nx = Math.ceil((bmax[0] - bmin[0]) / step) + 1, ny = Math.ceil((bmax[1] - bmin[1]) / step) + 1, nz = Math.ceil((bmax[2] - bmin[2]) / step) + 1;
      const F = new Float32Array(nx * ny * nz);
      const BK = 4, bs = step * BK, gx = Math.ceil((nx - 1) / BK) + 1, gy = Math.ceil((ny - 1) / BK) + 1, gz = Math.ceil((nz - 1) / BK) + 1;
      const G = new Float32Array(gx * gy * gz);
      let q = 0;
      for (let k = 0; k < gz; k++) for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) G[q++] = sdf(bmin[0] + i * bs, bmin[1] + j * bs, bmin[2] + k * bs);
      const thr = bs * 2.2;
      q = 0;
      for (let k = 0; k < nz; k++) {
          const z = bmin[2] + k * step, ck = Math.min(gz - 1, Math.round(k / BK));
          for (let j = 0; j < ny; j++) {
              const y = bmin[1] + j * step, cj = Math.min(gy - 1, Math.round(j / BK));
              for (let i = 0; i < nx; i++) {
                  const g = G[Math.min(gx - 1, Math.round(i / BK)) + gx * (cj + gy * ck)];
                  F[q++] = (g > thr || g < -thr) ? g : sdf(bmin[0] + i * step, y, z);
              }
          }
      }
      const I = (i, j, k) => i + nx * (j + ny * k);
      const cx = nx - 1, cy = ny - 1, cz = nz - 1;
      const cellV = new Int32Array(cx * cy * cz).fill(-1);
      const C = (i, j, k) => i + cx * (j + cy * k);
      const pos = [], v = new Float32Array(8);
      const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
      let nv = 0;
      for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
          let mask = 0;
          for (let c = 0; c < 8; c++) { v[c] = F[I(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]; if (v[c] < 0) mask |= 1 << c; }
          if (mask === 0 || mask === 255) continue;
          let sx = 0, sy = 0, sz = 0, n = 0;
          for (let e = 0; e < 12; e++) {
              const a = EDGES[e][0], b = EDGES[e][1];
              if ((v[a] < 0) === (v[b] < 0)) continue;
              const t = v[a] / (v[a] - v[b]);
              const ax = a & 1, ay = (a >> 1) & 1, az = (a >> 2) & 1, bx = b & 1, by = (b >> 1) & 1, bz = (b >> 2) & 1;
              sx += ax + (bx - ax) * t; sy += ay + (by - ay) * t; sz += az + (bz - az) * t; n++;
          }
          pos.push(bmin[0] + (i + sx / n) * step, bmin[1] + (j + sy / n) * step, bmin[2] + (k + sz / n) * step);
          cellV[C(i, j, k)] = nv++;
      }
      const idx = [];
      const quad = (a, b, c, d) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; idx.push(a, b, c, a, c, d); };
      for (let k = 1; k < cz; k++) for (let j = 1; j < cy; j++) for (let i = 0; i < cx; i++) {
          const v0 = F[I(i, j, k)], v1 = F[I(i + 1, j, k)]; if ((v0 < 0) === (v1 < 0)) continue;
          const a = cellV[C(i, j - 1, k - 1)], b = cellV[C(i, j, k - 1)], c = cellV[C(i, j, k)], d = cellV[C(i, j - 1, k)];
          if (v0 < 0) quad(a, b, c, d); else quad(a, d, c, b);
      }
      for (let k = 1; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 1; i < cx; i++) {
          const v0 = F[I(i, j, k)], v1 = F[I(i, j + 1, k)]; if ((v0 < 0) === (v1 < 0)) continue;
          const a = cellV[C(i - 1, j, k - 1)], b = cellV[C(i - 1, j, k)], c = cellV[C(i, j, k)], d = cellV[C(i, j, k - 1)];
          if (v0 < 0) quad(a, b, c, d); else quad(a, d, c, b);
      }
      for (let k = 0; k < cz; k++) for (let j = 1; j < cy; j++) for (let i = 1; i < cx; i++) {
          const v0 = F[I(i, j, k)], v1 = F[I(i, j, k + 1)]; if ((v0 < 0) === (v1 < 0)) continue;
          const a = cellV[C(i - 1, j - 1, k)], b = cellV[C(i, j - 1, k)], c = cellV[C(i, j, k)], d = cellV[C(i - 1, j, k)];
          if (v0 < 0) quad(a, b, c, d); else quad(a, d, c, b);
      }
      const P = new Float32Array(pos), h = step * 0.25;
      for (let it = 0; it < 2; it++) for (let s = 0; s < P.length; s += 3) {
          const x = P[s], y = P[s + 1], z = P[s + 2], d = sdf(x, y, z);
          const gxx = (sdf(x + h, y, z) - sdf(x - h, y, z)) / (2 * h), gyy = (sdf(x, y + h, z) - sdf(x, y - h, z)) / (2 * h), gzz = (sdf(x, y, z + h) - sdf(x, y, z - h)) / (2 * h);
          const g2 = gxx * gxx + gyy * gyy + gzz * gzz; if (g2 < 1e-8) continue;
          const m = clampN(d / g2, -step, step);
          P[s] -= gxx * m; P[s + 1] -= gyy * m; P[s + 2] -= gzz * m;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
  }
  R.sdf = { ell: E, cone: RCn, union: unionSDF, smin: smin, mesh: surfaceNets };

  /* 사람 대뇌: 좌·우 반구 + 주름(회) + 뇌줄기 + 소뇌(가로 주름). 중심 0, 높이 약 1 단위 */
  R.brainGeometry = function (o) {
    o = o || {};
    var fold = o.fold != null ? o.fold : 0.035;
    var hemi = function (x, y, z) { return E([x, y, z], [0.36, 0.3, 0.3]); };
    var prims = [
      [hemi(-0.17, 0.02, 0), 0.12], [hemi(0.17, 0.02, 0), 0.12],
      [RCn([0, -0.2, 0], [-0.04, -0.52, 0], 0.13, 0.1), 0.1],
      [E([-0.3, -0.27, -0.1], [0.2, 0.12, 0.15]), 0.08]
    ];
    var base = unionSDF(prims);
    var sdf = function (x, y, z) {
      var d = base(x, y, z);
      /* 주름: 대뇌(위쪽)와 소뇌(가로 줄무늬)에 서로 다른 결 */
      var gy = y > -0.18 ? Math.sin(x * 15 + Math.sin(z * 9)) * Math.sin(y * 18) * Math.sin(z * 14) : Math.sin(y * 42) * 0.6;
      return d - fold * gy * (y > -0.3 ? 1 : 0.5);
    };
    return surfaceNets(sdf, [-0.7, -0.66, -0.48], [0.7, 0.42, 0.48], o.step || 0.022);
  };

  /* 살짝 구부린 오른손 (손가락이 -x, 손바닥이 아래 -y, 아래팔이 +x). 반환: Group (손 길이 ≈ 2.9 단위)
     o.skin: 피부색, o.sleeve: 소매색(null 이면 소매 없음), o.curl: 0~1 손가락 굽힘, o.step: 격자 간격 */
  R.makeHand = function (o) {
    o = o || {};
    var curl = o.curl != null ? o.curl : 0.35, prims = [];
    prims.push([E([0, 0, 0.04], [0.5, 0.15, 0.46]), 0]);                 // 손바닥
    prims.push([E([0.1, -0.06, 0.32], [0.3, 0.13, 0.2]), 0.12]);          // 엄지두덩
    prims.push([RCn([0.35, 0, 0], [1.6, 0.06, 0], 0.27, 0.32), 0.18]);   // 손목 → 아래팔
    var zs = [0.33, 0.11, -0.11, -0.31], lens = [0.78, 0.86, 0.8, 0.62], rads = [0.105, 0.11, 0.104, 0.09], tips = [];
    zs.forEach(function (z, i) {
      var L = lens[i], k0 = [-0.42, 0.02, z * 0.95], a1 = 0.25 + curl * 0.35, a2 = a1 + 0.3 + curl * 0.5, a3 = a2 + 0.25 + curl * 0.45;
      var l1 = L * 0.45, l2 = L * 0.32, l3 = L * 0.23;
      var j1 = [k0[0] - l1 * Math.cos(a1 * 0.4), k0[1] - l1 * Math.sin(a1 * 0.4), z];
      var j2 = [j1[0] - l2 * Math.cos(a2 * 0.5), j1[1] - l2 * Math.sin(a2 * 0.5), z];
      var j3 = [j2[0] - l3 * Math.cos(a3 * 0.55), j2[1] - l3 * Math.sin(a3 * 0.55), z];
      prims.push([E(k0, [0.13, 0.12, rads[i] * 1.15]), 0.06]);
      prims.push([RCn(k0, j1, rads[i], rads[i] * 0.95), 0.05]);
      prims.push([RCn(j1, j2, rads[i] * 0.95, rads[i] * 0.88), 0.025]);
      prims.push([RCn(j2, j3, rads[i] * 0.88, rads[i] * 0.78), 0.02]);
      tips.push({ p: j3, d: [j3[0] - j2[0], j3[1] - j2[1], 0], r: rads[i] * 0.78 });
    });
    var t0 = [-0.05, -0.05, 0.42], t1 = [-0.38, -0.12, 0.6], t2 = [-0.62, -0.17, 0.66];   // 엄지
    prims.push([RCn(t0, t1, 0.15, 0.12), 0.08]);
    prims.push([RCn(t1, t2, 0.12, 0.1), 0.03]);
    tips.push({ p: t2, d: [t2[0] - t1[0], t2[1] - t1[1], t2[2] - t1[2]], r: 0.1 });
    var geo = surfaceNets(unionSDF(prims), [-1.55, -0.62, -0.62], [1.75, 0.5, 0.92], o.step || 0.034);
    var skin = o.skinMat || new THREE.MeshPhysicalMaterial({ color: o.skin != null ? o.skin : 0xe2ad88, roughness: 0.55, clearcoat: 0.18, clearcoatRoughness: 0.6, sheen: new THREE.Color(0xffd6c0) });
    var grp = new THREE.Group(), hand = new THREE.Mesh(geo, skin);
    hand.castShadow = true; grp.add(hand);
    var nailMat = new THREE.MeshPhysicalMaterial({ color: 0xf2cbbb, roughness: 0.25, clearcoat: 1 }), nailGeo = new THREE.SphereGeometry(1, 14, 10);
    tips.forEach(function (t) {                                            // 손톱 (손등 쪽)
      var d = new THREE.Vector3(t.d[0], t.d[1], t.d[2]).normalize(), up = new THREE.Vector3(0, 1, 0);
      var n = new THREE.Mesh(nailGeo, nailMat);
      n.position.set(t.p[0], t.p[1], t.p[2]).addScaledVector(d, -t.r * 0.35).addScaledVector(up, t.r * 0.72);
      n.lookAt(n.position.clone().add(up));
      n.scale.set(t.r * 0.8, t.r * 1.0, t.r * 0.22);
      grp.add(n);
    });
    if (o.sleeve !== null) {
      var sl = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.43, 0.9, 28), new THREE.MeshPhysicalMaterial({ color: o.sleeve || 0x5b7fae, roughness: 0.8, sheen: new THREE.Color(0x9fb9dd) }));
      sl.rotation.z = Math.PI / 2; sl.position.set(1.75, 0.06, 0);
      grp.add(sl);
    }
    grp.handMesh = hand;
    return grp;
  };

  window.SVLReal = R;
})();
