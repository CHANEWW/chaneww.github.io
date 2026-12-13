/* ============================================================================
   Science Virtual LAB — 「피클로드 (Picklaude)」 Worker (svl-pickle-desk)
   ----------------------------------------------------------------------------
   운영자 · 블루젤리 · 레드젤리 · 클로드 · 구름젤리 · 찰떡젤리가 함께 쓰는 작업 창구
   (chaneww.github.io/desk/)의 서버입니다. 화면이 적은 작업과 공유 대화방 글을
   KV에 저장하고, 각 피클·클로드(에이전트)가 HTTP로 읽어 처리한 뒤 다시 적습니다.

   ■ 구성
     · Cloudflare Workers (모듈 형식) + Workers KV
     · 인증: X-Desk-Pin 헤더(= env.DESK_PIN Secret) 또는
             Authorization: Bearer <env.AGENT_TOKEN 또는 DESK_PIN>
     · PIN 값은 이 파일 어디에도 적지 않습니다. 오직 Secret 으로만 넣습니다.

   ■ 꼭 필요한 바인딩 (Settings → Variables and Secrets / Bindings)
       DESK_KV   : KV Namespace 바인딩 (작업 "tasks" · 대화방 "chat" 키)
       DESK_PIN  : Secret — 화면 잠금 해제용 PIN (레드젤리가 직접 등록)
     선택:
       AGENT_TOKEN : Secret — 피클 에이전트 전용 토큰(없으면 DESK_PIN 으로도 인증)
       ALLOW_ORIGIN: 화면 주소를 바꿀 때 (기본 https://chaneww.github.io)

   ■ wrangler.toml 예시
     ---------------------------------------------------------------
     name = "svl-pickle-desk"
     main = "pickle_desk_worker.js"
     compatibility_date = "2026-11-01"

     [[kv_namespaces]]
     binding = "DESK_KV"
     id = "<KV 네임스페이스 id>"

     [observability]
     enabled = true
     ---------------------------------------------------------------
     npx wrangler kv namespace create DESK_KV     # 나온 id 를 위에 적기
     npx wrangler secret put DESK_PIN             # PIN 입력(화면에 남기지 않음)
     npx wrangler secret put AGENT_TOKEN          # (선택)
     npx wrangler deploy
     → https://svl-pickle-desk.<계정>.workers.dev

   ■ 배포 확인
     curl https://svl-pickle-desk.<계정>.workers.dev/ping
       → {"ok":true,"service":"svl-pickle-desk"}

   ■ 엔드포인트
     GET    /ping                 인증 없음 · 상태 확인
     GET    /pulse                인증 없음 · 새 작업/멘션 유무만 (개수·ID·해시, 내용 없음)
                                  ?target=blue|red|claude|cloud|ricecake (생략 시 전체)
                                  → pending·blocked·failed·stale(30분+ 미진전) 개수,
                                    latest_task_id·pending_ids_hash·stale_ids_hash,
                                    latest_mention_id·unacked_mentions(내 마지막 글 이후 멘션 수)
                                  · target 을 주면 그 피클의 최근 접속 시각을 KV
                                    "pulse_seen_map" 에 적는다(생존 표시). 응답 형식은 그대로.
                                  · 화면(desk/app.js)의 요약 바 조회는 &ui=1 을 붙여 오므로
                                    기록에서 빠진다 — 화면을 열어 둔 것만으로 초록불이 되지 않게.
     POST   /auth                 { pin } → { ok:true } (틀리면 401 invalid_pin)
     GET    /tasks                ?target=all|blue|red|claude|cloud|ricecake
                                  &status=all|pending|running|blocked|done|failed (각 항목에 stale 표시)
                                  &limit=1..500 (기본 200) · 최신순
                                  → { ok:true, tasks:[...], total, agent_pulse:{ blue:"ISO", ... } }
                                    (agent_pulse = 각 피클이 마지막으로 /pulse 를 부른 시각,
                                     없으면 키가 없다. 화면은 이걸로 초록/노랑/회색불을 그린다.)
     POST   /tasks                { target:"blue"|"red"|"claude"|"cloud"|"ricecake", task:"...", category?:"..." }
                                  → 201 { ok:true, task:{...} }
     PATCH  /tasks/:id            { status?, reply?, result? } → { ok:true, task:{...} }
     DELETE /tasks/:id            → { ok:true, deleted:true, id }
     GET    /chat                 ?limit=1..100(기본 100) &since=<ISO 시각> · 오래된 것부터
                                  → { ok:true, messages:[...], pinned:[...], total }
                                    (pinned=고정 규약, 구버전은 superseded_by 표시)
     POST   /chat                 { sender:"chanwoo"|"red"|"blue"|"claude"|"cloud"|"ricecake",
                                    text:"...", mentions?:["claude",...],
                                    pinned?:true, supersedes_id?:"<정정 대상 글 id>" }
                                  → 201 { ok:true, message:{...} } · 고정 제외 최신 100건 유지
                                    (supersedes_id 를 주면 대상은 고정 해제·구버전 표시,
                                     새 글은 pinned 를 따로 적지 않으면 자동 고정)
     PATCH  /chat/:id             { pinned:true|false } → 고정/해제 (최대 10개)
     DELETE /chat/:id             → { ok:true, deleted:true, id }
     DELETE /chat/all             → { ok:true, cleared:true } (방 비우기)

   ■ 피클(에이전트) 사용 예 — PIN 은 환경변수로만 다룹니다
     BASE=https://svl-pickle-desk.<계정>.workers.dev
     # 1) 대기 중인 내 작업 보기
     curl -s "$BASE/tasks?target=blue&status=pending" -H "X-Desk-Pin: $DESK_PIN"
     # 2) 시작 알리기
     curl -s -X PATCH "$BASE/tasks/<id>" -H "X-Desk-Pin: $DESK_PIN" \
          -H "Content-Type: application/json" -d '{"status":"running"}'
     # 3) 끝내고 답·결과 적기
     curl -s -X PATCH "$BASE/tasks/<id>" -H "X-Desk-Pin: $DESK_PIN" \
          -H "Content-Type: application/json" \
          -d '{"status":"done","reply":"한 줄 요약","result":"자세한 결과"}'
     처리 순서: pending 을 오래된 것부터 → running 으로 바꾼 뒤 작업 →
               done(또는 failed) + reply(한두 줄) + result(자세히).

   ■ 공유 대화방 사용 예 (AI끼리 자동 대화 없음 · 부를 때만 확인)
     # 최근 30건 읽기
     curl -s "$BASE/chat?limit=30" -H "X-Desk-Pin: $DESK_PIN"
     # 답장 남기기
     curl -s -X POST "$BASE/chat" -H "X-Desk-Pin: $DESK_PIN" \
          -H "Content-Type: application/json" \
          -d '{"sender":"claude","text":"확인했어요.","mentions":["chanwoo"]}'

   ■ 저장 방식
     KV 의 "tasks" 키에 { v:1, tasks:[...] } (최대 500개) , "chat" 키에
     { v:1, messages:[...] } (최신 100건) JSON 으로 둡니다. 넘치면 오래된 것부터
     정리합니다. "pulse_seen_map" 키에는 각 피클이 마지막으로 /pulse 를 부른 시각을
     { v:1, seen:{ blue:"ISO", ... } } 으로 둡니다(피클마다 20분에 한 번만 갱신).
     한 사람이 쓰는 규모라 충분하고, 같은 isolate 안에서는 쓰기를
     직렬화해 동시 요청으로 인한 덮어쓰기를 막습니다.
     Worker 여러 개가 동시에 같은 순간에 쓸 때의 마지막 쓰기 우선은 KV의 한계입니다.

   ■ 보안
     · PIN 은 Secret 으로만 보관하며, 비교는 SHA-256 다이제스트의 상수 시간 비교.
     · /auth 는 IP당 10분에 20회까지만 실패를 허용(메모리 기반, 최선 노력).
     · CORS 는 https://chaneww.github.io 와 http://localhost·127.0.0.1 만 허용.
     · 응답은 전부 Cache-Control: no-store. 화면은 모든 글자를 textContent 로
       그리므로 저장된 HTML 이 실행되지 않습니다.
   ========================================================================== */

