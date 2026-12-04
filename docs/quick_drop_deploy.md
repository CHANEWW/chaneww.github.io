# 「1초 전송함」 Worker 배포 안내 (svl-quick-drop)

`https://chaneww.github.io/drop/` 의 서버 쪽 Worker입니다. 링크·메모·파일을 PIN으로 잠근
임시 보관함(KV)에 잠깐 맡겼다가, 보관 기간이 지나면 자동으로 지웁니다.
이 문서에는 비밀 값이 없습니다. PIN은 **Worker Secret**에만 넣습니다.

- Worker 코드: `docs/quick_drop_worker.js`
- 화면: `drop/` (`index.html` · `styles.css` · `app.js` · `manifest.webmanifest` · `sw.js`)
- 예정 주소: `https://svl-quick-drop.lovesyat.workers.dev`
- 만든 날: 2026-12-04

## 1. 구성

| 요소 | 이름 | 설명 |
|---|---|---|
| KV | `DROP_KV` (예: `svl-quick-drop-kv`) | 항목 저장. `expirationTtl`로 자동 삭제 |
| Secret | `DROP_PIN` | 4자리 PIN. 없으면 `/auth`·모든 요청이 503 |
| Secret(선택) | `ALLOW_ORIGIN` | 기본 `https://chaneww.github.io` |

KV 키 두 종류:

- `item:<id>` — 설명(JSON: `kind`(text/file)·`text`·`url`·`name`·`size`·`mime`·`created`·`expires`·`ttl`)
- `file:<id>` — 파일 바이트 (KV 값 하나 최대 25MB, 이 Worker는 **15MB까지만** 받음)

## 2. wrangler.toml

```toml
name = "svl-quick-drop"
main = "quick_drop_worker.js"
compatibility_date = "2026-11-01"

[[kv_namespaces]]
binding = "DROP_KV"
id = "<KV 네임스페이스 id>"

[observability]
enabled = true
```

## 3. PIN Secret (필수)

PIN 기본값은 코드에 없습니다. `DROP_PIN`을 넣지 않으면 `/auth`가 항상 503입니다.
업무 탭(`work.html`)과 **같은 PIN**을 쓰면 기억할 번호가 하나로 줄어듭니다.

```bash
npx wrangler secret put DROP_PIN
```

## 4. 배포

```bash
npx wrangler deploy
```

### 대시보드 API로 올릴 때 (임시 토큰)

Cloudflare 대시보드 → My Profile → API Tokens → **Create Token** → *Edit Cloudflare Workers* 템플릿.
Account 정책은 `Lovesyat@gmail.com's Account`로 지정하고(Zone 정책 삭제), 만료는 짧게(7일) 둡니다.

```bash
ACC=<계정 ID>

# 1) KV 네임스페이스 (처음 한 번만) → id 를 wrangler.toml·metadata 에 넣는다
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/storage/kv/namespaces" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"title":"svl-quick-drop-kv"}'

META='{"main_module":"quick_drop_worker.js","compatibility_date":"2026-11-01",
"bindings":[{"type":"kv_namespace","name":"DROP_KV","namespace_id":"<KV id>"}],
"observability":{"enabled":true}}'

# 2) Worker 업로드
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-quick-drop" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F "metadata=$META;type=application/json" \
  -F "quick_drop_worker.js=@docs/quick_drop_worker.js;type=application/javascript+module"

# 3) workers.dev 주소 켜기 (한 번만, 안 하면 error code: 1042)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-quick-drop/subdomain" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"enabled":true,"previews_enabled":false}'

# 4) PIN Secret
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-quick-drop/secrets" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"DROP_PIN","text":"<4자리 PIN>","type":"secret_text"}'
```

코드만 고쳐 올릴 때는 `metadata`에 바인딩을 **다시 적어야** 기존 KV 연결이 유지됩니다
(적지 않으면 바인딩이 지워집니다). 올린 뒤 대시보드에서 토큰을 **즉시 삭제**하세요.

## 5. 배포 확인

```bash
curl https://svl-quick-drop.lovesyat.workers.dev/ping
# {"ok":true,"service":"svl-quick-drop","version":1,"bindings":{"kv":true,"pin":true},...}

# PIN이 틀리면 401, 맞으면 토큰
curl -X POST https://svl-quick-drop.lovesyat.workers.dev/auth \
  -H 'Content-Type: application/json' --data '{"pin":"<4자리 PIN>"}'
# {"ok":true,"token":"<64자리>","ttls":[3600,86400,604800]}

# 목록
curl "https://svl-quick-drop.lovesyat.workers.dev/items" -H "X-Drop-Token: <토큰>"
```

## 6. API

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| GET | `/ping` | — | 상태·KV/PIN 바인딩 확인 |
| POST | `/auth` | PIN | `{pin}` → `{token}` · 실패 10회/10분이면 429 |
| GET | `/items` | 토큰 | 목록(만료 항목 제외, 최대 80개) |
| POST | `/items` | 토큰 | 텍스트·링크 `application/json` `{text, ttl}` · 파일 `multipart/form-data` `file, ttl` |
| GET | `/items/:id/file` | 토큰 | 등록한 파일 이름·형식 그대로 내려받기 |
| DELETE | `/items/:id` | 토큰 | 즉시 삭제(설명+파일 바이트) |

- 인증 헤더: `X-Drop-Token: <토큰>` 또는 `X-Drop-Pin: <PIN>`
- 토큰 = `SHA-256("svl-quick-drop:v1:" + PIN)` — 화면에는 토큰만 저장하고 PIN은 저장하지 않습니다.
- 보관 기간 `ttl`: `3600`(1시간) · `86400`(24시간, 기본) · `604800`(7일)
- 한도: 메모 4,000자 · 파일 15MB · 보관함 120개

## 7. 개인정보 · 보안

- PIN 평문은 저장소(HTML·JS·문서) 어디에도 없습니다. 오직 Worker Secret `DROP_PIN`.
- 화면은 인증 성공 뒤 받은 **토큰**만 저장합니다(기본 sessionStorage, 「이 기기에서 기억하기」를 고르면 localStorage).
- 파일은 Worker KV에만 있고, 보관 기간이 지나면 Cloudflare가 자동 삭제합니다.
- CORS는 `https://chaneww.github.io` 와 `http://localhost:*`·`http://127.0.0.1:*` 만 허용합니다.
- 로그인·계정이 없어 전송 이력이 사용자별로 구분되지 않습니다. PIN을 아는 사람은 같은 보관함을 봅니다.

## 8. 알아 둘 것

- KV는 쓰기 직후 다른 지역에서 최대 60초 늦게 보일 수 있습니다. 같은 기기·같은 지역에서는 거의 즉시 보입니다.
- KV 무료 한도는 하루 읽기 10만 회·쓰기 1,000회입니다. 개인용 전송함에는 충분하지만,
  큰 파일(15MB)을 자주 올리면 저장 용량(무료 1GB)을 먼저 확인하세요.
- Worker가 응답하지 않으면 화면 위에 안내 띠가 뜨고 「다시 시도」로 재연결합니다.
