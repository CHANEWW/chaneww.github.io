/* ============================================================================
   Science Virtual LAB — 「그림 비밀번호 쪽지함」 Worker
   ----------------------------------------------------------------------------
   그림 비밀번호 쪽지함의 서버 쪽입니다.
     · class/picture_note.html  — 무계정 그림 비밀번호 쪽지함(학습지 제출)
     · /quiz/* 경로는 2026-12-08에 화면(class/photo_quiz.html)을 삭제한 뒤로 쓰지 않는
       레거시입니다. 배포본에는 남아 있지만 쪽지함 동작과는 무관합니다.

   ■ 구성
     · Cloudflare Workers + Durable Objects (SQLite 저장소, 무료 플랜 호환)
         - 방 하나 = Durable Object 하나 (idFromName('note:CODE') / 'quiz:CODE')
         - 제출·응답처럼 「동시에 쓰고 곧바로 읽어야 하는」 자료는 DO(SQLite)에 둔다.
     · KV 네임스페이스 BOX_KV — 학습지·퀴즈의 「정의(문항)」를 보관한다.
         - 정의는 선생님이 한 번 쓰고 학생 30명이 함께 읽는 자료라 KV가 알맞다.
         - 실시간 집계(제출 현황·정답률)는 KV 전파 지연(최대 60초) 때문에 DO가 맡는다.
     · 교사 PIN은 Secret(TEACHER_PIN)에서만 검증한다. HTML/JS에는 PIN 평문이 없다.
       인증 성공 시 SHA-256(PIN) 토큰을 돌려주고, 이후 교사용 요청은 그 토큰으로 확인한다.

   ■ 바인딩
       BOX_KV   KV namespace   (예: svl-picture-box-kv)
       ROOMS    Durable Object class_name = BoxRoom
     Secret
       TEACHER_PIN = 교사용 4자리 PIN   (없으면 /auth 는 항상 401)
       ALLOW_ORIGIN (선택) = https://chaneww.github.io
     migration: [[migrations]] tag="v1" new_sqlite_classes=["BoxRoom"]

   ■ 엔드포인트
     GET  /ping                                  상태
     POST /auth                {pin}             교사 PIN 검증 → {token}
     POST /room                {pin,code,room}   학습지(방) 정의 저장 (KV)
     GET  /room?code=                            학생용 학습지 정의
     POST /note/join           {code,no,symbols} 그림 비밀번호 확인/최초 등록
     POST /note/submit         {code,no,symbols,answers}
     GET  /note/mine?code=&no=&symbols=          내가 낸 답 보기
     GET  /note/state?code=&token=               교사: 제출 현황
     POST /note/reset          {token,code,no}   교사: 그림 비밀번호 초기화
     POST /note/open           {token,code,open} 교사: 방 열기/닫기
     POST /quiz/create         {pin,code,quiz}   퀴즈 정의 저장 (KV, 정답 포함)
     GET  /quiz/get?code=                        학생용 퀴즈(정답 제외)
     POST /quiz/submit         {code,no,name,answers,pid}
     GET  /quiz/stats?code=&token=               교사: 참여·문항별 정답률·점수표
     POST /quiz/open           {token,code,open} 교사: 응답 받기/닫기
   ========================================================================== */

const SERVICE = 'svl-picture-box';
const VERSION = 1;

const MAX_BODY = 120 * 1024;
const MAX_QUESTIONS = 30;
const MAX_TEXT = 400;
const MAX_ANSWER = 1200;
const MAX_STUDENTS = 60;
const MAX_RESPONSES = 200;
const ROOM_TTL = 60 * 60 * 24 * 30;      // KV: 30일
const ROOM_RE = /^[A-HJ-NP-Z2-9]{4,10}$/;

const CORS_BASE = {
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,X-Pin',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store'
};

function cors(env) {
    const allow = (env && env.ALLOW_ORIGIN) || 'https://chaneww.github.io';
    return Object.assign({ 'Access-Control-Allow-Origin': allow, 'Vary': 'Origin' }, CORS_BASE);
}
function json(env, data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(env))
    });
}
function bad(env, msg, status) { return json(env, { ok: false, error: msg || 'bad_request' }, status || 400); }

