/* ============================================================================
   Science Virtual LAB — 「과학 용어 빙고」 실시간 방 Worker
   ----------------------------------------------------------------------------
   교실 도구 class/science_bingo.html 의 서버 쪽입니다.
   선생님이 방을 열면 6자리 코드가 생기고, 학생은 코드나 QR로 들어와
   서버가 무작위로 나눠 준 4×4 빙고판(16칸)에 용어를 채웁니다.
   선생님이 용어를 부르면 학생이 그 칸을 찍고, 가로·세로·대각선 빙고 줄 수가
   서버에서 계산되어 순위표가 실시간으로 갱신됩니다.

   ■ 구성
     · Cloudflare Workers + Durable Objects(SQLite 저장소, 무료 플랜 호환)
       - 방 하나 = Durable Object 하나 (idFromName(6자리 코드))
     · WebSocket Hibernation API — 소켓이 기다리는 동안 과금 시간이 흐르지 않음

   ■ 바인딩 (Settings → Bindings)
       ROOMS  Durable Object  class_name = ScienceBingoRoom
     환경 변수(선택)
       ALLOW_ORIGIN = https://chaneww.github.io (기본값과 같음)

   ■ 배포 (wrangler.toml 예시)
     ---------------------------------------------------------------
     name = "svl-science-bingo"
     main = "science_bingo_worker.js"
     compatibility_date = "2026-11-01"

     [durable_objects]
     bindings = [{ name = "ROOMS", class_name = "ScienceBingoRoom" }]

     [[migrations]]
     tag = "v1"
     new_sqlite_classes = ["ScienceBingoRoom"]

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler deploy
     → https://svl-science-bingo.<계정>.workers.dev
     확인: curl https://svl-science-bingo.<계정>.workers.dev/health

   ■ 엔드포인트
     GET  /  ·  GET /health          { ok, service, version, board, server }
     GET  /room/{CODE}/status        { ok, opened, players, locked, ended, unit }
     WS   /room/{CODE}/ws?role=host|guest&cid=..&sid=..&token=..&pin=..

   ■ 메시지 규약 (JSON, 1개 16KB까지)
     교사 → 서버  open / draw / show / reveal / reset / reshuffle / lock / kick / wipe / ping
     학생 → 서버  mark / ping
     서버 → 접속  hello / state(방 스냅샷) / res(요청 결과) / celebrate / denied / pong

   ■ 개인정보
     · 학생은 실명 대신 별명·번호를 쓰도록 화면에서 안내합니다.
     · 교사 PIN은 SHA-256 해시(pin + ':' + 방 코드)로만 저장하고, 화면·저장소 어디에도
       평문으로 남기지 않습니다.
     · 방 데이터는 마지막 손길에서 36시간이 지나면 스스로 비웁니다.
   ========================================================================== */

const SERVICE = 'svl-science-bingo';
const VERSION = 1;

const MAX_TERMS = 120;          // 방 하나에 담을 수 있는 용어 수
const MIN_TERMS = 16;           // 4×4 한 판에 필요한 최소 용어
const MAX_PLAYERS = 60;
const MAX_MSG = 16 * 1024;
const MAX_NICK = 16;
const MAX_TERM = 40;
const MAX_HINT = 90;
const RATE_N = 60, RATE_MS = 10000;   // 소켓당 10초에 60개까지
const KEEP_MS = 36 * 60 * 60 * 1000;  // 마지막 손길에서 36시간 지난 방은 비운다
const BOARD_N = 16;

const MODES = ['call', 'hint'];       // call=용어 호출, hint=힌트 퀴즈
const RULES = ['called', 'free'];     // called=불린 용어만, free=자유 마킹

/* 4×4 빙고 줄 — 가로 4 · 세로 4 · 대각선 2 */
const LINES = [
    ['r0', [0, 1, 2, 3]], ['r1', [4, 5, 6, 7]], ['r2', [8, 9, 10, 11]], ['r3', [12, 13, 14, 15]],
    ['c0', [0, 4, 8, 12]], ['c1', [1, 5, 9, 13]], ['c2', [2, 6, 10, 14]], ['c3', [3, 7, 11, 15]],
    ['d0', [0, 5, 10, 15]], ['d1', [3, 6, 9, 12]]
];