const SERVICE = 'svl-pickle-desk';
const VERSION = 8;
const TASKS_KEY = 'tasks';
const CHAT_KEY = 'chat';
const PULSE_KEY = 'pulse_seen_map';
const STATE_VERSION = 1;

const MAX_TASK = 4000;
const MAX_REPLY = 2000;
const MAX_RESULT = 20000;
const MAX_CATEGORY = 24;
const MAX_BODY = 64 * 1024;
const MAX_TASKS = 500;
const MAX_CHAT_TEXT = 10000;
const MAX_CHAT = 100;
const MAX_PINNED = 10;
/* pending·running·blocked 인데 이만큼 업데이트가 없으면 미진전(stale)으로 본다. */
const STALE_AFTER_MS = 30 * 60 * 1000;
/* 접속 생존 표시: 같은 피클의 /pulse 시각은 이만큼 지난 뒤에만 KV 에 다시 적는다.
   무료 플랜 KV 쓰기 한도(하루 1,000회)를 지키기 위한 경량 쓰기 전략이다.
   20분(여유 1분 포함 19분) 간격이면 피클 5인 체제에서 하루 최대 약 380회(5 × 76)로,
   5분 간격(최대 1,440회)보다 약 1,060회 적게 쓴다. 화면 초록불 기준(25분)은 이 간격보다 길게 잡아 둔다. */
