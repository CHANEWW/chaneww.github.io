# 접속 통계 Worker 배포 안내 (svl-analytics)

가상실험실(`https://chaneww.github.io`)의 국가별 접속 통계입니다.
화면(「차누쌤 스타트」 `start/`)의 「🌍 국가별 접속 로그」 위젯이 이 Worker의 `/stats`를 읽습니다.
이 문서에는 비밀 값이 없습니다.

- Worker 코드: `docs/analytics_worker.js`
- 주소: `https://svl-analytics.lovesyat.workers.dev`
- 만든 날: 2026-12-06
- 공용 스니펫: `labs/common/analytics.js` (전 페이지가 `</body>` 앞에서 한 줄로 불러옵니다)

## 1. 구성

| 요소 | 이름 | 설명 |
|---|---|---|
| Worker | `svl-analytics` | 접속 1회 기록·집계 |
| KV | `ANALYTICS_KV` (`svl-analytics-kv`, id `7a8cfa6f640643409085d66ccec3a324`) | 일자별 통계 |
| Secret(선택) | `ADMIN_KEY` | `/admin/reset`·테스트 국가 지정에만 사용. 없으면 두 기능 모두 403 |
| Web Analytics | `chaneww.github.io` | Cloudflare 공식 방문자·페이지뷰 대시보드 (별도) |

KV 키는 **하루 1개**(`day:YYYY-MM-DD`, KST)뿐입니다.

```json
{"n":123,"c":{"KR":100,"US":20},"p":{"/labs/...":3},"pt":{"/labs/...":"상태 변화 3D"},
 "t":{"mobile":80,"desktop":43},"r":[{"t":"18:05","cc":"KR","p":"/labs/...","ti":"상태 변화 3D","dv":"mobile"}]}
```

접속 1회당 KV **쓰기 1회**라서 무료 한도(쓰기 1,000/일) 안에서 하루 약 900접속까지 기록됩니다.
읽기는 `/stats`를 열 때만 일자 키를 합산합니다(하루 30~1,000회 수준, 무료 읽기 10만/일).

## 2. wrangler.toml

```toml
name = "svl-analytics"
main = "analytics_worker.js"
compatibility_date = "2026-11-01"

[[kv_namespaces]]
binding = "ANALYTICS_KV"
id = "7a8cfa6f640643409085d66ccec3a324"

[observability]
enabled = true
```

## 3. 배포

```bash
npx wrangler deploy
npx wrangler secret put ADMIN_KEY   # 선택
```

### 대시보드 API로 올릴 때 (임시 토큰)

Cloudflare 대시보드 → My Profile → API Tokens → **Create Token** → *Edit Cloudflare Workers* 템플릿.
Account 정책의 Account 를 `Lovesyat@gmail.com's Account` 로 지정하고(Zone 정책 삭제), 만료는 짧게 둡니다.

```bash
ACC=d0147bf789e3d84efed3dd55c452e3ff

# 1) KV 네임스페이스 (처음 한 번만)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/storage/kv/namespaces" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"title":"svl-analytics-kv"}'

META='{"main_module":"analytics_worker.js","compatibility_date":"2026-11-01",
"bindings":[{"type":"kv_namespace","name":"ANALYTICS_KV","namespace_id":"7a8cfa6f640643409085d66ccec3a324"}],
"observability":{"enabled":true}}'

# 2) Worker 업로드
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-analytics" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -F "metadata=$META;type=application/json" \
  -F "analytics_worker.js=@docs/analytics_worker.js;type=application/javascript+module"

# 3) workers.dev 주소 켜기 (한 번만)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-analytics/subdomain" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"enabled":true,"previews_enabled":false}'

# 4) 관리 키 (선택)
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACC/workers/scripts/svl-analytics/secrets" \
  -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
  --data '{"name":"ADMIN_KEY","text":"<임의 문자열>","type":"secret_text"}'
```