const CORS_BASE = {
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store'
};

function cors(env) {
    const allow = (env && env.ALLOW_ORIGIN) || 'https://chaneww.github.io';
    return Object.assign({ 'Access-Control-Allow-Origin': allow, 'Vary': 'Origin' }, CORS_BASE);
}

function json(obj, status, env) {
    return new Response(JSON.stringify(obj), {
        status: status || 200,
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(env))
    });
}

function clip(v, n) {
    if (typeof v !== 'string') return '';
    const s = v.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n) : s;
}

function oneOf(v, list, dflt) {
    return list.indexOf(v) >= 0 ? v : dflt;
}

function uid(prefix) {
    return (prefix || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function roomCode(pathname) {
    const m = /^\/room\/([A-Z0-9]{4,12})(?:\/(?:ws|status))?\/?$/.exec(pathname);
    return m ? m[1] : '';
}

async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/* 학생이 보내는 별명 — 링크·연락처가 섞이면 익명으로 돌린다 */
function safeNick(v) {
    const s = clip(v, MAX_NICK);
    if (!s) return '';
    if (/(https?:|www\.|@[A-Za-z0-9]|01[016789][-\s]?\d{3,4})/i.test(s)) return '';
    return s;
}

function marksArray(s) {
    const out = new Array(BOARD_N).fill(0);
    try {
        const a = JSON.parse(s || '[]');
        if (Array.isArray(a)) for (let i = 0; i < BOARD_N; i++) out[i] = a[i] ? 1 : 0;
    } catch (e) {}
    return out;
}

function boardArray(s) {
    try {
        const a = JSON.parse(s || '[]');
        return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, BOARD_N) : [];
    } catch (e) { return []; }
}

function lineKeys(marks) {
    const out = [];
    for (const [key, cells] of LINES) {
        if (cells.every(i => marks[i])) out.push(key);
    }
    return out;
}

/* ========================================================================== */
export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });

        if (url.pathname === '/' || url.pathname === '/health') {
            return json({
                ok: true,
                service: SERVICE,
                version: VERSION,
                board: { size: 4, cells: BOARD_N, lines: LINES.length },
                modes: MODES,
                rules: RULES,
                time: new Date().toISOString()
            }, 200, env);
        }

        const code = roomCode(url.pathname);
        if (!code) return json({ ok: false, error: 'not_found' }, 404, env);

        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));

        if (url.pathname.endsWith('/ws')) {
            if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
                return json({ ok: false, error: 'expected_websocket' }, 426, env);
            }
            return stub.fetch(request);
        }

        return stub.fetch(new Request('https://room.local/status?code=' + encodeURIComponent(code), { headers: request.headers }));
    }
};

/* ========================================================================== */
export class ScienceBingoRoom {
    constructor(ctx, env) {
        this.ctx = ctx;
        this.env = env;
        this.sql = ctx.storage.sql;
        this.ready = false;
    }