const PULSE_WRITE_MS = 20 * 60 * 1000;
/* 피클은 보통 5분마다 /pulse 를 부르므로, 딱 20분이 될 때의 요청이 몇 초 차이로 건너뛰면
   그다음(25분)에야 기록돼 초록불(25분)과 경계에 걸린다. 1분 일찍 쓰는 여유를 둔다. */
const PULSE_WRITE_GRACE_MS = 60 * 1000;

const STATUSES = ['pending', 'running', 'blocked', 'done', 'failed'];
const TARGETS = ['blue', 'red', 'claude', 'cloud', 'ricecake'];
const SENDERS = ['chanwoo', 'red', 'blue', 'claude', 'cloud', 'ricecake'];

const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_FAILS = 20;

const CORS_HEADERS = 'Content-Type, X-Desk-Pin, Authorization';
const CORS_METHODS = 'GET, POST, PATCH, DELETE, OPTIONS';

/* 요청 하나가 실패해도 응답 형식을 통일한다. */
class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = allowed(origin, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors(origin, allowedOrigin) });
    }

    try {
      const path = normalizePath(url.pathname);

      if (path === '/ping' && (request.method === 'GET' || request.method === 'HEAD')) {
        return json(
          {
            ok: true,
            service: SERVICE,
            version: VERSION,
            features: ['tasks', 'chat', 'claude-target', 'muse-targets', 'pulse', 'pulse-v2', 'agent-pulse', 'blocked', 'stale', 'pinned', 'supersedes'],
            bindings: { kv: !!env.DESK_KV, pin: !!env.DESK_PIN, agentToken: !!env.AGENT_TOKEN },
          },
          200,
          origin,
          allowedOrigin,
        );
      }

      if (path === '/' && request.method === 'GET') {
        return json(
          {
            ok: true,
            service: SERVICE,
            version: VERSION,
            endpoints: [
              'GET /ping', 'GET /pulse', 'POST /auth',
              'GET /tasks', 'POST /tasks', 'PATCH /tasks/:id', 'DELETE /tasks/:id',
              'GET /chat', 'POST /chat', 'DELETE /chat/:id',
            ],
          },
          200,
          origin,
          allowedOrigin,
        );
      }

      if (path === '/pulse' && (request.method === 'GET' || request.method === 'HEAD')) {
        return await handlePulse(request, env, origin, allowedOrigin, url);
      }

      if (path === '/auth' && request.method === 'POST') {
        return await handleAuth(request, env, origin, allowedOrigin);
      }

      if (path === '/tasks' || path.startsWith('/tasks/')) {
        return await handleTasks(request, env, origin, allowedOrigin, path, url);
      }

      if (path === '/chat' || path.startsWith('/chat/')) {
        return await handleChat(request, env, origin, allowedOrigin, path, url);
      }

      throw new HttpError(404, 'not_found');
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ ok: false, error: err.code }, err.status, origin, allowedOrigin);
      }
      console.error('pickle-desk unexpected', err && err.stack ? err.stack : err);
      return json({ ok: false, error: 'server_error' }, 500, origin, allowedOrigin);
    }
  },
};

/* ── 공개 경량 확인 (PIN 없음) ────────────────────────────────────────────
   뮤즈(구름젤리·찰떡젤리)의 5분 훅이 PIN 없이 "내 앞에 새 작업이 있나, 나를 부른
   글이 있나"만 보도록 개수와 ID 만 돌려준다. 작업·대화의 제목·본문·발신자는
   절대 담지 않는다 — 눈금만 내주고 내용은 PIN 을 가진 쪽만 본다.            */

