/* ============================================================
   1초 전송함 (drop/) — 화면 동작
   · PIN 은 서버(Cloudflare Worker)에서만 확인한다. 이 파일에 PIN 평문은 없다.
   · 인증에 성공하면 Worker 가 준 토큰(SHA-256)만 저장한다.
   · 저장 위치: 기본 sessionStorage(탭을 닫으면 잠김),
     「이 기기에서 기억하기」를 고르면 localStorage.
   ============================================================ */
(function () {
    'use strict';

    var DEFAULT_WORKER = 'https://svl-quick-drop.lovesyat.workers.dev';
    var WORKER_URL = (function () {
        try {
            var o = localStorage.getItem('svl_drop_worker');
            if (o && /^https?:\/\//.test(o)) return o.replace(/\/+$/, '');
        } catch (e) { }
        return DEFAULT_WORKER;
    })();

    var TOKEN_KEY = 'svl_drop_token';
    var REMEMBER_KEY = 'svl_drop_remember';
    var TTL_KEY = 'svl_drop_ttl';
    var THEME_KEY = 'svl_drop_theme';
    var PENDING_KEY = 'svl_drop_pending';
    var PENDING_KEEP = 180000;   /* 방금 보낸 항목을 목록에 임시로 유지하는 시간(KV list 전파 지연 대비) */

    var MAX_TEXT = 4000;
    var MAX_FILE = 15 * 1024 * 1024;
    var DEFAULT_MAX_ITEMS = 120;
    var KV_FREE_BYTES = 1024 * 1024 * 1024;
    var PIN_LEN = 4;

    var state = { ttl: 86400, items: [], maxItems: DEFAULT_MAX_ITEMS, maxFile: MAX_FILE,
        pinBuf: '', busy: false, uploading: false, refreshTimer: null, toastTimer: null,
        pending: {}, pendingAt: {}, deleted: {} };

    /* ---------------- 작은 도구들 ---------------- */
    function $(s) { return document.querySelector(s); }
    function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
    function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
    function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { } }
    function ssGet(k) { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } }
    function ssSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { } }
    function ssDel(k) { try { sessionStorage.removeItem(k); } catch (e) { } }

    function getToken() { return ssGet(TOKEN_KEY) || lsGet(TOKEN_KEY); }
    function setToken(t, persist) {
        if (persist) { lsSet(TOKEN_KEY, t); ssDel(TOKEN_KEY); lsSet(REMEMBER_KEY, '1'); }
        else { ssSet(TOKEN_KEY, t); lsDel(TOKEN_KEY); lsDel(REMEMBER_KEY); }
    }
    function clearToken() { ssDel(TOKEN_KEY); lsDel(TOKEN_KEY); }

    function toast(text, isError) {
        var el = $('#toast');
        el.textContent = text;
        el.className = 'toast on' + (isError ? ' err' : '');
        clearTimeout(state.toastTimer);
        state.toastTimer = setTimeout(function () { el.className = 'toast' + (isError ? ' err' : ''); }, 2400);
    }

    function setLockMsg(text, kind) {
        var el = $('#lockMsg');
        el.className = 'msg' + (kind ? ' ' + kind : '');
        el.textContent = text || '';
    }

    function fmtSize(n) {
        n = Number(n) || 0;
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
        return (n / 1024 / 1024).toFixed(1) + ' MB';
    }

    function fmtDate(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        var p = function (v) { return v < 10 ? '0' + v : String(v); };
        return (d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    function remainText(ms) {
        if (ms <= 0) return '만료됨';
        var m = Math.floor(ms / 60000);
        if (m < 1) return '1분 미만 남음';
        if (m < 60) return m + '분 남음';
        var h = Math.floor(m / 60);
        if (h < 24) return h + '시간 ' + (m % 60) + '분 남음';
        var d = Math.floor(h / 24);
        return d + '일 ' + (h % 24) + '시간 남음';
    }

    function fileIcon(name, mime) {
        var n = String(name || '').toLowerCase();
        var m = String(mime || '').toLowerCase();
        if (m.indexOf('image/') === 0 || /\.(png|jpe?g|gif|webp|heic|svg)$/.test(n)) return '🖼️';
        if (m.indexOf('video/') === 0 || /\.(mp4|mov|webm)$/.test(n)) return '🎬';
        if (m.indexOf('audio/') === 0 || /\.(mp3|m4a|wav)$/.test(n)) return '🎧';
        if (/\.pdf$/.test(n)) return '📕';
        if (/\.(hwp|hwpx|docx?|txt|md)$/.test(n)) return '📄';
        if (/\.(xlsx?|csv)$/.test(n)) return '📊';
        if (/\.(pptx?)$/.test(n)) return '📽️';
        if (/\.(zip|7z|tar|gz)$/.test(n)) return '🗜️';
        return '📎';
    }

    /* ---------------- 방금 보낸 항목 임시 유지 -------------
       Cloudflare KV list() 는 쓰기 직후 최대 60초 늦게 보일 수 있다.
       방금 보낸 항목을 sessionStorage 에 적어 두고, 목록 응답에 아직 없으면 위에 유지한다.
       지운 항목은 deleted 에 적어 두어 목록이 늦게 따라와도 다시 나타나지 않게 한다. */
    function loadPending() {
        var raw = ssGet(PENDING_KEY);
        if (!raw) return;
        try {
            var o = JSON.parse(raw) || {};
            var now = Date.now();
            var p = o.p || {}, a = o.a || {};
            Object.keys(p).forEach(function (id) {
                var it = p[id].item || p[id];
                var at = a[id] || p[id].at || 0;
                if (it && it.id && it.expires > now && now - at < PENDING_KEEP) {
                    state.pending[id] = it;
                    state.pendingAt[id] = at;
                }
            });
            state.deleted = o.d || {};
        } catch (e) { }
    }

    function savePending() {
        try {
            ssSet(PENDING_KEY, JSON.stringify({ p: state.pending, a: state.pendingAt, d: state.deleted }));
        } catch (e) { }
    }

    function addPending(item) {
        if (!item || !item.id) return;
        state.pending[item.id] = item;
        state.pendingAt[item.id] = Date.now();
        delete state.deleted[item.id];
        savePending();
        state.items = [item].concat(state.items.filter(function (x) { return x.id !== item.id; }));
        renderList();
    }

    function mergeItems(fetched) {
        var out = [], seen = {}, now = Date.now();
        (fetched || []).forEach(function (it) {
            if (!it || !it.id) return;
            if (state.pending[it.id]) { delete state.pending[it.id]; delete state.pendingAt[it.id]; }
            if (state.deleted[it.id] || seen[it.id]) return;
            seen[it.id] = 1;
            out.push(it);
        });
        Object.keys(state.pending).forEach(function (id) {
            var it = state.pending[id];
            if (!it || state.deleted[id] || seen[id]) return;
            if (it.expires <= now) { delete state.pending[id]; delete state.pendingAt[id]; return; }
            out.push(it);
        });
        out.sort(function (a, b) { return String(b.created).localeCompare(String(a.created)); });
        savePending();
        return out;
    }

    /* ---------------- Worker 호출 ---------------- */
    async function api(path, opts) {
        opts = opts || {};
        var headers = Object.assign({}, opts.headers || {});
        var t = getToken();
        if (t) headers['X-Drop-Token'] = t;
        var res = await fetch(WORKER_URL + path, Object.assign({ cache: 'no-store' }, opts, { headers: headers }));
        var data = null;
        try { data = await res.json(); } catch (e) { }
        if (res.status === 401) {
            clearToken();
            showLock();
            setLockMsg('다시 PIN을 입력해 주세요', 'busy');
            throw new Error('unauthorized');
        }
        return { res: res, data: data };
    }

    function errorText(data, res) {
        var code = (data && data.error) || '';
        if (code === 'file_too_large') return '한 파일에 15MB까지 보낼 수 있습니다';
        if (code === 'text_too_long') return '메모는 ' + MAX_TEXT + '자까지 보낼 수 있습니다';
        if (code === 'full') return '보관함이 가득 찼습니다. 오래된 항목을 지워 주세요';
        if (code === 'pin_not_configured') return '전송함 서버에 PIN이 아직 설정되지 않았습니다';
        if (code === 'too_many_attempts') return '시도가 너무 많습니다. 10분 뒤에 다시 해 보세요';
        if (code === 'pin_mismatch') return 'PIN이 맞지 않습니다';
        if (res && res.status === 404) return '전송함 서버를 찾지 못했습니다 (아직 배포 전일 수 있습니다)';
        if (res && res.status === 503) return '전송함 서버가 준비되지 않았습니다. 잠시 뒤 다시 시도해 주세요';
        return '요청을 처리하지 못했습니다' + (res ? ' (HTTP ' + res.status + ')' : '');
    }

    /* ---------------- 화면 전환 ---------------- */
    function showLock() {
        $('#appView').hidden = true;
        $('#lockView').hidden = false;
        $('#lockBtn').hidden = true;
        state.pinBuf = '';
        paintDots();
        setPadBusy(false);
        stopTimers();
        document.title = '1초 전송함 · Science Virtual LAB';
    }

    function showApp() {
        $('#lockView').hidden = true;
        $('#appView').hidden = false;
        $('#lockBtn').hidden = false;
        state.pinBuf = '';
        paintDots();
        setLockMsg('');
        setPadBusy(false);
        startTimers();
    }

    function paintDots() {
        var dots = $('#dots').children;
        for (var i = 0; i < dots.length; i++) dots[i].className = i < state.pinBuf.length ? 'on' : '';
    }

    function setPadBusy(on) {
        state.busy = !!on;
        var btns = $('#pad').querySelectorAll('button');
        for (var i = 0; i < btns.length; i++) btns[i].disabled = state.busy;
    }

    function failPin(text) {
        var d = $('#dots');
        d.classList.add('shake');
        setTimeout(function () { d.classList.remove('shake'); }, 380);
        setLockMsg(text);
        state.pinBuf = '';
        paintDots();
        setPadBusy(false);
    }

    async function verifyPin(pin) {
        setPadBusy(true);
        setLockMsg('확인 중…', 'busy');
        try {
            var res = await fetch(WORKER_URL + '/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pin: pin }),
                cache: 'no-store'
            });
            var data = null;
            try { data = await res.json(); } catch (e) { }
            if (res.ok && data && data.ok && data.token) {
                setToken(data.token, $('#rememberChk').checked);
                setPadBusy(false);
                setLockMsg('확인했습니다', 'ok');
                showApp();
                loadItems();
                return;
            }
            if (res.status === 401) { failPin('PIN이 맞지 않습니다'); return; }
            failPin(errorText(data, res));
        } catch (e) {
            failPin('서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.');
        }
    }

    function submitIfFull() {
        if (state.busy) return;
        if (state.pinBuf.length === PIN_LEN) {
            var pin = state.pinBuf;
            setTimeout(function () { verifyPin(pin); }, 100);
        }
    }

    function pushKey(k) {
        if (state.busy) return;
        if (k === 'back') state.pinBuf = state.pinBuf.slice(0, -1);
        else if (k === 'clear') state.pinBuf = '';
        else if (/^[0-9]$/.test(k) && state.pinBuf.length < PIN_LEN) state.pinBuf += k;
        paintDots();
        if (k !== 'back' && k !== 'clear') setLockMsg('');
        submitIfFull();
    }

    function lockNow() {
        clearToken();
        showLock();
        setLockMsg('잠갔습니다', 'ok');
    }

    /* ---------------- 보관함 ---------------- */
    function showBanner(text) {
        $('#bannerText').textContent = text;
        $('#banner').hidden = false;
    }
    function hideBanner() { $('#banner').hidden = true; }

    async function loadItems() {
        try {
            var r = await api('/items');
            if (!r.res.ok) { showBanner(errorText(r.data, r.res)); return; }
            if (r.data) {
                if (Number(r.data.max) > 0) state.maxItems = Number(r.data.max);
                if (r.data.limits && Number(r.data.limits.maxFile) > 0) state.maxFile = Number(r.data.limits.maxFile);
            }
            state.items = mergeItems((r.data && r.data.items) || []);
            hideBanner();
            renderList();
        } catch (e) {
            if (e && e.message === 'unauthorized') return;
            showBanner('전송함 서버에 연결하지 못했습니다. 네트워크를 확인하고 다시 시도해 주세요.');
        }
    }

    function calcUsedBytes(items) {
        var total = 0;
        var enc = (typeof TextEncoder !== 'undefined') ? new TextEncoder() : null;
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!it) continue;
            if (it.kind === 'file') total += Number(it.size) || 0;
            else if (it.text) total += enc ? enc.encode(String(it.text)).length : String(it.text).length * 2;
        }
        return total;
    }

    function fmtCapacity(bytes) {
        bytes = Number(bytes) || 0;
        if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
        return fmtSize(bytes);
    }

    function renderQuota(items) {
        var main = $('#quotaMain');
        var sub = $('#quotaSub');
        var fill = $('#quotaFill');
        if (!main || !sub || !fill) return;
        var used = calcUsedBytes(items);
        var maxItems = state.maxItems || DEFAULT_MAX_ITEMS;
        var remainItems = Math.max(0, maxItems - items.length);
        var kvRemain = Math.max(0, KV_FREE_BYTES - used);
        main.textContent = '사용 중 ' + fmtCapacity(used) + ' · ' + items.length + ' / ' + maxItems + '개 (' + remainItems + '개 남음)';
        sub.textContent = '남은 공간 약 ' + fmtCapacity(kvRemain) + ' (무료 KV 1 GB · 파일 1개 ' + fmtSize(state.maxFile) + '까지)';
        var pct = Math.max(items.length ? 2 : 0, Math.min(100, Math.max((items.length / maxItems) * 100, (used / KV_FREE_BYTES) * 100)));
        fill.style.width = pct.toFixed(1) + '%';
        fill.className = 'quota-fill' + (pct >= 90 ? ' full' : (pct >= 70 ? ' warn' : ''));
    }

    function renderList() {
        var list = $('#list');
        list.textContent = '';
        var items = state.items || [];
        $('#count').textContent = items.length ? '(' + items.length + ')' : '';
        $('#empty').hidden = items.length > 0;
        renderQuota(items);
        for (var i = 0; i < items.length; i++) list.appendChild(buildCard(items[i]));
        tickRemain();
    }

    function buildCard(item) {
        var card = document.createElement('article');
        card.className = 'item';
        card.setAttribute('data-id', item.id);

        var top = document.createElement('div');
        top.className = 'item-top';

        var ic = document.createElement('span');
        ic.className = 'item-ic';
        ic.setAttribute('aria-hidden', 'true');

        var kind = document.createElement('span');
        kind.className = 'item-kind';

        var remain = document.createElement('span');
        remain.className = 'item-remain';
        remain.setAttribute('data-exp', String(item.expires || 0));

        top.appendChild(ic); top.appendChild(kind); top.appendChild(remain);
        card.appendChild(top);

        var body = document.createElement('div');
        body.className = 'item-body';
        var acts = document.createElement('div');
        acts.className = 'item-acts';

        if (item.kind === 'file') {
            ic.textContent = fileIcon(item.name, item.mime);
            kind.textContent = '파일 · ' + fmtDate(item.created);

            var fwrap = document.createElement('div');
            fwrap.className = 'item-file';
            var fn = document.createElement('div');
            fn.className = 'fn';
            var b = document.createElement('b');
            b.textContent = item.name || 'file';
            var sz = document.createElement('span');
            sz.textContent = fmtSize(item.size);
            fn.appendChild(b); fn.appendChild(sz);
            fwrap.appendChild(fn);
            body.appendChild(fwrap);

            var dl = document.createElement('button');
            dl.type = 'button';
            dl.className = 'btn';
            dl.textContent = '⬇ 다운로드';
            dl.addEventListener('click', function () { downloadItem(item, dl); });
            acts.appendChild(dl);
        } else {
            var isUrl = !!item.url;
            ic.textContent = isUrl ? '🔗' : '📝';
            kind.textContent = (isUrl ? '링크' : '메모') + ' · ' + fmtDate(item.created);

            if (isUrl) {
                var a = document.createElement('a');
                a.className = 'item-url';
                a.href = item.url;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.textContent = item.text;
                body.appendChild(a);
            } else {
                var p = document.createElement('p');
                p.className = 'item-text';
                p.textContent = item.text || '';
                body.appendChild(p);
            }

            var copy = document.createElement('button');
            copy.type = 'button';
            copy.className = 'btn';
            copy.textContent = '📋 복사';
            copy.addEventListener('click', function () { copyText(item.text || '', copy); });
            acts.appendChild(copy);

            if (isUrl) {
                var open = document.createElement('a');
                open.className = 'btn';
                open.href = item.url;
                open.target = '_blank';
                open.rel = 'noopener noreferrer';
                open.textContent = '↗ 열기';
                acts.appendChild(open);
            }
        }

        card.appendChild(body);

        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn danger del';
        del.textContent = '🗑 삭제';
        del.addEventListener('click', function () { askDelete(item, del); });
        acts.appendChild(del);
        card.appendChild(acts);
        return card;
    }

    function tickRemain() {
        var spans = document.querySelectorAll('[data-exp]');
        for (var i = 0; i < spans.length; i++) {
            var exp = Number(spans[i].getAttribute('data-exp')) || 0;
            spans[i].textContent = remainText(exp - Date.now());
        }
    }

    /* ---------------- 복사 / 다운로드 / 삭제 ---------------- */
    function copyText(text, btn) {
        var done = function () {
            var old = btn.textContent;
            btn.textContent = '✓ 복사됨';
            toast('복사했어요 📋');
            setTimeout(function () { btn.textContent = old; }, 1600);
        };
        var fallback = function () {
            try {
                var ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.position = 'fixed';
                ta.style.left = '-9999px';
                ta.style.top = '0';
                document.body.appendChild(ta);
                ta.select();
                ta.setSelectionRange(0, ta.value.length);
                var ok = document.execCommand('copy');
                document.body.removeChild(ta);
                if (ok) done();
                else toast('복사하지 못했습니다. 길게 눌러 직접 복사해 주세요', true);
            } catch (e) {
                toast('복사하지 못했습니다. 길게 눌러 직접 복사해 주세요', true);
            }
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(fallback);
        } else fallback();
    }

    async function downloadItem(item, btn) {
        var old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '받는 중…';
        try {
            var t = getToken();
            var res = await fetch(WORKER_URL + '/items/' + item.id + '/file', {
                headers: t ? { 'X-Drop-Token': t } : {},
                cache: 'no-store'
            });
            if (!res.ok) {
                if (res.status === 401) { clearToken(); showLock(); setLockMsg('다시 PIN을 입력해 주세요', 'busy'); return; }
                toast(res.status === 404 || res.status === 410 ? '이미 만료되었거나 삭제된 파일입니다' : '내려받지 못했습니다 (HTTP ' + res.status + ')', true);
                return;
            }
            var blob = await res.blob();
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = item.name || 'file';
            a.rel = 'noopener';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 8000);
            toast('내려받았어요 ⬇');
        } catch (e) {
            toast('내려받지 못했습니다. 네트워크를 확인해 주세요', true);
        } finally {
            btn.disabled = false;
            btn.textContent = old;
        }
    }

    function askDelete(item, btn) {
        if (btn.getAttribute('data-armed') === '1') {
            doDelete(item, btn);
            return;
        }
        btn.setAttribute('data-armed', '1');
        btn.textContent = '삭제할까요?';
        setTimeout(function () {
            if (!btn.isConnected) return;
            btn.removeAttribute('data-armed');
            btn.textContent = '🗑 삭제';
        }, 3200);
    }

    async function doDelete(item, btn) {
        btn.disabled = true;
        btn.textContent = '지우는 중…';
        try {
            var r = await api('/items/' + item.id, { method: 'DELETE' });
            if (!r.res.ok) { toast(errorText(r.data, r.res), true); btn.disabled = false; btn.textContent = '🗑 삭제'; return; }
            delete state.pending[item.id];
            delete state.pendingAt[item.id];
            state.deleted[item.id] = 1;
            savePending();
            state.items = state.items.filter(function (x) { return x.id !== item.id; });
            renderList();
            toast('지웠어요');
        } catch (e) {
            if (e && e.message === 'unauthorized') return;
            toast('지우지 못했습니다. 네트워크를 확인해 주세요', true);
            btn.disabled = false;
            btn.textContent = '🗑 삭제';
        }
    }

    /* ---------------- 보내기 ---------------- */
    function updateHint() {
        var n = ($('#textInput').value || '').length;
        $('#textHint').textContent = n + ' / ' + MAX_TEXT;
    }

    async function sendText() {
        if (state.busy) return;
        var input = $('#textInput');
        var text = (input.value || '').trim();
        if (!text) { toast('보낼 링크나 메모를 먼저 적어 주세요'); input.focus(); return; }
        var btn = $('#sendBtn');
        state.busy = true;
        btn.disabled = true;
        btn.textContent = '보내는 중…';
        try {
            var r = await api('/items', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: text, ttl: state.ttl })
            });
            if (!r.res.ok) { toast(errorText(r.data, r.res), true); return; }
            input.value = '';
            updateHint();
            addPending(r.data.item);
            hideBanner();
            toast('전송했어요 ⚡');
        } catch (e) {
            if (!(e && e.message === 'unauthorized')) toast('보내지 못했습니다. 네트워크를 확인해 주세요', true);
        } finally {
            state.busy = false;
            btn.disabled = false;
            btn.textContent = '⚡ 전송';
        }
    }

    function showProgress(pct, text) {
        $('#progress').hidden = false;
        $('#bar').style.width = Math.max(0, Math.min(100, pct)) + '%';
        $('#progressText').textContent = text;
    }
    function hideProgress() { $('#progress').hidden = true; $('#bar').style.width = '0%'; }

    function uploadOne(file, index, total) {
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            xhr.open('POST', WORKER_URL + '/items');
            var t = getToken();
            if (t) xhr.setRequestHeader('X-Drop-Token', t);
            xhr.responseType = 'text';
            xhr.upload.onprogress = function (e) {
                if (!e.lengthComputable) return;
                var part = (index + e.loaded / e.total) / total;
                showProgress(Math.round(part * 100), (index + 1) + '/' + total + ' · ' + Math.round(part * 100) + '%');
            };
            xhr.onload = function () {
                var data = null;
                try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { }
                if (xhr.status >= 200 && xhr.status < 300 && data && data.ok) { resolve(data.item); return; }
                if (xhr.status === 401) {
                    clearToken();
                    showLock();
                    setLockMsg('다시 PIN을 입력해 주세요', 'busy');
                    reject(new Error('unauthorized'));
                    return;
                }
                var err = new Error('upload_failed');
                err.userMessage = errorText(data, { status: xhr.status });
                reject(err);
            };
            xhr.onerror = function () {
                var err = new Error('network');
                err.userMessage = '업로드하지 못했습니다. 네트워크를 확인해 주세요';
                reject(err);
            };
            var fd = new FormData();
            fd.append('file', file);
            fd.append('ttl', String(state.ttl));
            xhr.send(fd);
        });
    }

    async function handleFiles(fileList) {
        var files = Array.prototype.slice.call(fileList || []);
        if (!files.length || state.uploading) return;
        var big = [];
        files = files.filter(function (f) {
            if (f.size > MAX_FILE) { big.push(f.name); return false; }
            if (!f.size) return false;
            return true;
        });
        if (big.length) toast(big[0] + ' — 한 파일 15MB까지 보낼 수 있어요', true);
        if (!files.length) return;

        state.uploading = true;
        showProgress(0, '0%');
        var sent = 0;
        var uploaded = [];
        for (var i = 0; i < files.length; i++) {
            try {
                var item = await uploadOne(files[i], i, files.length);
                uploaded.push(item);
                sent++;
            } catch (e) {
                if (e && e.message === 'unauthorized') break;
                toast((e && e.userMessage) || '업로드하지 못했습니다', true);
            }
        }
        state.uploading = false;
        hideProgress();
        $('#fileInput').value = '';
        for (var k = 0; k < uploaded.length; k++) addPending(uploaded[k]);
        if (sent) {
            toast(sent === 1 ? '파일을 보냈어요 📎' : '파일 ' + sent + '개를 보냈어요 📎');
            loadItems();
        }
    }

    /* ---------------- 타이머 ---------------- */
    function startTimers() {
        stopTimers();
        state.refreshTimer = setInterval(function () {
            if (document.visibilityState !== 'visible') return;
            if (state.uploading || state.busy) return;
            if (!getToken()) return;
            loadItems();
        }, 20000);
    }
    function stopTimers() {
        if (state.refreshTimer) { clearInterval(state.refreshTimer); state.refreshTimer = null; }
    }

    /* ---------------- 테마 ---------------- */
    function applyTheme(mode) {
        document.documentElement.setAttribute('data-theme', mode === 'dark' ? 'dark' : 'light');
        $('#themeIcon').textContent = mode === 'dark' ? '☀️' : '🌙';
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', mode === 'dark' ? '#0f1418' : '#f4f7f6');
    }
    function initTheme() {
        var saved = lsGet(THEME_KEY);
        var mode = saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
        applyTheme(mode);
        return mode;
    }

    /* 업무 탭에서 방금 PIN을 풀고 들어왔으면, 같은 탭 안에서 한 번만 조용히 확인한다.
       업무 탭과 전송함 PIN이 같으면 PIN을 다시 묻지 않고, 다르면 조용히 잠금 화면을 보여 준다.
       (실패 기록이 쌓이지 않도록 탭마다 한 번만 시도한다) */
    async function tryWorkTabPin() {
        var pin = ssGet('svl_tt_pin');
        if (!pin || ssGet('svl_work_unlocked') !== '1') { showLock(); return; }
        if (ssGet('svl_drop_silent')) { showLock(); return; }
        ssSet('svl_drop_silent', '1');
        try {
            var res = await fetch(WORKER_URL + '/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pin: pin }),
                cache: 'no-store'
            });
            var data = null;
            try { data = await res.json(); } catch (e) { }
            if (res.ok && data && data.token) {
                setToken(data.token, false);
                showApp();
                loadItems();
                return;
            }
        } catch (e) { }
        showLock();
    }

    /* ---------------- 시작 ---------------- */
    function boot() {
        initTheme();

        /* 보관 기간 */
        var savedTtl = Number(lsGet(TTL_KEY));
        if ([3600, 86400, 604800].indexOf(savedTtl) >= 0) state.ttl = savedTtl;
        var chips = $('#ttlChips').querySelectorAll('.chip');
        for (var i = 0; i < chips.length; i++) {
            (function (chip) {
                var on = Number(chip.getAttribute('data-ttl')) === state.ttl;
                chip.className = 'chip' + (on ? ' on' : '');
                chip.setAttribute('aria-checked', on ? 'true' : 'false');
                chip.addEventListener('click', function () {
                    state.ttl = Number(chip.getAttribute('data-ttl')) || 86400;
                    lsSet(TTL_KEY, String(state.ttl));
                    var all = $('#ttlChips').querySelectorAll('.chip');
                    for (var j = 0; j < all.length; j++) {
                        var isOn = all[j] === chip;
                        all[j].className = 'chip' + (isOn ? ' on' : '');
                        all[j].setAttribute('aria-checked', isOn ? 'true' : 'false');
                    }
                });
            })(chips[i]);
        }

        /* 잠금 패드 */
        $('#pad').addEventListener('click', function (e) {
            var b = e.target.closest('button[data-k]');
            if (!b) return;
            pushKey(b.getAttribute('data-k'));
        });
        document.addEventListener('keydown', function (e) {
            if ($('#lockView').hidden) return;
            if (/^[0-9]$/.test(e.key)) { pushKey(e.key); e.preventDefault(); }
            else if (e.key === 'Backspace') { pushKey('back'); e.preventDefault(); }
            else if (e.key === 'Escape') { pushKey('clear'); }
        });

        $('#rememberChk').checked = lsGet(REMEMBER_KEY) === '1';

        /* 본문 */
        $('#lockBtn').addEventListener('click', lockNow);
        $('#themeBtn').addEventListener('click', function () {
            var now = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
            applyTheme(now);
            lsSet(THEME_KEY, now);
        });

        $('#sendBtn').addEventListener('click', sendText);
        $('#textInput').addEventListener('input', updateHint);
        $('#textInput').addEventListener('keydown', function (e) {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); sendText(); }
        });
        updateHint();

        $('#pasteBtn').addEventListener('click', async function () {
            var input = $('#textInput');
            try {
                var t = await navigator.clipboard.readText();
                if (!t) { toast('클립보드가 비어 있습니다'); input.focus(); return; }
                var s = input.selectionStart == null ? input.value.length : input.selectionStart;
                var e = input.selectionEnd == null ? input.value.length : input.selectionEnd;
                input.value = input.value.slice(0, s) + t + input.value.slice(e);
                input.selectionStart = input.selectionEnd = s + t.length;
                input.focus();
                updateHint();
            } catch (err) {
                input.focus();
                toast('Ctrl+V(길게 눌러 붙여넣기)로 넣어 주세요');
            }
        });

        var dz = $('#dropZone');
        var fi = $('#fileInput');
        dz.addEventListener('click', function () { fi.click(); });
        dz.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); }
        });
        ['dragenter', 'dragover'].forEach(function (ev) {
            dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.add('over'); });
        });
        ['dragleave', 'dragend'].forEach(function (ev) {
            dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.remove('over'); });
        });
        dz.addEventListener('drop', function (e) {
            e.preventDefault();
            e.stopPropagation();
            dz.classList.remove('over');
            if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
        });
        /* 페이지 바깥으로 파일을 떨어뜨려 브라우저가 그 파일을 열어 버리는 일 방지 */
        window.addEventListener('dragover', function (e) { e.preventDefault(); });
        window.addEventListener('drop', function (e) { e.preventDefault(); });
        fi.addEventListener('change', function () { handleFiles(fi.files); });

        $('#refreshBtn').addEventListener('click', function () {
            hideBanner();
            loadItems();
        });
        $('#retryBtn').addEventListener('click', function () { hideBanner(); loadItems(); });

        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && getToken() && !$('#appView').hidden) loadItems();
        });
        setInterval(tickRemain, 30000);

        /* 이미 인증한 기기면 바로 연다 */
        loadPending();
        if (getToken()) {
            showApp();
            loadItems();
        } else {
            tryWorkTabPin();
        }

        /* 홈 화면에 추가(PWA) — 앱 셸만 캐시하고 서버 응답은 캐시하지 않는다 */
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js').catch(function () { });
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