    /* --------------------------------------------------------------- 표 준비 */
    ensure() {
        if (this.ready) return;
        const q = this.sql;
        q.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`);
        q.exec(`CREATE TABLE IF NOT EXISTS terms (
            id TEXT PRIMARY KEY, seq INTEGER, term TEXT, hint TEXT)`);
        q.exec(`CREATE TABLE IF NOT EXISTS players (
            cid TEXT PRIMARY KEY, sid TEXT, nick TEXT, board TEXT, marks TEXT,
            bingos INTEGER, bingo_ts INTEGER, joined INTEGER, kicked INTEGER, seen INTEGER)`);
        q.exec(`CREATE INDEX IF NOT EXISTS terms_seq ON terms (seq)`);
        q.exec(`CREATE INDEX IF NOT EXISTS players_joined ON players (joined)`);
        if (!q.exec(`SELECT v FROM meta WHERE k='code'`).toArray().length) {
            const now = Date.now();
            this.setMeta('code', '');
            this.setMeta('unit', '');
            this.setMeta('unitName', '');
            this.setMeta('mode', 'call');
            this.setMeta('rule', 'called');
            this.setMeta('locked', '0');
            this.setMeta('ended', '0');
            this.setMeta('called', '');
            this.setMeta('cur', '');
            this.setMeta('showTerm', '0');
            this.setMeta('showHint', '0');
            this.setMeta('hostToken', '');
            this.setMeta('pinHash', '');
            this.setMeta('created', String(now));
            this.setMeta('touched', String(now));
            this.setMeta('rev', '1');
        }
        this.ready = true;
    }

    meta(k, dflt) {
        const r = this.sql.exec(`SELECT v FROM meta WHERE k=?`, k).toArray();
        return r.length ? r[0].v : (dflt == null ? '' : dflt);
    }
    setMeta(k, v) {
        this.sql.exec(`INSERT INTO meta (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, String(v));
    }
    rev() { return parseInt(this.meta('rev', '1'), 10) || 1; }
    touch() {
        this.setMeta('touched', String(Date.now()));
        this.setMeta('rev', String(this.rev() + 1));
        this.armAlarm();
    }
    armAlarm() {
        try { this.ctx.storage.setAlarm(Date.now() + KEEP_MS); } catch (e) {}
    }

    /* --------------------------------------------------------------- 데이터 */
    termsAll() {
        return this.sql.exec(`SELECT id, seq, term, hint FROM terms ORDER BY seq ASC`).toArray();
    }
    termMap() {
        const map = {};
        for (const t of this.termsAll()) map[t.id] = t;
        return map;
    }
    calledIds() {
        const s = this.meta('called', '');
        return s ? s.split(',').filter(Boolean) : [];
    }
    playersAll() {
        return this.sql.exec(`SELECT * FROM players ORDER BY joined ASC`).toArray();
    }
    playerOf(cid) {
        const r = this.sql.exec(`SELECT * FROM players WHERE cid=?`, cid).toArray();
        return r.length ? r[0] : null;
    }

    /* 무작위 4×4 빙고판 — 용어 16개를 중복 없이 섞어 배정한다 */
    makeBoard() {
        const ids = this.termsAll().map(t => t.id);
        for (let i = ids.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
        }
        return ids.slice(0, BOARD_N);
    }

    rankList(meCid) {
        const rows = this.playersAll().filter(p => !p.kicked);
        const arr = rows.map(p => ({
            cid: p.cid,
            nick: p.nick || '',
            bingos: p.bingos || 0,
            ts: p.bingo_ts || 0,
            me: !!(meCid && p.cid === meCid)
        }));
        arr.sort((a, b) => (b.bingos - a.bingos) || ((a.ts || 9e15) - (b.ts || 9e15)) ||
            String(a.cid).localeCompare(String(b.cid)));
        let rank = 0, prev = null;
        arr.forEach((x, i) => {
            const key = x.bingos;
            if (prev === null || key !== prev) { rank = i + 1; prev = key; }
            x.rank = rank;
        });
        return arr;
    }