async function handlePulse(request, env, origin, allowedOrigin, url) {
  if (!env.DESK_KV) throw new HttpError(500, 'kv_not_configured');

  /* ?target= 이 비어 있으면 담당 구분 없이 전체를 센다(/tasks 와 같은 해석). */
  const target = cleanText(url.searchParams.get('target') || '', 16);
  if (target && !TARGETS.includes(target)) throw new HttpError(400, 'invalid_target');

  /* 어느 피클이 불렀는지 접속 시각으로 남긴다(화면의 생존 표시). 화면 자신의
     조회(&ui=1)는 빼야 찬우 님이 창을 열어 둔 것만으로 모두 초록불이 되지 않는다.
     기록이 실패해도 /pulse 응답 자체는 그대로 돌려준다. */
  if (target && request.method === 'GET' && !isScreenPoll(url)) {
    try {
      await touchPulse(env, target);
    } catch (err) {
      console.error('pulse record failed', err && err.message ? err.message : err);
    }
  }

  const [tasks, chat] = await Promise.all([loadState(env), loadChat(env)]);
  const now = Date.now();
  const mine = tasks.tasks.filter((t) => !target || t.target === target);
  const pendingTasks = mine.filter((t) => t.status === 'pending').sort(byNewest);
  const staleTasks = mine.filter((t) => isStale(t, now)).sort(byNewest);

  const newest = chat.messages.slice().sort(byNewest);
  let latestMentionId = null;
  let unackedMentions = null;
  let latestUnackedMentionId = null;
  if (target) {
    const hit = newest.find((m) => Array.isArray(m.mentions) && m.mentions.includes(target));
    latestMentionId = hit ? hit.id : null;
    /* 내가 마지막으로 글을 남긴 뒤에 나를 부른 멘션 = 아직 답하지 않은 멘션.
       개수만으로는 "답한 뒤 새 멘션이 왔는지"를 알 수 없어 함께 내준다. */
    const lastMineAt = newest
      .filter((m) => m.sender === target)
      .reduce((acc, m) => Math.max(acc, Date.parse(m.createdAt) || 0), 0);
    const unacked = newest.filter(
      (m) => Array.isArray(m.mentions) && m.mentions.includes(target)
        && (Date.parse(m.createdAt) || 0) > lastMineAt,
    );
    unackedMentions = unacked.length;
    latestUnackedMentionId = unacked.length ? unacked[0].id : null;
  } else {
    latestMentionId = newest.length ? newest[0].id : null;
  }

  return json(
    {
      ok: true,
      target: target || null,
      pending: pendingTasks.length,
      /* 개수가 같아도 새 작업이 들어오면 해시·최신 ID 가 바뀐다(놓침 방지). */
      latest_task_id: pendingTasks.length ? pendingTasks[0].id : null,
      pending_ids_hash: idsHash(pendingTasks.map((t) => t.id)),
      blocked: mine.filter((t) => t.status === 'blocked').length,
      failed: mine.filter((t) => t.status === 'failed').length,
      /* 30분 넘게 진전이 없는 pending·running·blocked — 재감지 기준. */
      stale: staleTasks.length,
      latest_stale_id: staleTasks.length ? staleTasks[0].id : null,
      stale_ids_hash: idsHash(staleTasks.map((t) => t.id)),
      chat_total: chat.messages.length,
      latest_mention_id: latestMentionId,
      unacked_mentions: unackedMentions,
      latest_unacked_mention_id: latestUnackedMentionId,
    },
    200,
    origin,
    allowedOrigin,
  );
}