코드만 고쳐 올릴 때는 `metadata`에 KV 바인딩을 **다시 적어야** 유지됩니다.
올린 뒤 대시보드에서 임시 토큰을 **즉시 삭제**하세요.

## 4. API

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/ping` | 상태·KV/관리키 바인딩 확인 |
| POST · GET | `/hit` | 접속 1회 기록 (`{p, t, tz}`, 800자까지) |
| GET | `/stats` | 대시보드 위젯용 집계 JSON |
| POST | `/admin/reset` | 일자 키 전체 삭제 (`X-Analytics-Key` 필요) |

`/stats` 응답(요약):

```json
{"ok":true,"kst":"2026-12-06 18:20",
 "today":{"count":12,"countries":[{"code":"KR","name":"대한민국","flag":"🇰🇷","count":10,"pct":83.3}],"devices":{"mobile":9,"desktop":3}},
 "total":{"count":1204,"days":1},
 "countries":[{"code":"KR","name":"대한민국","flag":"🇰🇷","count":1150,"pct":95.5}],
 "pages":[{"path":"/index_3d.html","title":"과학 가상실험실 3D","count":88,"pct":7.3}],
 "recent":[{"t":"18:05","cc":"KR","name":"대한민국","flag":"🇰🇷","p":"/labs/chemistry/state/phasechange.html","ti":"상태 변화 3D","dv":"mobile"}]}
```

### 배포 확인

```bash
curl https://svl-analytics.lovesyat.workers.dev/ping
# {"ok":true,"service":"svl-analytics","version":1,"bindings":{"kv":true,"admin":true}}
```

## 5. 개인정보 · 보안

- **IP·쿠키·브라우저 지문·계정을 저장하지 않습니다.** 남기는 것은 Cloudflare가 알려 주는 **국가 코드**, 페이지 경로, 페이지 제목, 기기 종류(모바일·태블릿·PC)뿐입니다.
- 레이트리밋은 Worker 인스턴스 메모리 안에서만 IP의 짧은 해시로 세고 버립니다(KV·로그에 남기지 않음).
- 저장소(HTML·JS·문서)에 API 키·비밀번호가 없습니다. `/admin/reset`는 Worker Secret `ADMIN_KEY`로만 열립니다.
- `start/`(대시보드)·`desk/`·`docs/`·`picklaude/` 경로는 집계에서 제외합니다.
- 봇·크롤러·모니터링 UA는 기록하지 않고, 같은 페이지를 15초 안에 다시 열면 중복으로 보내지 않습니다.
- 외부 사이트가 `/hit`을 마구 호출해도 국가·경로만 쌓이고 개인정보는 쌓이지 않습니다. 필요하면 `/admin/reset`로 비웁니다.

## 6. 화면 쪽 연결

- `labs/common/analytics.js` — Cloudflare Web Analytics 비콘(`beacon.min.js`, 토큰은 파일 안에 있음) 삽입 + `/hit` 1회 전송. 전 HTML 페이지가 `</body>` 앞에서 이 파일을 불러옵니다.
- `dashboard/index.html` — 「🌍 국가별 접속 로그」 카드(`data-wid="geo"`). 오늘/누적 접속, 국가 순위 막대, 최근 접속 로그, 새로고침, Cloudflare 대시보드 링크.
- `dashboard/sw.js` — 캐시 이름(예전 `svl-start-v4`, 지금 `svl-dashboard-v1`)을 올려 예전 화면이 남지 않게 합니다.

## 7. Cloudflare Web Analytics

- 사이트: `chaneww.github.io` (Web Analytics → 사이트 관리 `.../web-analytics/edit/564551575599463e84db10807d99f765`)
- 스니펫 토큰: `ff9296d9189b443bad932378cd148f3f` — 공개 페이지 소스에 들어가는 공개 값입니다(비밀 아님).
- 방문자·페이지뷰·유입 경로·체류 시간은 Cloudflare가 집계하고, 국가별 실시간 로그는 이 Worker가 맡습니다.