    /* --------------------------------------------------------------- 스냅샷 */
    snapshot(isHost, cid) {
        const terms = this.termsAll();
        const map = {};
        for (const t of terms) map[t.id] = t;
        const called = this.calledIds();
        const curId = this.meta('cur', '');
        const cur = map[curId] || null;
        const showTerm = this.meta('showTerm', '0') === '1';
        const showHint = this.meta('showHint', '0') === '1';
        const mode = oneOf(this.meta('mode', 'call'), MODES, 'call');
        const rule = oneOf(this.meta('rule', 'called'), RULES, 'called');

        const curOut = cur ? {
            id: cur.id,
            term: showTerm ? cur.term : '',
            hint: showHint ? cur.hint : '',
            showTerm: showTerm,
            showHint: showHint,
            hidden: !showTerm
        } : null;

        const rank = this.rankList(cid);
        const players = this.playersAll().filter(p => !p.kicked);

        const room = {
            code: this.meta('code'),
            unit: this.meta('unit'),
            unitName: this.meta('unitName'),
            mode: mode,
            rule: rule,
            locked: this.meta('locked', '0') === '1',
            ended: this.meta('ended', '0') === '1',
            rev: this.rev(),
            cur: curOut,
            /* 학생에게는 부른 용어의 '번호'만 보낸다 — 힌트 모드에서 정답이 새지 않도록 */
            called: isHost
                ? called.map(id => (map[id] ? { id: id, term: map[id].term, hint: map[id].hint } : null)).filter(Boolean)
                : called.slice(),
            count: players.length,
            rank: rank.filter(x => x.bingos > 0).slice(0, isHost ? 40 : 8),
            me: null,
            board: null
        };

        if (isHost) {
            room.terms = terms.map(t => ({
                id: t.id, term: t.term, hint: t.hint,
                called: called.indexOf(t.id) >= 0,
                cur: t.id === curId
            }));
            room.players = rank.map(x => {
                const p = this.playerOf(x.cid) || {};
                return {
                    cid: x.cid, nick: x.nick, bingos: x.bingos, rank: x.rank,
                    ts: x.ts, marks: marksArray(p.marks || '[]'),
                    board: boardArray(p.board || '[]'), seen: p.seen || 0
                };
            });
            room.mine = { nick: (this.playerOf(cid) || {}).nick || '' };
        } else if (cid) {
            const p = this.playerOf(cid);
            if (p) {
                const board = boardArray(p.board);
                const marks = marksArray(p.marks);
                const cells = [];
                for (let i = 0; i < BOARD_N; i++) {
                    const t = map[board[i]] || null;
                    cells.push({
                        i: i,
                        id: board[i] || '',
                        term: t ? t.term : '',
                        hint: t ? t.hint : '',
                        marked: !!marks[i],
                        called: !!(board[i] && called.indexOf(board[i]) >= 0)
                    });
                }
                const my = this.rankList(cid).filter(x => x.cid === cid)[0] || null;
                room.board = {
                    cells: cells,
                    marks: marks,
                    lines: lineKeys(marks),
                    bingos: p.bingos || 0
                };
                room.me = {
                    cid: cid,
                    nick: p.nick || '',
                    bingos: p.bingos || 0,
                    rank: my ? my.rank : 0,
                    total: rank.length
                };
            }
        }

        return room;
    }

    att(ws) {
        try { return ws.deserializeAttachment() || null; } catch (e) {
            try { return ws._att || null; } catch (e2) { return null; }
        }
    }
    setAtt(ws, a) { try { ws.serializeAttachment(a); } catch (e) { ws._att = a; } }

    /* ---------------------------------------------------------------- HTTP */
    async fetch(request) {
        this.ensure();
        const url = new URL(request.url);
        if (url.pathname.endsWith('/ws')) return this.openSocket(request, url);

        const players = this.playersAll().filter(p => !p.kicked);
        const terms = this.sql.exec(`SELECT COUNT(*) AS n FROM terms`).toArray();
        return json({
            ok: true,
            room: url.searchParams.get('code') || this.meta('code'),
            opened: (terms.length ? terms[0].n : 0) > 0,
            terms: terms.length ? terms[0].n : 0,
            players: players.length,
            locked: this.meta('locked', '0') === '1',
            ended: this.meta('ended', '0') === '1',
            unit: this.meta('unit'),
            unitName: this.meta('unitName'),
            rev: this.rev(),
            service: SERVICE
        }, 200, this.env);
    }