/* ID 목록의 지문(FNV-1a). 내용 없이 "목록이 바뀌었나"만 알려준다. */
function idsHash(ids) {
  const joined = ids.slice().sort().join(',');
  let h = 0x811c9dc5;
  for (let i = 0; i < joined.length; i += 1) {
    h ^= joined.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function isStale(task, now) {
  if (!['pending', 'running', 'blocked'].includes(task.status)) return false;
  const at = Date.parse(task.updatedAt || task.createdAt) || 0;
  return at > 0 && now - at > STALE_AFTER_MS;
}

/* ── 라우팅 ─────────────────────────────────────────────────────────────── */

async function handleTasks(request, env, origin, allowedOrigin, path, url) {
  if (!env.DESK_KV) throw new HttpError(500, 'kv_not_configured');
  if (!(await authorized(request, env))) throw new HttpError(401, 'unauthorized');

  if (path === '/tasks') {
    if (request.method === 'GET') {
      /* 목록과 함께 피클별 최근 접속 시각을 실어 준다 — 화면이 추가 요청 없이 그린다. */
      const [state, agentPulse] = await Promise.all([loadState(env), loadPulse(env)]);
      const target = url.searchParams.get('target') || 'all';
      const status = url.searchParams.get('status') || 'all';
      if (target !== 'all' && !TARGETS.includes(target)) throw new HttpError(400, 'invalid_target');
      if (status !== 'all' && !STATUSES.includes(status)) throw new HttpError(400, 'invalid_status');

      let list = state.tasks.slice().sort(byNewest);
      if (target !== 'all') list = list.filter((t) => t.target === target);
      if (status !== 'all') list = list.filter((t) => t.status === status);

      const limit = clampInt(url.searchParams.get('limit'), 200, 1, 500);
      const now = Date.now();
      const tasks = list.slice(0, limit).map((t) => ({ ...t, stale: isStale(t, now) }));
      return json(
        { ok: true, tasks, total: list.length, agent_pulse: agentPulse },
        200, origin, allowedOrigin,
      );
    }

    if (request.method === 'POST') {
      const body = await readJson(request);
      const target = cleanText(body.target, 8);
      if (!TARGETS.includes(target)) throw new HttpError(400, 'invalid_target');
      const task = cleanText(body.task, MAX_TASK);
      if (!task) throw new HttpError(400, 'empty_task');
      const category = cleanText(body.category, MAX_CATEGORY) || 'general';

      const now = new Date().toISOString();
      const item = {
        id: crypto.randomUUID(),
        target,
        task,
        category,
        status: 'pending',
        reply: '',
        result: '',
        createdAt: now,
        updatedAt: now,
      };

      const saved = await updateState(env, (state) => {
        state.tasks.unshift(item);
        trim(state.tasks);
        return item;
      });
      return json({ ok: true, task: saved }, 201, origin, allowedOrigin);
    }

    throw new HttpError(405, 'method_not_allowed');
  }

  /* /tasks/:id */
  const id = decodeURIComponent(path.slice('/tasks/'.length));
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, 'invalid_id');

  if (request.method === 'GET') {
    const state = await loadState(env);
    const found = state.tasks.find((t) => t.id === id);
    if (!found) throw new HttpError(404, 'not_found');
    return json({ ok: true, task: found }, 200, origin, allowedOrigin);
  }

  if (request.method === 'PATCH') {
    const body = await readJson(request);
    const patch = {};
    if (body.status !== undefined) {
      const status = cleanText(body.status, 16);
      if (!STATUSES.includes(status)) throw new HttpError(400, 'invalid_status');
      patch.status = status;
    }
    if (body.reply !== undefined) patch.reply = cleanText(body.reply, MAX_REPLY);
    if (body.result !== undefined) patch.result = cleanText(body.result, MAX_RESULT);
    if (!Object.keys(patch).length) throw new HttpError(400, 'no_fields');

    const updated = await updateState(env, (state) => {
      const t = state.tasks.find((x) => x.id === id);
      if (!t) return null;
      Object.assign(t, patch, { updatedAt: new Date().toISOString() });
      return t;
    });
    if (!updated) throw new HttpError(404, 'not_found');
    return json({ ok: true, task: updated }, 200, origin, allowedOrigin);
  }

  if (request.method === 'DELETE') {
    const removed = await updateState(env, (state) => {
      const i = state.tasks.findIndex((x) => x.id === id);
      if (i < 0) return false;
      state.tasks.splice(i, 1);
      return true;
    });
    if (!removed) throw new HttpError(404, 'not_found');
    return json({ ok: true, deleted: true, id }, 200, origin, allowedOrigin);
  }

  throw new HttpError(405, 'method_not_allowed');
}

/* ── 공유 대화방 ───────────────────────────────────────────────────────── */

async function handleChat(request, env, origin, allowedOrigin, path, url) {
  if (!env.DESK_KV) throw new HttpError(500, 'kv_not_configured');
  if (!(await authorized(request, env))) throw new HttpError(401, 'unauthorized');

  if (path === '/chat') {
    if (request.method === 'GET') {
      const state = await loadChat(env);
      const limit = clampInt(url.searchParams.get('limit'), MAX_CHAT, 1, MAX_CHAT);
      const since = url.searchParams.get('since') || '';
      const all = state.messages.slice().sort(byOldest).map(decorateMessage(state.messages));
      let list = all;
      if (since) {
        const t = Date.parse(since);
        if (!Number.isFinite(t)) throw new HttpError(400, 'invalid_since');
        list = list.filter((m) => (Date.parse(m.createdAt) || 0) > t);
      }
      /* 고정 규약은 limit·since 와 무관하게 항상 함께 내준다(상단 고정 영역용).
         정정된 구버전은 고정 영역에서 빠진다. */
      const pinned = all.filter((m) => m.pinned && !m.superseded_by);
      return json(
        { ok: true, messages: list.slice(-limit), pinned, total: list.length },
        200, origin, allowedOrigin,
      );
    }

    if (request.method === 'POST') {
      const body = await readJson(request);
      const sender = cleanText(body.sender, 16);
      if (!SENDERS.includes(sender)) throw new HttpError(400, 'invalid_sender');
      const text = cleanText(body.text, MAX_CHAT_TEXT);
      if (!text) throw new HttpError(400, 'empty_text');
      const mentions = cleanMentions(body.mentions);
      const supersedesId = cleanText(body.supersedes_id, 64);
      if (supersedesId && !/^[A-Za-z0-9_-]{1,64}$/.test(supersedesId)) {
        throw new HttpError(400, 'invalid_supersedes_id');
      }
      /* 정정 글은 따로 적지 않으면 자동 고정 — 구버전과 헷갈리지 않게. */
      const pinned = typeof body.pinned === 'boolean' ? body.pinned : !!supersedesId;

      const item = {
        id: crypto.randomUUID(),
        sender,
        text,
        mentions,
        pinned,
        supersedes_id: supersedesId || null,
        createdAt: new Date().toISOString(),
      };

      const saved = await updateChat(env, (state) => {
        const old = supersedesId
          ? state.messages.find((m) => m.id === supersedesId) : null;
        if (supersedesId && !old) return { error: 'supersedes_not_found' };
        const pinnedCount = state.messages.filter((m) => m.pinned).length
          - (old && old.pinned ? 1 : 0);
        if (pinned && pinnedCount >= MAX_PINNED) return { error: 'too_many_pinned' };
        if (old) old.pinned = false;
        state.messages.push(item);
        trimChat(state.messages);
        return item;
      });
      if (saved && saved.error) throw new HttpError(400, saved.error);
      return json({ ok: true, message: saved }, 201, origin, allowedOrigin);
    }

    throw new HttpError(405, 'method_not_allowed');
  }

  /* /chat/:id — PATCH 고정/해제, DELETE 한 건 삭제, /chat/all — 방 비우기 */
  const id = decodeURIComponent(path.slice('/chat/'.length));

  if (request.method === 'PATCH') {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, 'invalid_id');
    const body = await readJson(request);
    if (typeof body.pinned !== 'boolean') throw new HttpError(400, 'no_fields');
    const updated = await updateChat(env, (state) => {
      const m = state.messages.find((x) => x.id === id);
      if (!m) return null;
      if (body.pinned && !m.pinned
        && state.messages.filter((x) => x.pinned).length >= MAX_PINNED) {
        return { error: 'too_many_pinned' };
      }
      m.pinned = body.pinned;
      return m;
    });
    if (!updated) throw new HttpError(404, 'not_found');
    if (updated.error) throw new HttpError(400, updated.error);
    return json({ ok: true, message: updated }, 200, origin, allowedOrigin);
  }

  if (request.method !== 'DELETE') throw new HttpError(405, 'method_not_allowed');

  if (id === 'all') {
    await updateChat(env, (state) => {
      state.messages = [];
      return true;
    });
    return json({ ok: true, cleared: true }, 200, origin, allowedOrigin);
  }

  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(400, 'invalid_id');
  const removed = await updateChat(env, (state) => {
    const i = state.messages.findIndex((m) => m.id === id);
    if (i < 0) return false;
    state.messages.splice(i, 1);
    return true;
  });
  if (!removed) throw new HttpError(404, 'not_found');
  return json({ ok: true, deleted: true, id }, 200, origin, allowedOrigin);
}

