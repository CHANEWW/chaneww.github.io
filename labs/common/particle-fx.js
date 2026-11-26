/* ============================================================
   Science Virtual LAB — 입자 표현 공통 모듈 (particle-fx.js)
   ------------------------------------------------------------
   3D 실험의 입자(원자·분자·이온)를 한 가지 규격으로 그린다.
   · 광택/글로우 재질: 단색 공 대신 하이라이트·테두리 빛이 있는 입체 구
   · 전하 오라/링: 양이온은 따뜻한(붉은·주황) 톤, 음이온은 차가운(파란·청록) 톤
   · 전하 배지: +, −, 2+, 2− 를 또렷한 원형 배지로 붙인다
   · 충돌 스파크·잔상: 기체 운동의 생동감을 위한 짧은 반짝임과 궤적
   기체·상태 변화처럼 이온이 관여하지 않는 곳에는 전하 표시를 쓰지 않는다.
   ============================================================ */
(function () {
  if (window.PFX) return;

  var FONT = "'SeoulNamsan','Apple SD Gothic Neo','Noto Sans KR',sans-serif";
  var PFX = {};
  window.PFX = PFX;

  /* ---------- 색 규격 ---------- */
  var TONES = {
    cation: { ring: '255,110,30', badge: '#ea580c', edge: '#fff1e0', core: '#fb923c', spark: 0xffb066 },
    anion: { ring: '30,170,255', badge: '#0369a1', edge: '#e0f4ff', core: '#38bdf8', spark: 0x8bd8ff },
    neutral: { ring: '190,215,240', badge: '#64748b', edge: '#ffffff', core: '#e2e8f0', spark: 0xdbeafe }
  };
  PFX.tone = function (kind) { return TONES[kind] || TONES.neutral; };

  function css(hex) {
    if (typeof hex === 'string') return hex;
    return '#' + ('000000' + (hex >>> 0).toString(16)).slice(-6);
  }
  PFX.css = css;

  /* ---------- 캔버스 텍스처 ---------- */
  function texFromCanvas(cv) {
    var t = new THREE.CanvasTexture(cv);
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    return t;
  }
  PFX.texFromCanvas = texFromCanvas;

  /* 전하 오라: 가운데가 비어 있는 부드러운 고리 + 바깥 번짐 */
  var auraCache = {};
  PFX.auraTexture = function (kind) {
    if (auraCache[kind]) return auraCache[kind];
    var tn = PFX.tone(kind);
    var S = 128, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    var c = cv.getContext('2d');
    var g = c.createRadialGradient(S / 2, S / 2, S * 0.18, S / 2, S / 2, S * 0.5);
    g.addColorStop(0, 'rgba(' + tn.ring + ',0)');
    g.addColorStop(0.46, 'rgba(' + tn.ring + ',0.02)');
    g.addColorStop(0.60, 'rgba(' + tn.ring + ',0.20)');
    g.addColorStop(0.70, 'rgba(' + tn.ring + ',0.72)');
    g.addColorStop(0.76, 'rgba(' + tn.ring + ',0.92)');
    g.addColorStop(0.83, 'rgba(' + tn.ring + ',0.34)');
    g.addColorStop(1, 'rgba(' + tn.ring + ',0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
    c.fill();
    var t = texFromCanvas(cv);
    auraCache[kind] = t;
    return t;
  };

  /* 전하 배지: 또렷한 원 + 흰 글자(+, −, 2+, 2−) */
  var badgeCache = {};
  PFX.badgeTexture = function (sign, kind) {
    var key = (sign || '+') + '|' + (kind || 'cation');
    if (badgeCache[key]) return badgeCache[key];
    var tn = PFX.tone(kind);
    var S = 128, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    var c = cv.getContext('2d');
    c.beginPath(); c.arc(S / 2, S / 2, S * 0.46, 0, Math.PI * 2);
    c.fillStyle = tn.badge;
    c.fill();
    var gl = c.createLinearGradient(0, S * 0.08, 0, S * 0.92);
    gl.addColorStop(0, 'rgba(255,255,255,0.55)');
    gl.addColorStop(0.55, 'rgba(255,255,255,0.05)');
    gl.addColorStop(1, 'rgba(0,0,0,0.18)');
    c.fillStyle = gl;
    c.beginPath(); c.arc(S / 2, S / 2, S * 0.46, 0, Math.PI * 2); c.fill();
    c.lineWidth = S * 0.055;
    c.strokeStyle = 'rgba(255,255,255,0.95)';
    c.beginPath(); c.arc(S / 2, S / 2, S * 0.46, 0, Math.PI * 2); c.stroke();
    c.font = '900 ' + (String(sign).length > 1 ? S * 0.42 : S * 0.52) + 'px ' + FONT;
    c.fillStyle = '#ffffff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.shadowColor = 'rgba(0,0,0,0.35)';
    c.shadowBlur = S * 0.06;
    c.fillText(String(sign), S / 2, S / 2 + S * 0.02);
    var t = texFromCanvas(cv);
    badgeCache[key] = t;
    return t;
  };

  /* 광택 구(입자) 텍스처: 하이라이트 + 테두리 빛 + 이온식 */
  PFX.ionTexture = function (symbol, kind, colorHex) {
    var tn = PFX.tone(kind);
    var base = colorHex ? new THREE.Color(colorHex) : new THREE.Color(tn.core);
    var S = 256, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    var c = cv.getContext('2d');
    var R = S * 0.40, cx = S / 2, cy = S / 2;

    /* 바깥 번짐 */
    var halo = c.createRadialGradient(cx, cy, R * 0.9, cx, cy, S * 0.5);
    halo.addColorStop(0, 'rgba(' + tn.ring + ',0.55)');
    halo.addColorStop(1, 'rgba(' + tn.ring + ',0)');
    c.fillStyle = halo;
    c.fillRect(0, 0, S, S);

    /* 구 본체 */
    var body = c.createRadialGradient(cx - R * 0.34, cy - R * 0.38, R * 0.12, cx, cy, R);
    body.addColorStop(0, 'rgba(255,255,255,0.95)');
    body.addColorStop(0.22, css(base.clone().lerp(new THREE.Color(0xffffff), 0.55)));
    body.addColorStop(0.62, css(base));
    body.addColorStop(1, css(base.clone().multiplyScalar(0.55)));
    c.fillStyle = body;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();

    /* 아래쪽 반사광 */
    var rim = c.createRadialGradient(cx, cy + R * 0.55, R * 0.1, cx, cy + R * 0.5, R * 0.95);
    rim.addColorStop(0, 'rgba(255,255,255,0.38)');
    rim.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = rim;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();

    /* 테두리 */
    c.lineWidth = S * 0.022;
    c.strokeStyle = kind === 'neutral' ? 'rgba(255,255,255,0.75)' : 'rgba(' + tn.ring + ',0.95)';
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();

    /* 이온식 */
    if (symbol) {
      c.font = '900 ' + (String(symbol).length > 3 ? S * 0.20 : S * 0.235) + 'px ' + FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor = 'rgba(10,20,35,0.55)';
      c.shadowBlur = S * 0.05;
      c.fillStyle = '#ffffff';
      c.fillText(symbol, cx, cy + S * 0.012);
    }
    return texFromCanvas(cv);
  };

  /* 글자 알약(흰 바탕 + 색 테두리 + 색 글자): 화면에서 읽히는 이온·분자 이름표 */
  PFX.chipTexture = function (text, colorHex, opts) {
    var o = opts || {};
    var fs = 96, pad = 34, cv = document.createElement('canvas');
    var c0 = cv.getContext('2d');
    var font = '900 ' + fs + 'px ' + FONT;
    c0.font = font;
    var tw = Math.ceil(c0.measureText(text).width);
    var w = Math.max(fs, tw + pad * 2), h = fs + 56;
    cv.width = w; cv.height = h;
    var c = cv.getContext('2d');
    var bx = 6, by = 6, bw = w - 12, bh = h - 20, br = bh / 2;
    function pill(x, y, ww, hh, r) {
      c.beginPath();
      c.moveTo(x + r, y);
      c.lineTo(x + ww - r, y);
      c.quadraticCurveTo(x + ww, y, x + ww, y + r);
      c.lineTo(x + ww, y + hh - r);
      c.quadraticCurveTo(x + ww, y + hh, x + ww - r, y + hh);
      c.lineTo(x + r, y + hh);
      c.quadraticCurveTo(x, y + hh, x, y + hh - r);
      c.lineTo(x, y + r);
      c.quadraticCurveTo(x, y, x + r, y);
      c.closePath();
    }
    c.save();
    c.shadowColor = 'rgba(16,32,64,0.28)';
    c.shadowBlur = 14; c.shadowOffsetY = 5;
    c.fillStyle = 'rgba(255,255,255,0.98)';
    pill(bx, by, bw, bh, br); c.fill();
    c.restore();
    c.fillStyle = 'rgba(255,255,255,0.98)';
    pill(bx, by, bw, bh, br); c.fill();
    c.lineWidth = 6;
    c.strokeStyle = colorHex ? css(colorHex) : '#94a3b8';
    pill(bx + 3, by + 3, bw - 6, bh - 6, br - 2); c.stroke();
    c.font = font;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = colorHex ? css(colorHex) : '#334155';
    c.fillText(text, w / 2, h / 2 - 5);
    return { tex: texFromCanvas(cv), aspect: w / h };
  };

  /* 부드러운 빛망울(충돌 스파크·발광용) */
  var sparkCache = {};
  PFX.sparkTexture = function (rgb) {
    var key = rgb || '255,255,255';
    if (sparkCache[key]) return sparkCache[key];
    var S = 64, cv = document.createElement('canvas');
    cv.width = cv.height = S;
    var c = cv.getContext('2d');
    var g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(' + key + ',1)');
    g.addColorStop(0.35, 'rgba(' + key + ',0.55)');
    g.addColorStop(1, 'rgba(' + key + ',0)');
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
    var t = texFromCanvas(cv);
    sparkCache[key] = t;
    return t;
  };

  /* ---------- 재질 ---------- */
  /* 광택 있는 입자 재질 (MeshPhysicalMaterial 없으면 Standard로 폴백) */
  PFX.glossyMaterial = function (colorHex, opts) {
    var o = opts || {};
    var col = new THREE.Color(colorHex);
    var params = {
      color: col,
      roughness: o.roughness !== undefined ? o.roughness : 0.18,
      metalness: o.metalness !== undefined ? o.metalness : 0.08,
      emissive: col.clone().multiplyScalar(o.emissive !== undefined ? o.emissive : 0.30),
      emissiveIntensity: o.emissiveIntensity !== undefined ? o.emissiveIntensity : 1
    };
    if (o.transparent) { params.transparent = true; params.opacity = o.opacity !== undefined ? o.opacity : 0.9; }
    if (THREE.MeshPhysicalMaterial) {
      params.clearcoat = o.clearcoat !== undefined ? o.clearcoat : 1;
      params.clearcoatRoughness = o.clearcoatRoughness !== undefined ? o.clearcoatRoughness : 0.14;
      if (o.sheen) params.sheen = o.sheen;
      return new THREE.MeshPhysicalMaterial(params);
    }
    return new THREE.MeshStandardMaterial(params);
  };

  /* ---------- 스프라이트 부품 ---------- */
  PFX.aura = function (kind, radius, opts) {
    var o = opts || {};
    var mat = new THREE.SpriteMaterial({
      map: PFX.auraTexture(kind),
      transparent: true,
      depthWrite: false,
      depthTest: o.depthTest !== false,
      blending: o.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      opacity: o.opacity !== undefined ? o.opacity : 0.85
    });
    var sp = new THREE.Sprite(mat);
    sp.scale.set(radius * 2, radius * 2, 1);
    sp.renderOrder = o.renderOrder || 2;
    sp.userData.baseScale = radius * 2;
    sp.userData.baseOpacity = mat.opacity;
    return sp;
  };

  PFX.badge = function (sign, kind, size, opts) {
    var o = opts || {};
    var mat = new THREE.SpriteMaterial({
      map: PFX.badgeTexture(sign, kind),
      transparent: true,
      depthWrite: false,
      depthTest: o.depthTest !== false
    });
    var sp = new THREE.Sprite(mat);
    sp.scale.set(size, size, 1);
    return sp;
  };

  /* 입자 하나에 전하 오라 + 배지를 붙인다.
     mesh: THREE.Object3D, cfg: { kind:'cation'|'anion', sign:'+'|'−'|'2+',
     auraRadius, badgeSize, badgeAt:{x,y,z}, pulse } */
  PFX.attachCharge = function (mesh, cfg) {
    var c = cfg || {};
    var kind = c.kind || 'neutral';
    var r = c.auraRadius || 0.36;
    /* 부모(알약 스프라이트 등)가 축소돼 있으면 자식도 같이 줄어드므로 그만큼 키워 붙인다 */
    var ps = (mesh.scale && Math.abs(mesh.scale.x) > 0.001) ? Math.abs(mesh.scale.x) : 1;
    var aura = PFX.aura(kind, r / ps, { opacity: c.auraOpacity !== undefined ? c.auraOpacity : 0.62, depthTest: false });
    mesh.add(aura);
    var badge = null;
    if (c.sign) {
      badge = PFX.badge(c.sign, kind, (c.badgeSize || 0.22) / ps);
      var at = c.badgeAt || { x: r * 0.62, y: r * 0.62, z: 0 };
      badge.position.set(at.x / ps, at.y / ps, at.z / ps);
      mesh.add(badge);
    }
    var off = Math.random() * Math.PI * 2;
    var rScaled = r / ps;
    return {
      aura: aura, badge: badge, phase: off,
      update: function (t, strength) {
        var k = strength === undefined ? 1 : strength;
        if (k <= 0.001) { aura.visible = false; if (badge) badge.visible = false; return; }
        aura.visible = true;
        if (badge) badge.visible = true;
        var s = 1 + Math.sin(t * 2.1 + off) * 0.07 * k;
        aura.scale.set(rScaled * 2 * s, rScaled * 2 * s, 1);
        aura.material.opacity = (0.46 + 0.20 * Math.sin(t * 1.7 + off)) * k;
      }
    };
  };

  /* ---------- 충돌 스파크 ---------- */
  PFX.Sparks = function (scene, count, rgb) {
    var pool = [];
    var tex = PFX.sparkTexture(rgb || '255,255,255');
    for (var i = 0; i < (count || 40); i++) {
      var mat = new THREE.SpriteMaterial({
        map: tex, transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending, opacity: 0
      });
      var sp = new THREE.Sprite(mat);
      sp.visible = false;
      scene.add(sp);
      pool.push({ sp: sp, life: 0, ttl: 1, vx: 0, vy: 0, vz: 0, size: 0.1 });
    }
    var cursor = 0;
    return {
      burst: function (pos, colorHex, n, size, speed) {
        var m = n || 3;
        for (var k = 0; k < m; k++) {
          var it = pool[cursor++ % pool.length];
          it.sp.position.copy(pos);
          it.life = it.ttl = 0.28 + Math.random() * 0.22;
          var sp0 = speed || 0.9;
          it.vx = (Math.random() - 0.5) * sp0;
          it.vy = (Math.random() - 0.5) * sp0;
          it.vz = (Math.random() - 0.5) * sp0;
          it.size = (size || 0.12) * (0.6 + Math.random() * 0.8);
          it.sp.material.color.setHex(colorHex === undefined ? 0xffffff : colorHex);
          it.sp.visible = true;
          it.sp.scale.set(it.size, it.size, 1);
          it.sp.material.opacity = 0.95;
        }
      },
      update: function (dt) {
        for (var i = 0; i < pool.length; i++) {
          var p = pool[i];
          if (p.life <= 0) continue;
          p.life -= dt;
          if (p.life <= 0) { p.sp.visible = false; continue; }
          p.sp.position.x += p.vx * dt;
          p.sp.position.y += p.vy * dt;
          p.sp.position.z += p.vz * dt;
          var u = p.life / p.ttl;
          p.sp.material.opacity = u * 0.95;
          p.sp.scale.setScalar(p.size * (0.5 + u * 0.9));
        }
      }
    };
  };

  /* ---------- 짧은 궤적(잔상) ---------- */
  PFX.Streaks = function (scene, count, colorHex, opts) {
    var o = opts || {};
    var geo = new THREE.BufferGeometry();
    var arr = new Float32Array(count * 6);
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    var mat = new THREE.LineBasicMaterial({
      color: colorHex === undefined ? 0xffffff : colorHex,
      transparent: true,
      opacity: o.opacity !== undefined ? o.opacity : 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var line = new THREE.LineSegments(geo, mat);
    line.frustumCulled = false;
    line.renderOrder = o.renderOrder || 1;
    scene.add(line);
    return {
      object: line,
      set: function (i, x1, y1, z1, x2, y2, z2) {
        var o0 = i * 6;
        arr[o0] = x1; arr[o0 + 1] = y1; arr[o0 + 2] = z1;
        arr[o0 + 3] = x2; arr[o0 + 4] = y2; arr[o0 + 5] = z2;
      },
      hide: function (i) {
        var o0 = i * 6;
        arr[o0] = arr[o0 + 3] = 0;
        arr[o0 + 1] = arr[o0 + 4] = arr[o0 + 5] = 0;
      },
      setColor: function (hex) { mat.color.setHex(hex); },
      setOpacity: function (v) { mat.opacity = v; },
      update: function () { geo.attributes.position.needsUpdate = true; }
    };
  };

  /* ---------- 유틸 ---------- */
  PFX.heartbeat = function (t, speed) {
    return 0.5 + 0.5 * Math.sin(t * (speed || 2));
  };

  PFX.version = '1.0';
})();