    /* ----------------------------------------------------------- WebSocket */
    async openSocket(request, url) {
        this.ensure();
        const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
        const token = clip(url.searchParams.get('token') || '', 64);
        const cid = clip(url.searchParams.get('cid') || '', 48) || uid('u_');
        const sid = clip(url.searchParams.get('sid') || '', 48) || uid('s_');
        const code = clip(url.searchParams.get('code') || url.pathname.split('/')[2] || '', 12);

        if (!this.meta('code') && code) this.setMeta('code', code);

        const hasTerms = this.termsAll().length > 0;
        let isHost = false;

        if (role === 'host') {
            const saved = this.meta('hostToken');
            if (saved && token && saved === token) isHost = true;
            /* 아직 방을 열지 않았거나(용어 없음) 토큰이 맞으면 교사로 붙는다.
               처음 여는 방은 open 메시지에서 PIN·용어를 받아 확정된다. */
            if (!hasTerms) isHost = true;
            if (!isHost) return new Response('forbidden: host token mismatch', { status: 403, headers: cors(this.env) });
        } else {
            if (this.meta('ended', '0') === '1') return new Response('room closed', { status: 410, headers: cors(this.env) });
            if (this.meta('locked', '0') === '1') {
                const p = this.playerOf(cid);
                if (!p) return new Response('room locked', { status: 403, headers: cors(this.env) });
            }
            if (!hasTerms) return new Response('room not open', { status: 404, headers: cors(this.env) });
            const n = this.playersAll().filter(x => !x.kicked).length;
            const p = this.playerOf(cid);
            if (!p && n >= MAX_PLAYERS) return new Response('room full', { status: 429, headers: cors(this.env) });
        }

        const tag = (role === 'host' ? 'h:' : 's:') + sid;
        for (const old of this.ctx.getWebSockets(tag)) {
            try { old.close(4002, 'replaced'); } catch (e) {}
        }

        const pair = new WebSocketPair();
        const client = pair[0], server = pair[1];
        this.ctx.acceptWebSocket(server, [tag]);
        const a = {
            role: role === 'host' ? 'host' : 'guest',
            host: isHost,
            cid: cid,
            n: 0,
            w: Date.now()
        };
        this.setAtt(server, a);

        /* 학생은 들어오는 순간 자기 빙고판을 받는다 */
        if (a.role === 'guest' && cid && hasTerms) this.ensurePlayer(cid, sid, '');

        this.send(server, { t: 'hello', role: a.role, host: a.host, code: this.meta('code'), hasPin: !!this.meta('pinHash') });
        this.send(server, { t: 'state', room: this.snapshot(isHost, cid) });
        return new Response(null, { status: 101, webSocket: client });
    }

    ensurePlayer(cid, sid, nick) {
        const p = this.playerOf(cid);
        if (p) {
            this.sql.exec(`UPDATE players SET seen=? WHERE cid=?`, Date.now(), cid);
            if (nick && nick !== p.nick) this.sql.exec(`UPDATE players SET nick=? WHERE cid=?`, nick, cid);
            return this.playerOf(cid);
        }
        const board = this.makeBoard();
        const now = Date.now();
        this.sql.exec(`INSERT INTO players (cid, sid, nick, board, marks, bingos, bingo_ts, joined, kicked, seen)
                       VALUES (?,?,?,?,?,?,?,?,?,?)`,
            cid, sid || '', nick || '', JSON.stringify(board), JSON.stringify(new Array(BOARD_N).fill(0)),
            0, 0, now, 0, now);
        this.touch();
        return this.playerOf(cid);
    }

    /* ------------------------------------------------------------- 도우미 */
    send(ws, obj) {
        try { ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) {}
    }
    pushState() {
        for (const ws of this.ctx.getWebSockets()) {
            const a = this.att(ws) || { role: 'guest', cid: '', host: false };
            const isHost = a.role === 'host' && a.host;
            this.send(ws, { t: 'state', room: this.snapshot(isHost, a.cid) });
        }
    }
    broadcast(obj) {
        for (const ws of this.ctx.getWebSockets()) this.send(ws, obj);
    }
    deny(ws, why) { this.send(ws, { t: 'denied', why: why || 'role' }); }
    rateOk(ws, a) {
        const now = Date.now();
        if (!a.w || now - a.w > RATE_MS) { a.w = now; a.n = 0; }
        a.n = (a.n || 0) + 1;
        this.setAtt(ws, a);
        return a.n <= RATE_N;
    }
    hostOnly(ws, a) { return a.role === 'host' && a.host === true; }