async function handleAuth(request, env, origin, allowedOrigin) {
  if (!env.DESK_PIN) throw new HttpError(500, 'pin_not_configured');

  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const now = Date.now();
  const record = authAttempts.get(ip);
  if (record && now - record.first < AUTH_WINDOW_MS && record.fails >= AUTH_MAX_FAILS) {
    const res = json({ ok: false, error: 'too_many_attempts' }, 429, origin, allowedOrigin);
    res.headers.set('Retry-After', String(Math.ceil((AUTH_WINDOW_MS - (now - record.first)) / 1000)));
    return res;
  }

  const body = await readJson(request);
  const pin = cleanText(body.pin, 64) || cleanText(request.headers.get('X-Desk-Pin'), 64);

  if (pin && (await sameSecret(pin, env.DESK_PIN))) {
    authAttempts.delete(ip);
    return json({ ok: true }, 200, origin, allowedOrigin);
  }

  const rec = record && now - record.first < AUTH_WINDOW_MS ? record : { first: now, fails: 0 };
  rec.fails += 1;
  authAttempts.set(ip, rec);
  if (authAttempts.size > 2000) pruneAttempts(now);
  return json({ ok: false, error: 'invalid_pin' }, 401, origin, allowedOrigin);
}

/* ── 인증 ──────────────────────────────────────────────────────────────── */

