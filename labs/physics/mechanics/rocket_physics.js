/* ============================================================
   로켓 발사 가상실험 — 물리 계산 (화면과 분리, 같은 입력이면 항상 같은 결과)
   2차원 평면(연직 + 동쪽 방향) · 둥근 지구 · 표준 대기 · 바람
   교육용으로 단순화한 모형이며 실제 로켓 설계용이 아니다.
   ============================================================ */
(function (root) {
    'use strict';

    var G0 = 9.80665, RE = 6371000, MU = 3.986004e14, OMEGA = 7.2921e-5;
    var LAT = 34.43;                       // 나로우주센터
    var P0 = 101325, T0 = 288.15, RAIR = 287.05;

    /* 연료(추진제)별 엔진 1기 성능. thrust kN(지상), isp s(지상/진공), up = 2단(진공용) 엔진 */
    var FUELS = {
        kerosene: { thrustSL: 845, ispSL: 282, ispVac: 311, upThrust: 981, upIsp: 348, frac: 0.050, max1: 450, max2: 130, relight: true },
        methane:  { thrustSL: 900, ispSL: 310, ispVac: 340, upThrust: 1000, upIsp: 370, frac: 0.058, max1: 450, max2: 130, relight: true },
        hydrogen: { thrustSL: 650, ispSL: 366, ispVac: 420, upThrust: 800, upIsp: 450, frac: 0.120, max1: 250, max2: 80, relight: true },
        solid:    { thrustSL: 1200, ispSL: 250, ispVac: 275, upThrust: 900, upIsp: 290, frac: 0.100, max1: 450, max2: 130, relight: false }
    };
    var NOSES = { sharp: 0.30, round: 0.45, flat: 0.90 };

    var AREA = 10.8;          // 정면 면적 m² (지름 3.7 m)
    var SIDE_AREA = 260;      // 옆면 면적 m²
    var TOWER_GAP = 5;        // 발사탑까지 여유 m
    var TOWER_H = 70;
    var Q_LIMIT = 60000;      // 구조가 견디는 동압 Pa
    var QA_LIMIT = 4000;      // 구조가 견디는 동압×받음각 Pa·rad
    var FAIRING = 1.9;        // 덮개(페어링) t
    var TARGET_ALT = 200000;

    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

    /* 표준 대기(ISA) + 그날의 지상 기온·기압 보정 */
    function atmosphere(h, wx) {
        var T, p;
        if (h < 11000) { T = 288.15 - 0.0065 * h; p = P0 * Math.pow(T / 288.15, 5.2559); }
        else if (h < 20000) { T = 216.65; p = 22632 * Math.exp(-(h - 11000) / 6341.6); }
        else if (h < 32000) { T = 216.65 + 0.001 * (h - 20000); p = 5474.9 * Math.pow(T / 216.65, -34.163); }
        else if (h < 47000) { T = 228.65 + 0.0028 * (h - 32000); p = 868.02 * Math.pow(T / 228.65, -12.201); }
        else if (h < 86000) { T = 270.65 - 0.0022 * (h - 47000); p = 110.91 * Math.exp(-(h - 47000) / 7500); }
        else { T = 187; p = 0.6 * Math.exp(-(h - 86000) / 6000); }
        var near = Math.exp(-Math.max(0, h) / 8000);
        if (wx) {
            T += ((wx.temp + 273.15) - T0) * near;
            p *= 1 + (wx.pressure * 100 / P0 - 1) * near;
        }
        if (h > 150000) p = 0;
        return { T: T, p: p, rho: p / (RAIR * T), a: Math.sqrt(1.4 * RAIR * T) };
    }

    /* 고도별 바람: 지상풍 + 11 km 부근 제트기류 */
    function windAt(h, wx) {
        if (h > 40000) return 0;
        var base = wx.wind * Math.exp(-h / 20000);
        var jet = (wx.jet - wx.wind) * Math.exp(-Math.pow((h - 11000) / 4500, 2));
        return Math.max(0, base + jet * clamp(h / 3000, 0, 1));
    }

    /* 음속 부근에서 공기저항이 커지는 정도 */
    function machFactor(M) {
        if (M < 0.8) return 1;
        if (M < 1.2) return 1 + (M - 0.8) * 2.0;
        if (M < 4) return 1.8 - (M - 1.2) * 0.25;
        return 1.1;
    }

    /* 설계 → 질량·추력 */
    function build(d) {
        var f = FUELS[d.fuel] || FUELS.kerosene;
        var m1p = clamp(d.fuel1, 20, f.max1);
        var m2p = d.fuel2 > 0 ? clamp(d.fuel2, 5, f.max2) : 0;
        var n = Math.round(clamp(d.engines, 1, 9));
        var dry1 = m1p * f.frac + n * 0.47 + (d.gridfins ? 1.2 : 0) + (d.legs ? 2.1 : 0) + (d.fins === 'large' ? 1.5 : d.fins === 'small' ? 0.6 : 0);
        var dry2 = m2p > 0 ? m2p * f.frac * 0.9 + 0.5 : 0;
        var fairing = m2p > 0 ? FAIRING : 0.5;
        var lift = m1p + dry1 + m2p + dry2 + d.payload + fairing;   // t
        var thrustSL = n * f.thrustSL;                              // kN
        return {
            f: f, n: n, m1p: m1p, m2p: m2p, dry1: dry1, dry2: dry2, fairing: fairing,
            payload: d.payload, lift: lift, thrustSL: thrustSL,
            twr: thrustSL / (lift * G0),
            height: 14 + 34 * Math.sqrt(m1p / 450) + (m2p > 0 ? 6 + 12 * Math.sqrt(m2p / 130) : 0)
        };
    }

    function thrustN(b, stage, p, throttle) {
        var f = b.f, isp, F;
        if (stage === 1) {
            var vac = f.thrustSL * f.ispVac / f.ispSL;
            F = (vac - (vac - f.thrustSL) * (p / P0)) * b.n * 1000;
            var mdot = f.thrustSL * 1000 / (f.ispSL * G0) * b.n;
            return { F: F * throttle, mdot: mdot * throttle };
        }
        F = f.upThrust * 1000 * throttle;
        isp = f.upIsp;
        return { F: F, mdot: F / (isp * G0) };
    }

    /* ---------- 1단 귀환(착륙) ---------- */
    function simulateBooster(b, d, wx, s) {
        var prop = s.prop;            // kg
        var dry = b.dry1 * 1000;
        var h = s.h, vr = s.vr, vh = s.vh, x = s.x, t = s.t;
        var dt = 0.05, samples = [], events = [], last = -9, burn = 'coast';
        var res = { ok: false, cause: '', speed: 0, fuelLeft: 0, apogee: h };
        var entryDone = false, landing = false;
        var f = b.f;
        function push(force, type) {
            if (force || t - last >= 0.5) {
                samples.push({ t: t, h: Math.max(0, h), x: x, v: Math.hypot(vr, vh), vr: vr, fuel: prop / 1000, burn: burn, q: 0 });
                last = t;
            }
            if (type) events.push({ t: t, type: type, h: Math.max(0, h) });
        }
        push(true, 'sep');
        for (var i = 0; i < 40000; i++) {
            var atm = atmosphere(h, wx);
            var speed = Math.hypot(vr, vh);
            var m = dry + prop;
            var q = 0.5 * atm.rho * speed * speed;
            if (h > res.apogee) res.apogee = h;
            var F = 0, mdot = 0;
            burn = 'coast';

            if (!d.gridfins && vr < 0 && q > 12000) { res.cause = 'l_tumble'; res.speed = speed; push(true, 'breakup'); break; }

            /* 재진입 감속 연소: 고도 55 km 아래에서 너무 빠르면 */
            if (!entryDone && vr < 0 && h < 55000 && speed > 1000) {
                if (!f.relight) { entryDone = true; }
                else if (prop > 0) {
                    var e = thrustN(b, 1, atm.p, Math.min(1, 3 / b.n));
                    F = e.F; mdot = e.mdot; burn = 'entry';
                } else entryDone = true;
            } else if (burn === 'coast' && !entryDone && speed <= 1000 && vr < 0 && h < 55000) entryDone = true;

            if (vr < 0 && h < 40000 && speed > 1700 && burn !== 'entry') { res.cause = 'l_heat'; res.speed = speed; push(true, 'burnup'); break; }

            /* 착륙 연소 */
            if (vr < 0 && f.relight && burn === 'coast') {
                var one = thrustN(b, 1, atm.p, 1 / b.n);
                var cnt = 1;
                while (cnt < b.n && one.F * cnt / m < G0 * 2.6) cnt++;
                var full = thrustN(b, 1, atm.p, cnt / b.n);
                var aMax = full.F / m - G0;
                if (!landing && h < 16000 && aMax > 0 && speed * speed / (2 * aMax * 0.9) >= h - 30) { landing = true; push(true, 'landburn'); }
                if (landing && prop > 0) {
                    var need = Math.max(0, (speed * speed - 4) / (2 * Math.max(h - 1, 1))) + G0;
                    var thr = clamp(need * m / full.F, 0.05, 1);   // 필요 없는 엔진은 끈다
                    F = full.F * thr; mdot = full.mdot * thr; burn = 'landing';
                    if (speed < 2.5 && h > 3) F = m * G0 * 0.95;   // 마지막 순간은 살살 내려앉는다
                }
            }

            if (mdot * dt > prop) { F *= prop / (mdot * dt); prop = 0; if (burn !== 'coast') push(true, 'fuelout'); }
            else prop -= mdot * dt;

            var cd = 1.3 * machFactor(speed / atm.a);
            var D = q * cd * AREA;
            var ux = speed > 0.01 ? vh / speed : 0, uy = speed > 0.01 ? vr / speed : -1;
            var r = RE + h;
            var ar = -MU / (r * r) + vh * vh / r + (F * -uy - D * uy) / m;
            var ah = (F * -ux - D * ux) / m;
            vr += ar * dt; vh += ah * dt; h += vr * dt; x += vh * dt; t += dt;
            push(false);

            if (h <= 0) {
                h = 0;
                var v = Math.hypot(vr, vh);
                res.speed = v;
                if (v <= 7 && d.legs) { res.ok = true; res.cause = 'l_ok'; push(true, 'touchdown'); }
                else if (v <= 7) { res.cause = 'l_nolegs'; push(true, 'tipover'); }
                else {
                    res.cause = !f.relight ? 'l_solid' : prop <= 0 ? 'l_nofuel' : 'l_hard';
                    push(true, 'crash');
                }
                break;
            }
        }
        if (!res.cause) res.cause = 'l_hard';
        res.fuelLeft = prop / 1000;
        return { samples: samples, events: events, result: res };
    }

    /* ---------- 전체 비행 ---------- */
    function simulate(d, wx) {
        var b = build(d);
        var f = b.f;
        var lat = LAT * Math.PI / 180;
        var t = 0, h = 0, x = 0, dt = 0.05;
        var vr = 0, vt = OMEGA * RE * Math.cos(lat);     // 지구 자전 덕분에 처음부터 동쪽 속도가 있다
        var stage = 1;
        var prop1 = b.m1p * 1000, prop2 = b.m2p * 1000;
        var reserve = d.mission === 3 ? prop1 * clamp(d.reserve, 0, 40) / 100 : 0;
        var fairing = b.fairing * 1000;
        var samples = [], events = [], last = -9, sepAt = null, coast = 0;
        var res = {
            ok: false, cause: '', maxAlt: 0, maxV: 0, maxQ: 0, maxQA: 0, maxG: 0,
            twr: b.twr, lift: b.lift, orbit: null, booster: null, flightTime: 0, drift: 0
        };
        var throttle = 1, pitch = 90, thrustOn = true, acc = 0, q = 0, mach = 0;
        var solidAboard = d.fuel === 'solid';
        var burn1 = (b.m1p * 1000 - reserve) / (f.thrustSL * 1000 / (f.ispSL * G0) * b.n);
        var thetaEnd = 90 - 0.75 * clamp(d.turn, 0, 100);

        function relSpeed() {
            var wind = windAt(h, wx);
            var vtRel = vt - OMEGA * (RE + h) * Math.cos(lat);
            return { wind: wind, vtRel: vtRel, v: Math.hypot(vr, vtRel) };
        }
        function push(force, type) {
            if (force || t - last >= (t < 30 ? 0.2 : 1)) {
                var rs = relSpeed();
                samples.push({
                    t: t, h: h, x: x, v: rs.v, vi: Math.hypot(vr, vt), vr: vr, q: q, mach: mach, g: acc / G0,
                    fuel1: prop1 / 1000, fuel2: prop2 / 1000, stage: stage, pitch: pitch,
                    thr: thrustOn ? throttle : 0, wind: rs.wind
                });
                last = t;
            }
            if (type) events.push({ t: t, type: type, h: h });
        }
        function end(cause, ev, ok) {
            res.cause = cause; res.ok = !!ok; push(true, ev);
        }

        push(true);

        /* 발사대: 추력이 무게보다 작으면 뜨지 못한다 */
        if (b.twr <= 1.0) {
            events.push({ t: 0, type: 'ignite', h: 0 });
            for (t = 0.5; t <= 8; t += 0.5) { thrustOn = true; push(true); }
            end('pad_weak', 'abort');
            return finish();
        }
        events.push({ t: 0, type: 'ignite', h: 0 });

        /* 지상풍에 밀려 발사탑에 닿는지 */
        var sideF = 0.5 * atmosphere(0, wx).rho * wx.wind * wx.wind * 1.2 * SIDE_AREA * (b.height / 60);
        var aUp = (b.twr - 1) * G0;
        var tClear = Math.sqrt(2 * TOWER_H / aUp);
        var finHelp = d.fins === 'large' ? 1.15 : d.fins === 'small' ? 1.05 : 1;   // 날개는 옆바람 면적을 늘린다
        res.drift = 0.5 * (sideF * finHelp / (b.lift * 1000)) * tClear * tClear;
        var hitTower = res.drift > TOWER_GAP;
        var cold = solidAboard && wx.temp < 5;

        for (var i = 0; i < 60000 && t < 2400; i++) {
            var atm = atmosphere(h, wx);
            var rs = relSpeed();
            q = 0.5 * atm.rho * rs.v * rs.v;
            mach = rs.v / atm.a;
            var alpha = Math.atan2(rs.wind, Math.max(rs.v, 30));
            var qa = q * alpha;
            var m = d.payload * 1000 + fairing + (stage === 1 ? b.dry1 * 1000 + prop1 + b.dry2 * 1000 + prop2 : b.dry2 * 1000 + prop2);

            if (h > res.maxAlt) res.maxAlt = h;
            if (rs.v > res.maxV) res.maxV = rs.v;
            if (vr >= 0 && h < 100000 && q > res.maxQ) res.maxQ = q;
            if (vr >= 0 && qa > res.maxQA) res.maxQA = qa;

            /* 실패 조건 */
            if (hitTower && h >= TOWER_H * 0.55) { end('tower', 'tower'); break; }
            if (wx.storm && h >= 1500) { end('lightning', 'lightning'); break; }
            if (cold && t >= 58) { end('cold_seal', 'explode'); break; }
            if (vr > 0 && h < 60000 && q > Q_LIMIT) { end('maxq', 'breakup'); break; }
            if (vr > 0 && qa > QA_LIMIT) { end('shear', 'breakup'); break; }

            /* 추력 방향(지평선 기준 각도) */
            throttle = 1;
            if (stage === 1) {
                if (t < 10) pitch = 90;
                else pitch = 90 - (90 - thetaEnd) * Math.pow(clamp((t - 10) / Math.max(1, burn1 - 10), 0, 1), 0.6);
                if (d.throttleQ && d.fuel !== 'solid') {
                    if (q > 24000) throttle = clamp(1 - (q - 24000) / 16000, 0.4, 1);
                    var full1 = thrustN(b, 1, atm.p, 1).F / m;
                    if (full1 * throttle > 50) throttle = Math.max(0.4, 50 / full1);
                }
                if (d.fuel === 'solid' && t > 18 && t < 65) throttle = 0.6;
                thrustOn = prop1 > reserve;
            } else {
                var g = MU / Math.pow(RE + h, 2) - vt * vt / (RE + h);
                var thrA = f.upThrust * 1000 / m;
                var cmd = (TARGET_ALT - h) * 0.0004 - vr * 0.04 + g;
                pitch = Math.asin(clamp(cmd / thrA, -0.4, 0.95)) * 180 / Math.PI;
                thrustOn = prop2 > 0 && coast <= 0;
                if (thrA > 45) throttle = 45 / thrA;
            }

            var F = 0, mdot = 0;
            if (thrustOn) {
                var e = thrustN(b, stage, atm.p, throttle);
                F = e.F; mdot = e.mdot;
                var avail = stage === 1 ? prop1 - reserve : prop2;
                if (mdot * dt > avail) { var k = avail / (mdot * dt); F *= k; mdot *= k; }
                if (stage === 1) prop1 -= mdot * dt; else prop2 -= mdot * dt;
                if (stage === 1 && prop1 - reserve < 1) { prop1 = reserve; }
                if (stage === 2 && prop2 < 1) prop2 = 0;
            }

            var nose = NOSES[d.nose] || NOSES.round;
            var cd = nose * machFactor(mach) * (d.fins === 'large' ? 1.12 : d.fins === 'small' ? 1.05 : 1) * (d.legs ? 1.04 : 1);
            var D = q * cd * AREA;
            var r = RE + h;
            var th = pitch * Math.PI / 180;
            var ux = rs.v > 0.01 ? rs.vtRel / rs.v : 0, uy = rs.v > 0.01 ? vr / rs.v : 1;
            var arT = (F * Math.sin(th) - D * uy) / m;
            var atT = (F * Math.cos(th) - D * ux) / m;
            var ar = vt * vt / r - MU / (r * r) + arT;
            var at = -vr * vt / r + atT;
            acc = Math.hypot(arT, atT);
            if (vr >= 0 && acc / G0 > res.maxG) res.maxG = acc / G0;

            vr += ar * dt; vt += at * dt; h += vr * dt; t += dt;
            x += (vt - OMEGA * (RE + h) * Math.cos(lat)) * dt * RE / (RE + h);
            if (h < 0) {
                h = 0;
                end(stage === 2 || prop1 <= reserve ? 'fell' : 'turn_crash', 'crash');
                break;
            }

            /* 페어링 분리 */
            if (fairing > 600 && h > 110000) { fairing = 0; push(true, 'fairing'); }

            /* 1단 연소 종료 → 단 분리 */
            if (stage === 1 && prop1 <= reserve) {
                if (b.m2p > 0) {
                    sepAt = { t: t, h: h, x: x, vr: vr, vh: vt - OMEGA * (RE + h) * Math.cos(lat), prop: prop1 };
                    stage = 2; coast = 3; push(true, 'sep');
                } else if (thrustOn) {
                    push(true, 'meco');
                }
                thrustOn = false;
            }
            /* 임무 1: 100 km를 넘어 최고점을 지나면 캡슐을 분리해 낙하산으로 회수 */
            if (d.mission === 1 && vr < 0 && res.maxAlt >= 100000 && h < res.maxAlt - 3000) { end('m1_ok', 'parachute', true); break; }

            if (coast > 0) { coast -= dt; if (coast <= 0) push(true, 'ignite2'); }

            /* 2단: 궤도 판정 */
            if (stage === 2 && coast <= 0) {
                var v2 = vr * vr + vt * vt;
                var energy = v2 / 2 - MU / (RE + h);
                var am = (RE + h) * vt;
                var sma = -MU / (2 * energy);
                var ecc = Math.sqrt(Math.max(0, 1 + 2 * energy * am * am / (MU * MU)));
                var peri = sma * (1 - ecc) - RE, apo = sma * (1 + ecc) - RE;
                if (energy < 0 && sma >= RE + TARGET_ALT && peri >= 150000) {
                    res.orbit = { peri: peri, apo: apo, speed: Math.sqrt(v2), fuelLeft: prop2 / 1000 };
                    if (res.maxAlt < h) res.maxAlt = h;
                    end(d.mission === 1 ? 'm1_ok' : 'orbit_ok', 'orbit', true);
                    break;
                }
                if (prop2 <= 0 && thrustOn) { thrustOn = false; push(true, 'seco'); }
                if (h < 80000 && vr < -100 && t > burn1 + 30) {
                    end('reentry', 'burnup');
                    break;
                }
            }

            push(false);
        }
        if (!res.cause) end('reentry', 'burnup');
        return finish();

        function finish() {
            res.flightTime = t;
            var booster = null;
            if (d.mission === 3 && sepAt) {
                booster = simulateBooster(b, d, wx, sepAt);
                res.booster = booster.result;
            }
            if (d.mission === 1) {
                if (res.maxAlt < 100000) { res.ok = false; if (res.cause === 'orbit_ok') res.cause = 'm1_low'; }
            } else if (d.mission === 2) {
                res.ok = !!res.orbit;
            } else {
                res.ok = !!res.orbit && !!res.booster && res.booster.ok;
            }
            return { build: b, samples: samples, events: events, result: res, booster: booster };
        }
    }

    var API = {
        FUELS: FUELS, NOSES: NOSES, build: build, simulate: simulate, atmosphere: atmosphere, windAt: windAt,
        LIMITS: { q: Q_LIMIT, qa: QA_LIMIT, towerGap: TOWER_GAP, target: TARGET_ALT }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = API;
    root.RocketPhysics = API;
})(typeof window !== 'undefined' ? window : globalThis);