    /* ------------------------------------------------------------- 메시지 */
    async webSocketMessage(ws, message) {
        this.ensure();
        const raw = typeof message === 'string' ? message : '';
        if (!raw || raw.length > MAX_MSG) return;

        const a = this.att(ws) || { role: 'guest', cid: '', host: false, n: 0 };
        if (!this.rateOk(ws, a)) { this.send(ws, { t: 'denied', why: 'rate' }); return; }

        let m;
        try { m = JSON.parse(raw); } catch (e) { return; }
        if (!m || typeof m.t !== 'string') return;

        switch (m.t) {
            case 'ping': return this.send(ws, { t: 'pong', now: Date.now() });

            case 'open': return this.opOpen(ws, a, m);

            case 'join': {
                if (a.role !== 'guest') return;
                const nick = safeNick(m.nick);
                this.ensurePlayer(a.cid, '', nick);
                this.touch();
                this.send(ws, { t: 'res', op: 'join', ok: true });
                return this.pushState();
            }

            case 'mark': {
                if (a.role !== 'guest') return this.deny(ws, 'guest');
                return this.opMark(ws, a, m);
            }

            case 'draw': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opDraw(ws, m);
            case 'show': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opShow(ws, m);
            case 'reveal': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opReveal(ws);
            case 'reset': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opReset(ws);
            case 'reshuffle': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opReshuffle(ws);
            case 'lock': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opLock(ws, m);
            case 'kick': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opKick(ws, m);
            case 'wipe': if (!this.hostOnly(ws, a)) return this.deny(ws); return this.opWipe(ws);
            default: return;
        }
    }

    /* ------------------------------------------------------------ 방 열기 */
    async opOpen(ws, a, m) {
        const code = this.meta('code');
        const token = clip(m.token || '', 64);
        const pin = clip(m.pin || '', 4);
        const hasTerms = this.termsAll().length > 0;

        if (!hasTerms) {
            const raw = Array.isArray(m.terms) ? m.terms : [];
            const seen = {};
            const list = [];
            for (const item of raw) {
                const term = clip(item && item.term, MAX_TERM);
                if (!term || seen[term]) continue;
                seen[term] = 1;
                list.push({ term: term, hint: clip(item && item.hint, MAX_HINT) });
                if (list.length >= MAX_TERMS) break;
            }
            if (list.length < MIN_TERMS) {
                this.send(ws, { t: 'res', op: 'open', ok: false, error: 'few_terms', need: MIN_TERMS });
                return;
            }
            if (pin && !/^\d{4}$/.test(pin)) {
                this.send(ws, { t: 'res', op: 'open', ok: false, error: 'pin_format' });
                return;
            }
            let seq = 0;
            for (const item of list) {
                this.sql.exec(`INSERT INTO terms (id, seq, term, hint) VALUES (?,?,?,?)`,
                    't' + (++seq), seq, item.term, item.hint);
            }
            this.setMeta('unit', clip(m.unit || '', 40));
            this.setMeta('unitName', clip(m.unitName || '', 60));
            this.setMeta('mode', oneOf(m.mode, MODES, 'call'));
            this.setMeta('rule', oneOf(m.rule, RULES, 'called'));
            this.setMeta('hostToken', token);
            this.setMeta('pinHash', pin ? await sha256(pin + ':' + code) : '');
            this.setMeta('ended', '0');
            this.setMeta('locked', '0');
            this.touch();
            a.role = 'host'; a.host = true;
            this.setAtt(ws, a);
            this.send(ws, { t: 'res', op: 'open', ok: true, opened: true, code: code });
            this.send(ws, { t: 'state', room: this.snapshot(true, a.cid) });
            return;
        }

        /* 이미 열린 방 — 토큰이나 PIN이 맞아야 교사 자격을 준다 */
        const saved = this.meta('hostToken');
        const hash = this.meta('pinHash');
        let ok = !!(saved && token && saved === token);
        if (!ok && pin && hash) ok = hash === await sha256(pin + ':' + code);
        if (!ok) {
            this.send(ws, { t: 'res', op: 'open', ok: false, error: hash ? 'pin' : 'auth' });
            return;
        }
        a.role = 'host'; a.host = true;
        this.setAtt(ws, a);
        this.send(ws, { t: 'res', op: 'open', ok: true, opened: false, code: code });
        this.send(ws, { t: 'state', room: this.snapshot(true, a.cid) });
    }