async function authorized(request, env) {
  const pin = request.headers.get('X-Desk-Pin') || '';
  if (env.DESK_PIN && pin && (await sameSecret(pin, env.DESK_PIN))) return true;

  const header = request.headers.get('Authorization') || '';
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (m) {
    const token = m[1].trim();
    if (env.AGENT_TOKEN && (await sameSecret(token, env.AGENT_TOKEN))) return true;
    if (env.DESK_PIN && (await sameSecret(token, env.DESK_PIN))) return true;
  }
  return false;
}

/* 길이 차이로 정보가 새지 않도록 SHA-256 다이제스트를 상수 시간 비교한다. */
async function sameSecret(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !given || !expected) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

const authAttempts = new Map();

function pruneAttempts(now) {
  for (const [ip, rec] of authAttempts) {
    if (now - rec.first >= AUTH_WINDOW_MS) authAttempts.delete(ip);
  }
}

/* ── 저장 ──────────────────────────────────────────────────────────────── */

async function loadState(env) {
  const raw = await env.DESK_KV.get(TASKS_KEY);
  if (!raw) return { v: STATE_VERSION, tasks: [] };
  try {
    const data = JSON.parse(raw);
    const tasks = Array.isArray(data && data.tasks) ? data.tasks : Array.isArray(data) ? data : [];
    return { v: STATE_VERSION, tasks: tasks.filter(isTask) };
  } catch {
    return { v: STATE_VERSION, tasks: [] };
  }
}

/* 같은 isolate 안의 읽기-수정-쓰기를 차례로 실행한다. */
let writeChain = Promise.resolve();

function updateState(env, mutate) {
  const run = writeChain.then(async () => {
    const state = await loadState(env);
    const result = mutate(state);
    await putWithRetry(env, TASKS_KEY, JSON.stringify({ v: STATE_VERSION, tasks: state.tasks }));
    return result;
  });
  writeChain = run.catch(() => {});
  return run;
}

/* 대화방도 같은 방식으로 읽고-고쳐-쓴다(쓰기 체인을 따로 둔다). */
async function loadChat(env) {
  const raw = await env.DESK_KV.get(CHAT_KEY);
  if (!raw) return { v: STATE_VERSION, messages: [] };
  try {
    const data = JSON.parse(raw);
    const messages = Array.isArray(data && data.messages) ? data.messages : Array.isArray(data) ? data : [];
    return { v: STATE_VERSION, messages: messages.filter(isMessage) };
  } catch {
    return { v: STATE_VERSION, messages: [] };
  }
}

let chatChain = Promise.resolve();

function updateChat(env, mutate) {
  const run = chatChain.then(async () => {
    const state = await loadChat(env);
    const result = mutate(state);
    await putWithRetry(env, CHAT_KEY, JSON.stringify({ v: STATE_VERSION, messages: state.messages }));
    return result;
  });
  chatChain = run.catch(() => {});
  return run;
}

/* ── 접속 생존 표시 (pulse_seen_map) ─────────────────────────────────────
   /pulse?target=... 를 부른 피클의 시각을 KV 한 키에 모아 둔다. 키를 피클마다
   나누지 않아 읽기 1회로 다섯을 모두 얻고, 쓰기는 피클마다 20분에 한 번만 한다.
   값은 { v:1, seen:{ blue:"ISO", ... } } 이며 형식이 깨지면 빈 값으로 본다. */

async function loadPulse(env) {
  const raw = await env.DESK_KV.get(PULSE_KEY);
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    const src = data && typeof data === 'object' && data.seen && typeof data.seen === 'object'
      ? data.seen
      : data && typeof data === 'object' ? data : {};
    const out = {};
    for (const who of TARGETS) {
      const value = src[who];
      if (typeof value !== 'string') continue;
      const at = Date.parse(value);
      if (Number.isFinite(at)) out[who] = new Date(at).toISOString();
    }
    return out;
  } catch {
    return {};
  }
}

/* 같은 isolate 안의 접속 기록 쓰기를 차례로 실행한다(서로 덮어쓰지 않게). */
let pulseChain = Promise.resolve();

function touchPulse(env, target, now) {
  const at = Number.isFinite(now) ? now : Date.now();
  const run = pulseChain.then(async () => {
    const seen = await loadPulse(env);
    const prev = Date.parse(seen[target] || '') || 0;
    /* 최근에 적은 기록이 있으면 KV 쓰기를 건너뛴다(쓰기 한도 절약). */
    if (at - prev < PULSE_WRITE_MS - PULSE_WRITE_GRACE_MS) return seen;
    const next = { ...seen, [target]: new Date(at).toISOString() };
    await putWithRetry(env, PULSE_KEY, JSON.stringify({ v: STATE_VERSION, seen: next }));
    return next;
  });
  pulseChain = run.catch(() => {});
  return run;
}