async function sha256hex(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
/* 교사 토큰 — PIN에서 유도한 값. 저장소에 남기지 않고 매번 다시 계산해 비교한다. */
async function teacherToken(pin) { return sha256hex('svl-picture-box:teacher:' + String(pin || '')); }
async function pinOk(env, pin) {
    const real = env && env.TEACHER_PIN;
    if (!real || !pin) return false;
    return String(pin) === String(real);
}
async function tokenOk(env, token) {
    if (!env || !env.TEACHER_PIN || !token) return false;
    return String(token) === await teacherToken(env.TEACHER_PIN);
}
function pinFrom(req, url, body) {
    const h = req.headers.get('X-Pin');
    if (h) return h;
    if (body && body.pin) return body.pin;
    return url.searchParams.get('pin') || '';
}
function tokenFrom(req, url, body) {
    if (body && body.token) return body.token;
    return url.searchParams.get('token') || '';
}
function codeOk(code) { return ROOM_RE.test(String(code || '').toUpperCase()); }
function clean(s, max) { return String(s == null ? '' : s).replace(/\r/g, '').slice(0, max || MAX_TEXT); }

async function readBody(req) {
    const len = Number(req.headers.get('content-length') || 0);
    if (len > MAX_BODY) throw new Error('too_large');
    const txt = await req.text();
    if (txt.length > MAX_BODY) throw new Error('too_large');
    if (!txt) return {};
    try { return JSON.parse(txt); } catch (e) { throw new Error('bad_json'); }
}

/* 문항 정규화 — 두 도구가 같은 모양을 쓴다 */
function normQuestion(q, i) {
    const type = (q && q.type) || 'text';
    const out = {
        id: clean((q && q.id) || ('q' + (i + 1)), 24),
        type: ['text', 'long', 'check', 'choice', 'ox', 'short'].indexOf(type) >= 0 ? type : 'text',
        q: clean(q && q.q, MAX_TEXT),
        hint: clean(q && q.hint, 160)
    };
    if (out.type === 'check' || out.type === 'choice') {
        out.options = (Array.isArray(q.options) ? q.options : []).slice(0, 8).map(o => clean(o, 120)).filter(Boolean);
        if (!out.options.length) out.options = ['예', '아니요'];
        if (out.type === 'choice') {
            const a = Number(q.answer);
            out.answer = (a >= 0 && a < out.options.length) ? a : 0;
        }
    }
    if (out.type === 'ox') out.answer = (q && q.answer === 'x') ? 'x' : 'o';
    if (out.type === 'short' || out.type === 'ox') {
        out.explain = clean(q && q.explain, 240);
        if (out.type === 'short') out.answerText = clean(q && (q.answerText != null ? q.answerText : q.answer), 120);
    }
    return out;
}

/* 퀴즈 문항 — 정답을 포함한다(KV에만 저장, 학생에게는 벗겨서 준다) */
function normQuizQuestion(q, i) {
    const type = (q && q.type) || 'choice';
    const out = {
        id: clean((q && q.id) || ('q' + (i + 1)), 24),
        type: ['choice', 'ox', 'short'].indexOf(type) >= 0 ? type : 'choice',
        q: clean(q && q.q, MAX_TEXT),
        explain: clean(q && q.explain, 300)
    };
    if (out.type === 'choice') {
        out.options = (Array.isArray(q.options) ? q.options : []).slice(0, 5).map(o => clean(o, 160));
        while (out.options.length < 2) out.options.push('보기 ' + (out.options.length + 1));
        const a = Number(q.answer);
        out.answer = (a >= 0 && a < out.options.length) ? a : 0;
    } else if (out.type === 'ox') {
        out.answer = (q && (q.answer === 'x' || q.answer === false)) ? 'x' : 'o';
    } else {
        out.answerText = clean(q && (q.answerText != null ? q.answerText : q.answer), 120);
    }
    return out;
}
function publicQuiz(quiz) {
    return {
        title: quiz.title, subject: quiz.subject, intro: quiz.intro,
        questions: (quiz.questions || []).map(q => {
            const o = { id: q.id, type: q.type, q: q.q };
            if (q.options) o.options = q.options;
            return o;
        })
    };
}
function normAnswerText(s) {
    return String(s == null ? '' : s).toLowerCase()
        .replace(/[\s.,!?~'"“”‘’·:;()\[\]{}<>-]/g, '')
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
}

/* ----------------------------------------------------------------------------
   Worker 본체
   -------------------------------------------------------------------------- */
export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });

        try {
            if (path === '/' || path === '/ping') {
                return json(env, {
                    ok: true, service: SERVICE, version: VERSION, time: new Date().toISOString(),
                    bindings: { kv: !!env.BOX_KV, rooms: !!env.ROOMS, pin: !!env.TEACHER_PIN }
                });
            }

            /* ---------- 인증 ---------- */
            if (path === '/auth' && request.method === 'POST') {
                const body = await readBody(request);
                if (!(await pinOk(env, body.pin || pinFrom(request, url, body)))) return bad(env, 'wrong_pin', 401);
                return json(env, { ok: true, token: await teacherToken(env.TEACHER_PIN), service: SERVICE });
            }

            /* ---------- 4번: 학습지(방) 정의 ---------- */
            if (path === '/room' && request.method === 'POST') {
                const body = await readBody(request);
                if (!(await tokenOk(env, tokenFrom(request, url, body))) && !(await pinOk(env, pinFrom(request, url, body)))) return bad(env, 'wrong_pin', 401);
                if (!env.BOX_KV) return bad(env, 'no_kv', 503);
                const code = String(body.code || '').toUpperCase();
                if (!codeOk(code)) return bad(env, 'bad_code');
                const r = body.room || {};
                const count = Math.max(1, Math.min(MAX_STUDENTS, Number(r.count) || 30));
                const room = {
                    code,
                    name: clean(r.name, 40) || '우리 반',
                    title: clean(r.title, 80) || '오늘의 학습지',
                    intro: clean(r.intro, 300),
                    count,
                    questions: (Array.isArray(r.questions) ? r.questions : []).slice(0, MAX_QUESTIONS).map(normQuestion),
                    updatedAt: Date.now()
                };
                await env.BOX_KV.put('room:' + code, JSON.stringify(room), { expirationTtl: ROOM_TTL });
                return json(env, { ok: true, code, room });
            }
            if (path === '/room' && request.method === 'GET') {
                const code = String(url.searchParams.get('code') || '').toUpperCase();
                if (!codeOk(code)) return bad(env, 'bad_code');
                if (!env.BOX_KV) return bad(env, 'no_kv', 503);
                const raw = await env.BOX_KV.get('room:' + code);
                if (!raw) return json(env, { ok: false, error: 'not_found' }, 404);
                return json(env, { ok: true, code, room: JSON.parse(raw) });
            }

            /* ---------- 8번: 퀴즈 정의 ---------- */
            if (path === '/quiz/create' && request.method === 'POST') {
                const body = await readBody(request);
                if (!(await tokenOk(env, tokenFrom(request, url, body))) && !(await pinOk(env, pinFrom(request, url, body)))) return bad(env, 'wrong_pin', 401);
                if (!env.BOX_KV) return bad(env, 'no_kv', 503);
                const code = String(body.code || '').toUpperCase();
                if (!codeOk(code)) return bad(env, 'bad_code');
                const q0 = body.quiz || {};
                const questions = (Array.isArray(q0.questions) ? q0.questions : []).slice(0, MAX_QUESTIONS)
                    .map(normQuizQuestion).filter(q => q.q);
                if (!questions.length) return bad(env, 'no_questions');
                const quiz = {
                    code,
                    title: clean(q0.title, 80) || '오늘의 복습 퀴즈',
                    subject: clean(q0.subject, 60),
                    intro: clean(q0.intro, 200),
                    questions,
                    createdAt: Date.now()
                };
                await env.BOX_KV.put('quiz:' + code, JSON.stringify(quiz), { expirationTtl: ROOM_TTL });
                return json(env, { ok: true, code, count: questions.length });
            }
            if (path === '/quiz/get' && request.method === 'GET') {
                const code = String(url.searchParams.get('code') || '').toUpperCase();
                if (!codeOk(code)) return bad(env, 'bad_code');
                if (!env.BOX_KV) return bad(env, 'no_kv', 503);
                const raw = await env.BOX_KV.get('quiz:' + code);
                if (!raw) return json(env, { ok: false, error: 'not_found' }, 404);
                const quiz = JSON.parse(raw);
                return json(env, { ok: true, code, quiz: publicQuiz(quiz) });
            }

            /* ---------- DO 로 넘기는 나머지 ---------- */
            if (!env.ROOMS) return bad(env, 'no_do', 503);

            const doCall = async (name, payload) => {
                const stub = env.ROOMS.get(env.ROOMS.idFromName(name));
                const res = await stub.fetch('https://room.internal/state', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                return { status: res.status, data: await res.json().catch(() => ({ ok: false, error: 'bad_do_response' })) };
            };
            const pass = async (name, payload) => {
                const r = await doCall(name, payload);
                return json(env, r.data, r.status);
            };

            /* ----- 4번 쪽지함 ----- */
            if (path === '/note/join' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('note:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'join' }, b));
            }
            if (path === '/note/submit' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('note:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'submit' }, b));
            }
            if (path === '/note/mine' && request.method === 'GET') {
                return pass('note:' + String(url.searchParams.get('code') || '').toUpperCase(), {
                    op: 'mine', code: url.searchParams.get('code'), no: url.searchParams.get('no'),
                    symbols: String(url.searchParams.get('symbols') || '').split('.').map(Number)
                });
            }
            if (path === '/note/state' && request.method === 'GET') {
                const b = { op: 'state', code: url.searchParams.get('code'), token: tokenFrom(request, url), pin: pinFrom(request, url) };
                return pass('note:' + String(b.code || '').toUpperCase(), b);
            }
            if (path === '/note/reset' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('note:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'reset' }, b));
            }
            if (path === '/note/open' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('note:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'open' }, b));
            }
            if (path === '/note/wipe' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('note:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'wipe' }, b));
            }

            /* ----- 8번 QR 퀴즈 ----- */
            if (path === '/quiz/submit' && request.method === 'POST') {
                const b = await readBody(request);
                const code = String(b.code || '').toUpperCase();
                if (!env.BOX_KV) return bad(env, 'no_kv', 503);
                const raw = await env.BOX_KV.get('quiz:' + code);
                if (!raw) return json(env, { ok: false, error: 'not_found' }, 404);
                return pass('quiz:' + code, Object.assign({ op: 'quizSubmit' }, b, { quizRaw: raw }));
            }
            if (path === '/quiz/stats' && request.method === 'GET') {
                const b = {
                    op: 'stats', code: url.searchParams.get('code'),
                    token: tokenFrom(request, url), pin: pinFrom(request, url)
                };
                return pass('quiz:' + String(b.code || '').toUpperCase(), b);
            }
            if (path === '/quiz/open' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('quiz:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'open' }, b));
            }
            if (path === '/quiz/wipe' && request.method === 'POST') {
                const b = await readBody(request);
                return pass('quiz:' + String(b.code || '').toUpperCase(), Object.assign({ op: 'wipe' }, b));
            }

            return bad(env, 'not_found', 404);
        } catch (e) {
            const m = (e && e.message) || 'error';
            return bad(env, m, m === 'too_large' ? 413 : 500);
        }
    }
};

/* ============================================================================
   BoxRoom — 쪽지함·퀴즈 방 하나를 맡는 Durable Object (SQLite 저장소)
   ----------------------------------------------------------------------------
   저장 키
     pw:<no>        그림 비밀번호 해시          {h, at}
     sub:<no>       학습지 제출                 {answers, at, rev}
     meta:open      방 응답 받기 여부           '1' | '0'
     resp:<pid>     퀴즈 응답                   {no, name, answers, score, total, at}
   ========================================================================== */
export class BoxRoom {
    constructor(state, env) {
        this.state = state;
        this.env = env;
        this.storage = state.storage;
    }

    async fetch(request) {
        let b;
        try { b = await request.json(); } catch (e) { return this.out({ ok: false, error: 'bad_json' }, 400); }
        const op = b && b.op;
        const code = String((b && b.code) || '').toUpperCase();
        if (!codeOk(code)) return this.out({ ok: false, error: 'bad_code' }, 400);

        /* 교사 전용 op 는 토큰을 먼저 확인한다 */
        const teacherOps = ['state', 'reset', 'open', 'stats', 'wipe'];
        if (teacherOps.indexOf(op) >= 0 && !(await tokenOk(this.env, b.token || b.pin))) {
            return this.out({ ok: false, error: 'wrong_pin' }, 401);
        }

        try {
            switch (op) {
                case 'join': return this.out(await this.join(code, b));
                case 'submit': return this.out(await this.submitNote(code, b));
                case 'mine': return this.out(await this.mine(code, b));
                case 'state': return this.out(await this.noteState(code));
                case 'reset': return this.out(await this.resetPw(code, b));
                case 'open':
                    await this.storage.put('meta:open', b.open === false ? '0' : '1');
                    return this.out({ ok: true, open: b.open !== false });
                case 'wipe': return this.out(await this.wipe(b));
                case 'quizSubmit': return this.out(await this.quizSubmit(code, b));
                case 'stats': return this.out(await this.quizStats(code));
                default: return this.out({ ok: false, error: 'bad_op' }, 400);
            }
        } catch (e) {
            return this.out({ ok: false, error: (e && e.message) || 'do_error' }, 500);
        }
    }

    out(data, status) {
        return new Response(JSON.stringify(data), {
            status: status || 200,
            headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(this.env))
        });
    }

    async openFlag() {
        const v = await this.storage.get('meta:open');
        return v === undefined ? '1' : v;
    }

    /* ---------------- 그림 비밀번호 ---------------- */
    async pwHash(code, no, symbols) {
        return sha256hex('svl-note:' + code + ':' + no + ':' + symbols.join('.'));
    }
    checkSymbols(symbols) {
        if (!Array.isArray(symbols) || symbols.length !== 3) return false;
        return symbols.every(n => Number.isInteger(n) && n >= 0 && n < 24);
    }
    checkNo(no) {
        const n = Number(no);
        return Number.isInteger(n) && n >= 1 && n <= MAX_STUDENTS ? n : 0;
    }

    async join(code, b) {
        const no = this.checkNo(b.no);
        if (!no) return { ok: false, error: 'bad_no' };
        if (!this.checkSymbols(b.symbols)) return { ok: false, error: 'bad_symbols' };
        const key = 'pw:' + no;
        const saved = await this.storage.get(key);
        const submitted = !!(await this.storage.get('sub:' + no));
        if (!saved) {
            await this.storage.put(key, { h: await this.pwHash(code, no, b.symbols), at: Date.now() });
            return { ok: true, first: true, submitted };
        }
        const h = await this.pwHash(code, no, b.symbols);
        if (saved.h !== h) return { ok: false, error: 'wrong_password' };
        return { ok: true, first: false, submitted };
    }

    async submitNote(code, b) {
        const no = this.checkNo(b.no);
        if (!no) return { ok: false, error: 'bad_no' };
        if (!this.checkSymbols(b.symbols)) return { ok: false, error: 'bad_symbols' };
        const saved = await this.storage.get('pw:' + no);
        if (!saved) return { ok: false, error: 'join_first' };
        if (saved.h !== await this.pwHash(code, no, b.symbols)) return { ok: false, error: 'wrong_password' };
        if (await this.openFlag() === '0') return { ok: false, error: 'closed' };

        const answers = Array.isArray(b.answers) ? b.answers.slice(0, MAX_QUESTIONS).map(a => {
            const one = { id: clean(a && a.id, 24) };
            if (Array.isArray(a && a.value)) one.value = a.value.slice(0, 12).map(v => clean(v, 120));
            else one.value = clean(a && a.value, MAX_ANSWER);
            return one;
        }) : [];
        const prev = await this.storage.get('sub:' + no);
        const rec = { answers, at: Date.now(), rev: ((prev && prev.rev) || 0) + 1 };
        await this.storage.put('sub:' + no, rec);
        return { ok: true, at: rec.at, rev: rec.rev };
    }

    async mine(code, b) {
        const no = this.checkNo(b.no);
        if (!no) return { ok: false, error: 'bad_no' };
        const saved = await this.storage.get('pw:' + no);
        if (!saved) return { ok: false, error: 'join_first' };
        if (saved.h !== await this.pwHash(code, no, (b.symbols || []).map(Number))) return { ok: false, error: 'wrong_password' };
        const sub = await this.storage.get('sub:' + no);
        return { ok: true, answers: sub ? sub.answers : null, at: sub ? sub.at : null, rev: sub ? sub.rev : 0 };
    }

    async noteState(code) {
        const subs = await this.storage.list({ prefix: 'sub:' });
        const pws = await this.storage.list({ prefix: 'pw:' });
        const rows = {};
        for (const [k, v] of subs) rows[k.slice(4)] = v;
        const hasPw = {};
        for (const [k] of pws) hasPw[k.slice(3)] = 1;
        return {
            ok: true, code, open: (await this.openFlag()) !== '0',
            submitted: Object.keys(rows).length,
            students: Object.keys(hasPw).map(Number).sort((a, b) => a - b).map(no => ({
                no, hasPw: true, submittedAt: rows[no] ? rows[no].at : null
            })),
            notes: Object.keys(rows).sort((a, b) => a - b).map(no => ({
                no: Number(no), at: rows[no].at, rev: rows[no].rev, answers: rows[no].answers
            }))
        };
    }

    async resetPw(code, b) {
        const no = this.checkNo(b.no);
        if (!no) return { ok: false, error: 'bad_no' };
        await this.storage.delete('pw:' + no);
        if (b.alsoAnswers) await this.storage.delete('sub:' + no);
        return { ok: true, no };
    }

    async wipe(b) {
        const keep = b.keepPw !== false;
        const list = await this.storage.list();
        const del = [];
        for (const [k] of list) {
            if (k.startsWith('pw:') && keep) continue;
            del.push(k);
        }
        if (del.length) await this.storage.delete(del);
        return { ok: true, wiped: del.length };
    }

    /* ---------------- QR 퀴즈 ---------------- */
    async quizSubmit(code, b) {
        if (await this.openFlag() === '0') return { ok: false, error: 'closed' };
        let quiz;
        try { quiz = JSON.parse(b.quizRaw || '{}'); } catch (e) { quiz = {}; }
        const questions = quiz.questions || [];
        if (!questions.length) return { ok: false, error: 'not_found' };

        const no = Math.max(0, Math.min(MAX_STUDENTS, Number(b.no) || 0));
        const name = clean(b.name, 24) || (no ? no + '번' : '학생');
        const pid = clean(b.pid, 40) || (no ? 'n' + no : 'x' + Math.random().toString(36).slice(2, 10));
        const given = {};
        (Array.isArray(b.answers) ? b.answers : []).forEach(a => {
            if (a && a.id) given[String(a.id)] = a.value;
        });

        let score = 0;
        const results = questions.map((q, i) => {
            const val = given[q.id];
            let ok = false;
            if (q.type === 'choice') ok = Number(val) === Number(q.answer);
            else if (q.type === 'ox') ok = String(val) === String(q.answer);
            else ok = normAnswerText(val) !== '' && normAnswerText(val) === normAnswerText(q.answerText);
            if (ok) score++;
            return { id: q.id, i, ok, answer: q.answer, answerText: q.answerText, explain: q.explain || '' };
        });
        const total = questions.length;
        const rec = { no, name, score, total, answers: given, correct: results.map(r => r.ok), at: Date.now() };
        const existing = await this.storage.list({ prefix: 'resp:' });
        if (existing.size >= MAX_RESPONSES && !existing.has('resp:' + pid)) return { ok: false, error: 'full' };
        await this.storage.put('resp:' + pid, rec);
        return { ok: true, score, total, results, name };
    }

    async quizStats(code) {
        const list = await this.storage.list({ prefix: 'resp:' });
        const rows = [];
        for (const [, v] of list) rows.push(v);
        rows.sort((a, b) => (b.score - a.score) || (a.at - b.at));
        /* 문항별 정답률 — 제출할 때 함께 저장한 correct 배열(문항 순서의 true/false)로 센다 */
        const per = {};
        rows.forEach(r => (r.correct || []).forEach((ok, i) => {
            per[i] = per[i] || { i, correct: 0, total: 0 };
            per[i].total++;
            if (ok) per[i].correct++;
        }));
        const avg = rows.length ? Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length * 10) / 10 : 0;
        return {
            ok: true, code, count: rows.length, avg,
            perQuestion: Object.keys(per).sort((a, b) => a - b).map(k => per[k]),
            rows: rows.map(r => ({ no: r.no, name: r.name, score: r.score, total: r.total, at: r.at, correct: r.correct || [] }))
        };
    }
}