    /* ------------------------------------------------------------ 용어 뽑기 */
    opDraw(ws, m) {
        const terms = this.termsAll();
        if (!terms.length) { this.send(ws, { t: 'res', op: 'draw', ok: false, error: 'no_terms' }); return; }
        const called = this.calledIds();
        let target = null;
        if (m.id) {
            target = terms.filter(t => t.id === m.id)[0] || null;
        } else {
            const pool = terms.filter(t => called.indexOf(t.id) < 0);
            if (!pool.length) {
                this.send(ws, { t: 'res', op: 'draw', ok: false, error: 'all_called' });
                return;
            }
            target = pool[Math.floor(Math.random() * pool.length)];
        }
        if (!target) { this.send(ws, { t: 'res', op: 'draw', ok: false, error: 'unknown' }); return; }

        if (called.indexOf(target.id) < 0) called.push(target.id);
        const mode = this.meta('mode', 'call');
        this.setMeta('called', called.join(','));
        this.setMeta('cur', target.id);
        if (mode === 'hint') { this.setMeta('showTerm', '0'); this.setMeta('showHint', '1'); }
        else { this.setMeta('showTerm', '1'); this.setMeta('showHint', '0'); }
        this.touch();
        this.send(ws, {
            t: 'res', op: 'draw', ok: true,
            id: target.id, term: target.term, hint: target.hint, mode: mode
        });
        this.pushState();
    }

    /* 💡 힌트만 / 🎯 용어 보기 — 같은 용어를 두 방식으로 보여 준다 */
    opShow(ws, m) {
        const cur = this.meta('cur', '');
        if (!cur) { this.send(ws, { t: 'res', op: 'show', ok: false, error: 'no_cur' }); return; }
        const which = m.show === 'hint' ? 'hint' : (m.show === 'term' ? 'term' : '');
        if (!which) { this.send(ws, { t: 'res', op: 'show', ok: false, error: 'bad' }); return; }
        if (which === 'hint') { this.setMeta('showTerm', '0'); this.setMeta('showHint', '1'); }
        else { this.setMeta('showTerm', '1'); this.setMeta('showHint', '0'); }
        this.touch();
        this.send(ws, { t: 'res', op: 'show', ok: true, show: which });
        this.pushState();
    }

    /* 힌트 퀴즈 모드에서 정답 공개 */
    opReveal(ws) {
        if (!this.meta('cur', '')) { this.send(ws, { t: 'res', op: 'reveal', ok: false, error: 'no_cur' }); return; }
        this.setMeta('showTerm', '1');
        this.setMeta('showHint', '1');
        this.touch();
        this.send(ws, { t: 'res', op: 'reveal', ok: true });
        this.pushState();
    }