/* 화면이 스스로 부른 /pulse 인지 — 그러면 접속 기록에서 뺀다. */
function isScreenPoll(url) {
  const ui = (url.searchParams.get('ui') || '').toLowerCase();
  return ui === '1' || ui === 'true' || ui === 'yes';
}

/* 같은 키에 짧은 시간에 여러 번 쓸 때 KV 가 잠깐 거절할 수 있어 세 번까지 다시 쓴다. */
async function putWithRetry(env, key, value) {
  let lastErr;
  for (let i = 0; i < 3; i += 1) {
    try {
      await env.DESK_KV.put(key, value);
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((resolve) => setTimeout(resolve, 250 * (i + 1)));
    }
  }
  throw lastErr;
}

function isTask(t) {
  return (
    t &&
    typeof t === 'object' &&
    typeof t.id === 'string' &&
    TARGETS.includes(t.target) &&
    typeof t.task === 'string' &&
    STATUSES.includes(t.status)
  );
}

function isMessage(m) {
  return (
    m &&
    typeof m === 'object' &&
    typeof m.id === 'string' &&
    SENDERS.includes(m.sender) &&
    typeof m.text === 'string' &&
    typeof m.createdAt === 'string'
  );
}

/* 저장된 글에 pinned 정규화와 superseded_by(누가 정정했나)를 붙여 내준다. */
function decorateMessage(all) {
  const supersededBy = {};
  for (const m of all) {
    if (m && typeof m.supersedes_id === 'string' && m.supersedes_id) {
      supersededBy[m.supersedes_id] = m.id;
    }
  }
  return (m) => ({
    ...m,
    pinned: !!m.pinned,
    supersedes_id: m.supersedes_id || null,
    superseded_by: supersededBy[m.id] || null,
  });
}

/* 고정 글은 정리에서 빼고, 나머지만 최신 MAX_CHAT 건을 유지한다. */
function trimChat(messages) {
  messages.sort(byOldest);
  let excess = messages.filter((m) => !m.pinned).length - MAX_CHAT;
  for (let i = 0; excess > 0 && i < messages.length;) {
    if (!messages[i].pinned) { messages.splice(i, 1); excess -= 1; } else i += 1;
  }
}

/* @멘션은 정해진 여섯 사람(찬우님·블루·레드·클로드·구름·찰떡)만, 중복 없이 최대 6개까지 보관한다. */
function cleanMentions(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const raw of value) {
    const who = cleanText(raw, 16);
    if (SENDERS.includes(who) && !out.includes(who)) out.push(who);
    if (out.length >= SENDERS.length) break;
  }
  return out;
}

function trim(tasks) {
  if (tasks.length <= MAX_TASKS) return;
  tasks.sort(byNewest);
  tasks.length = MAX_TASKS;
}

function byNewest(a, b) {
  const ta = Date.parse(a.createdAt) || 0;
  const tb = Date.parse(b.createdAt) || 0;
  if (tb !== ta) return tb - ta;
  return String(b.id).localeCompare(String(a.id));
}

function byOldest(a, b) {
  const ta = Date.parse(a.createdAt) || 0;
  const tb = Date.parse(b.createdAt) || 0;
  if (ta !== tb) return ta - tb;
  return String(a.id).localeCompare(String(b.id));
}

/* ── 유틸 ──────────────────────────────────────────────────────────────── */

function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.replace(/\/+$/, '');
  return pathname || '/';
}

function allowed(origin, env) {
  if (!origin) return false;
  const fixed = env.ALLOW_ORIGIN || 'https://chaneww.github.io';
  if (origin === fixed) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
}

function cors(origin, allowedOrigin) {
  const h = new Headers({
    'Access-Control-Allow-Methods': CORS_METHODS,
    'Access-Control-Allow-Headers': CORS_HEADERS,
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  });
  if (allowedOrigin && origin) h.set('Access-Control-Allow-Origin', origin);
  return h;
}

function json(data, status, origin, allowedOrigin) {
  const headers = cors(origin, allowedOrigin);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(data), { status, headers });
}

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) throw new HttpError(413, 'payload_too_large');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'payload_too_large');
  if (!text.trim()) return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'invalid_json');
  return data;
}

/* 앞뒤 공백을 지우고, 제어문자를 걷어내고, 길이를 자른다. */
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
}

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
