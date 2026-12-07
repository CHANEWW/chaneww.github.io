/* ============================================================================
   결석계 누가기록 — 이 기기 저장 + PIN 암호화 동기화 (AES-GCM)
   ----------------------------------------------------------------------------
   · localStorage 'svl_absence_ledger' 의 항목 배열을 그대로 다룹니다.
   · 서버(svl-start-sync Worker 의 /absence)에는 PIN 에서 유도한 키로 암호화한
     암호문({v, savedAt, iv, ct})만 오릅니다. 학생 이름·사유는 평문으로 가지 않습니다.
   · PIN 은 코드·저장소에 없습니다. 업무 탭에서 연 같은 탭의 세션 PIN
     (SVLWorkTool.pin()) 또는 그때그때 입력한 PIN 만 씁니다.
   · 키는 탭 세션(sessionStorage)에만 두고 탭을 닫으면 사라집니다.
   · 앱(absence_form.html · dashboard/index.html)이 함께 쓰는 작은 모듈입니다.
   ========================================================================== */
(function () {
    'use strict';
    if (window.SVLAbsenceSync) return;

    var LEDGER_KEY = 'svl_absence_ledger';
    var SESSION_KEY = 'svl_abs_sync_v1';       // sessionStorage: { v, token, jwk }
    var SYNC_URL = 'https://svl-start-sync.lovesyat.workers.dev';
    var KEY_SALT = 'svl-absence-ledger:v1';    // PIN 이 같으면 어느 기기에서나 같은 키
    var PBKDF2_ROUNDS = 150000;
    var KEEP_TOMBSTONE_MS = 180 * 24 * 3600 * 1000;
    var MAX_ITEMS = 3000;

    var mem = { token: '', key: null };
    var support = { ok: false, at: 0 };

    function err(code, message) {
        var e = new Error(message || code);
        e.code = code;
        return e;
    }

    /* ---------- 이 기기 저장 ---------- */
    function readLocal() {
        try {
            var a = JSON.parse(localStorage.getItem(LEDGER_KEY) || '[]');
            return Array.isArray(a) ? a : [];
        } catch (e) { return []; }
    }
    function writeLocal(arr) {
        try { localStorage.setItem(LEDGER_KEY, JSON.stringify(arr)); return true; }
        catch (e) { throw err('quota', '저장 공간이 부족해요'); }
    }

    /* ---------- 병합: 항목 id 기준 · at 이 최신인 쪽 우선 · 삭제 표시 유지 ---------- */
    function merge(local, remote) {
        var byId = {}, order = [];
        function put(it) {
            if (!it || typeof it !== 'object') return;
            var id = String(it.id || '');
            if (!id) return;
            var at = Number(it.at) || 0;
            var cur = byId[id];
            if (!cur) { byId[id] = it; order.push(id); return; }
            var curAt = Number(cur.at) || 0;
            if (at > curAt || (at === curAt && it.deleted && !cur.deleted)) byId[id] = it;
        }
        (Array.isArray(local) ? local : []).forEach(put);
        (Array.isArray(remote) ? remote : []).forEach(put);
        var now = Date.now(), out = [];
        order.forEach(function (id) {
            var it = byId[id];
            if (it.deleted) {
                var deadAt = Number(it.deletedAt) || Number(it.at) || 0;
                if (now - deadAt > KEEP_TOMBSTONE_MS) return;   // 오래된 삭제 표시는 정리
            }
            out.push(it);
        });
        if (out.length > MAX_ITEMS) {
            out.sort(function (a, b) { return (Number(a.at) || 0) - (Number(b.at) || 0); });
            out = out.slice(out.length - MAX_ITEMS);
        }
        return out;
    }

    /* ---------- 암호화 (Web Crypto AES-GCM) ---------- */
    function b64(buf) {
        var b = new Uint8Array(buf), s = '';
        for (var i = 0; i < b.length; i += 0x8000) {
            s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
        }
        return btoa(s);
    }
    function unb64(s) {
        var bin = atob(String(s || '')), a = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
        return a;
    }
    function subtle() {
        var c = window.crypto || window.msCrypto;
        if (!c || !c.subtle) throw err('nocrypto', '이 브라우저에서는 암호화를 쓸 수 없어요');
        return c.subtle;
    }
    function deriveKey(pin) {
        var enc = new TextEncoder();
        return subtle().importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveKey'])
            .then(function (base) {
                return subtle().deriveKey(
                    { name: 'PBKDF2', salt: enc.encode(KEY_SALT), iterations: PBKDF2_ROUNDS, hash: 'SHA-256' },
                    base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
                );
            });
    }
    function encryptItems(items, key) {
        var enc = new TextEncoder(), iv = window.crypto.getRandomValues(new Uint8Array(12));
        var plain = enc.encode(JSON.stringify({ v: 1, items: items }));
        return subtle().encrypt({ name: 'AES-GCM', iv: iv }, key, plain).then(function (ct) {
            return { v: 1, savedAt: Date.now(), iv: b64(iv), ct: b64(ct) };
        });
    }
    function decryptItems(payload, key) {
        if (!payload || !payload.iv || !payload.ct) return Promise.resolve([]);
        return subtle().decrypt({ name: 'AES-GCM', iv: unb64(payload.iv) }, key, unb64(payload.ct))
            .then(function (buf) {
                var obj = JSON.parse(new TextDecoder().decode(buf));
                return (obj && Array.isArray(obj.items)) ? obj.items : [];
            })
            .catch(function () { throw err('decrypt', 'PIN이 다르거나 암호문이 손상됐어요'); });
    }

    /* ---------- 세션 (탭을 닫으면 사라짐) ---------- */
    function saveSession(token, jwk) {
        mem.token = token; mem.key = null;
        try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ v: 1, token: token, jwk: jwk })); } catch (e) {}
    }
    function clearSession() {
        mem.token = ''; mem.key = null;
        try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    }
    function restore() {
        if (mem.key) return Promise.resolve(true);
        var raw = '';
        try { raw = sessionStorage.getItem(SESSION_KEY) || ''; } catch (e) {}
        if (!raw) return Promise.resolve(false);
        var s;
        try { s = JSON.parse(raw); } catch (e) { clearSession(); return Promise.resolve(false); }
        if (!s || !s.token || !s.jwk) { clearSession(); return Promise.resolve(false); }
        return subtle().importKey('jwk', s.jwk, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
            .then(function (key) { mem.token = s.token; mem.key = key; return true; })
            .catch(function () { clearSession(); return false; });
    }
    function hasSession() { return !!(mem.token && mem.key); }

    /* ---------- 서버 (svl-start-sync Worker) ---------- */
    function auth(pin) {
        return fetch(SYNC_URL + '/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: pin })
        }).then(function (res) {
            if (res.status === 401) throw err('auth', 'PIN이 맞지 않아요');
            if (!res.ok) throw err('http', 'HTTP ' + res.status);
            return res.json();
        }).then(function (data) {
            if (!data || !data.token) throw err('auth', 'PIN이 맞지 않아요');
            return data.token;
        });
    }
    function connect(pin) {
        pin = String(pin || '').trim();
        if (!pin) return Promise.reject(err('no_pin', 'PIN이 필요해요'));
        var token, key;
        return auth(pin)
            .then(function (t) { token = t; return deriveKey(pin); })
            .then(function (k) {
                key = k;
                return subtle().exportKey('jwk', key);
            })
            .then(function (jwk) {
                saveSession(token, jwk);
                mem.key = key;
                return true;
            });
    }

    /* 새 /absence 가 올라왔는지 /ping(version 2)으로 먼저 확인합니다.
       예전 Worker 가 그대로 배포돼 있으면 404 를 부르지 않고 로컬 모드로 남습니다.
       (성공은 세션 동안, 실패는 30초만 기억해 재배포 뒤 새로고침 없이도 이어집니다.) */
    function serviceReady() {
        if (support.ok) return Promise.resolve(true);
        if (!support.ok && support.at && Date.now() - support.at < 30000) return Promise.reject(err('not_deployed'));
        return fetch(SYNC_URL + '/ping', { cache: 'no-store' }).then(function (res) {
            if (!res.ok) throw err('not_deployed');
            return res.json();
        }).then(function (j) {
            var ok = !!(j && (j.absence === true || Number(j.version) >= 2));
            support = { ok: ok, at: Date.now() };
            if (!ok) throw err('not_deployed');
            return true;
        }).catch(function (e) {
            if (e && e.code === 'not_deployed') {
                support = { ok: false, at: Date.now() };
                throw e;
            }
            support = { ok: false, at: Date.now() };
            throw err('net', '서버에 연결하지 못했어요');
        });
    }

    function pull(token, key) {
        return serviceReady().then(function () {
            return fetch(SYNC_URL + '/absence', {
                headers: { 'X-Start-Token': token },
                cache: 'no-store'
            });
        }).then(function (res) {
            if (res.status === 401) throw err('auth', 'PIN이 맞지 않아요');
            if (res.status === 404) throw err('not_deployed', '동기화 서버가 아직 배포되지 않았어요');
            if (!res.ok) throw err('http', 'HTTP ' + res.status);
            return res.json();
        }).then(function (data) {
            return decryptItems(data && data.payload, key);
        });
    }
    function push(items, token, key) {
        return serviceReady().then(function () { return encryptItems(items, key); }).then(function (payload) {
            return fetch(SYNC_URL + '/absence', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'X-Start-Token': token },
                body: JSON.stringify(payload)
            });
        }).then(function (res) {
            if (res.status === 401) throw err('auth', 'PIN이 맞지 않아요');
            if (res.status === 413) throw err('too_large', '동기화 용량을 넘었어요');
            if (res.status === 404) throw err('not_deployed', '동기화 서버가 아직 배포되지 않았어요');
            if (!res.ok) throw err('http', 'HTTP ' + res.status);
            return res.json().catch(function () { return {}; });
        });
    }

    /* 이 기기 + 서버를 병합해 이 기기에 저장하고, 합친 전체를 다시 올립니다. */
    function syncNow() {
        if (!hasSession()) return Promise.reject(err('no_session', 'PIN 연결이 필요해요'));
        var token = mem.token, key = mem.key, before = readLocal(), merged;
        return pull(token, key).then(function (remote) {
            merged = merge(before, remote);
            writeLocal(merged);
            return push(merged, token, key);
        }).then(function () {
            return { items: merged, changed: JSON.stringify(merged) !== JSON.stringify(before) };
        });
    }

    window.SVLAbsenceSync = {
        SYNC_URL: SYNC_URL,
        LEDGER_KEY: LEDGER_KEY,
        readLocal: readLocal,
        writeLocal: writeLocal,
        merge: merge,
        connect: connect,
        restore: restore,
        hasSession: hasSession,
        clearSession: clearSession,
        syncNow: syncNow,
        pull: pull,
        push: push
    };
})();