    /* ------------------------------------------------------------ 학생 마킹 */
    opMark(ws, a, m) {
        const p = this.playerOf(a.cid);
        if (!p) { this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'noplayer' }); return; }
        if (p.kicked) { this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'kicked' }); return; }
        if (this.meta('ended', '0') === '1') { this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'ended' }); return; }

        const i = parseInt(m.i, 10);
        if (!(i >= 0 && i < BOARD_N)) { this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'bad_cell' }); return; }

        const board = boardArray(p.board);
        const termId = board[i] || '';
        const called = this.calledIds();
        const rule = this.meta('rule', 'called');
        const showTerm = this.meta('showTerm', '0') === '1';

        if (!termId) { this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'empty_cell' }); return; }
        if (rule === 'called') {
            if (called.indexOf(termId) < 0) {
                this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'not_called', i: i });
                return;
            }
            if (!showTerm) {
                this.send(ws, { t: 'res', op: 'mark', ok: false, error: 'not_revealed', i: i });
                return;
            }
        }

        const marks = marksArray(p.marks);
        const want = m.on === false ? 0 : (m.on === true ? 1 : (marks[i] ? 0 : 1));
        marks[i] = want;

        const lines = lineKeys(marks);
        const prev = p.bingos || 0;
        const bingos = lines.length;
        let ts = p.bingo_ts || 0;
        if (bingos > prev) ts = Date.now();
        if (bingos === 0) ts = 0;

        this.sql.exec(`UPDATE players SET marks=?, bingos=?, bingo_ts=?, seen=? WHERE cid=?`,
            JSON.stringify(marks), bingos, ts, Date.now(), a.cid);
        this.touch();

        this.send(ws, {
            t: 'res', op: 'mark', ok: true, i: i, marked: !!want,
            bingos: bingos, lines: lines
        });

        if (bingos > prev) {
            const term = this.termMap()[termId];
            this.broadcast({
                t: 'celebrate',
                cid: a.cid,
                nick: p.nick || '',
                bingos: bingos,
                added: bingos - prev,
                term: term ? term.term : '',
                at: ts
            });
        }
        this.pushState();
    }

    /* ------------------------------------------------------------ 방 관리 */
    opReset(ws) {
        this.sql.exec(`UPDATE players SET marks=?, bingos=0, bingo_ts=0`,
            JSON.stringify(new Array(BOARD_N).fill(0)));
        this.setMeta('called', '');
        this.setMeta('cur', '');
        this.setMeta('showTerm', '0');
        this.setMeta('showHint', '0');
        this.touch();
        this.send(ws, { t: 'res', op: 'reset', ok: true });
        this.pushState();
    }

    opReshuffle(ws) {
        const rows = this.playersAll();
        for (const p of rows) {
            this.sql.exec(`UPDATE players SET board=?, marks=?, bingos=0, bingo_ts=0 WHERE cid=?`,
                JSON.stringify(this.makeBoard()), JSON.stringify(new Array(BOARD_N).fill(0)), p.cid);
        }
        this.setMeta('called', '');
        this.setMeta('cur', '');
        this.setMeta('showTerm', '0');
        this.setMeta('showHint', '0');
        this.touch();
        this.send(ws, { t: 'res', op: 'reshuffle', ok: true });
        this.pushState();
    }

    opLock(ws, m) {
        const on = m.on === true || m.on === 'true' || m.locked === true;
        this.setMeta('locked', on ? '1' : '0');
        this.touch();
        this.send(ws, { t: 'res', op: 'lock', ok: true, locked: on });
        this.pushState();
    }

    opKick(ws, m) {
        const cid = clip(m.cid || '', 48);
        const p = this.playerOf(cid);
        if (!p) { this.send(ws, { t: 'res', op: 'kick', ok: false, error: 'noplayer' }); return; }
        this.sql.exec(`UPDATE players SET kicked=1 WHERE cid=?`, cid);
        for (const sock of this.ctx.getWebSockets()) {
            const a = this.att(sock);
            if (a && a.cid === cid && a.role === 'guest') {
                this.send(sock, { t: 'denied', why: 'kicked' });
                try { sock.close(4003, 'kicked'); } catch (e) {}
            }
        }
        this.touch();
        this.send(ws, { t: 'res', op: 'kick', ok: true });
        this.pushState();
    }

    /* 방 닫고 비우기 — 테스트 방 정리용 */
    opWipe(ws) {
        this.sql.exec(`DELETE FROM players`);
        this.sql.exec(`DELETE FROM terms`);
        this.setMeta('called', '');
        this.setMeta('cur', '');
        this.setMeta('showTerm', '0');
        this.setMeta('showHint', '0');
        this.setMeta('ended', '1');
        this.setMeta('locked', '0');
        this.setMeta('unit', '');
        this.setMeta('unitName', '');
        this.touch();
        this.send(ws, { t: 'res', op: 'wipe', ok: true });
        this.broadcast({ t: 'state', room: { ended: true, code: this.meta('code'), wipe: true } });
    }

    async webSocketClose(ws) {
        try { ws.close(1000, 'closed'); } catch (e) {}
    }
    async webSocketError(ws) {
        try { ws.close(1011, 'error'); } catch (e) {}
    }

    /* 오래 손대지 않은 방은 스스로 비운다 */
    async alarm() {
        this.ensure();
        const touched = parseInt(this.meta('touched', '0'), 10) || 0;
        if (Date.now() - touched > KEEP_MS) {
            this.sql.exec(`DELETE FROM players`);
            this.sql.exec(`DELETE FROM terms`);
            this.setMeta('called', '');
            this.setMeta('cur', '');
            this.setMeta('ended', '1');
        } else {
            this.armAlarm();
        }
    }
}
