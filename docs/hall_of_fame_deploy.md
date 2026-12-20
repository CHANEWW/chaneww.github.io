# 🏆 게임 명예의 전당 Worker — 배포 안내 (svl-hall-of-fame)

`labs/common/hall-of-fame.js` 의 서버입니다. 구글 시트 + Apps Script 웹앱을 대신합니다.

> **현재 상태 (2026-12-03 배포 완료)**
> - Worker `svl-hall-of-fame` 이 배포되어 있습니다. `?action=ping` 응답 확인.
> - Durable Objects(SQLite) 하나(`idFromName('global')`, class `HallOfFame`)에 11개 게임 기록을 저장합니다.
> - 기존 시트 기록 38건을 그대로 이관했고, 게임별 TOP 10이 원본과 일치함을 확인했습니다.
> - `labs/common/hall-of-fame.js` 의 `HALL_OF_FAME_WEBAPP_URL` 이 이 Worker 주소입니다.

- Worker 이름: `svl-hall-of-fame`
- 주소: `https://svl-hall-of-fame.lovesyat.workers.dev`
- 소스: `docs/hall_of_fame_worker.js`
- 저장소: Durable Object SQLite (`records` 테이블)

## 1. 배포 (wrangler)

```toml
name = "svl-hall-of-fame"
main = "hall_of_fame_worker.js"
compatibility_date = "2026-11-01"

[[durable_objects.bindings]]
name = "HOF"
class_name = "HallOfFame"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["HallOfFame"]

[observability]
enabled = true
```

```bash
npx wrangler deploy
# workers.dev 주소가 404 면 대시보드 Worker → Settings → Domains & Routes 에서
# workers.dev 사용을 켜 주세요.
```

## 2. 확인

```bash
curl 'https://svl-hall-of-fame.lovesyat.workers.dev/?action=ping'
# {"ok":true,"live":true,"service":"svl-hall-of-fame",...,"games":[...11개]}

curl 'https://svl-hall-of-fame.lovesyat.workers.dev/?game=element_ninja'
# {"ok":true,"live":true,"game":"element_ninja","top":[{"rank":1,...}],"total":7}

curl 'https://svl-hall-of-fame.lovesyat.workers.dev/?game=all'
# 11개 게임 TOP 10 한 번에
```

## 3. API

| 요청 | 설명 |
|---|---|
| `GET ?game=<id>` | 그 게임 TOP 10 (`{ok, game, name, unit, top[], total}`) |
| `GET ?game=all` | 11개 게임 한 번에 (`{ok, all:{id:{top[]}}}`) |
| `GET ?action=ping` | 연결 확인·게임 목록 |
| `POST {action:'register', game, nickname, score, note}` | 기록 등록 |
| `GET ?action=register&game=…&nickname=…&score=…&note=…` | JSONP 등록(막힌 환경 대비) |
| `GET ?callback=<함수명>` | 위 응답을 JSONP 로 감싼다 |

정렬은 **점수 높은 순**, 동점이면 먼저 세운 기록이 위입니다. 같은 닉네임·같은 점수가 15초 안에 다시 들어오면 중복으로 보고 저장하지 않습니다.

## 4. 관리 기능 (Secret `ADMIN_KEY`)

```bash
# 게임별 건수
curl -H "X-Admin-Key: $ADMIN_KEY" 'https://svl-hall-of-fame.lovesyat.workers.dev/?action=stats'

# 전체 내보내기(백업)
curl -H "X-Admin-Key: $ADMIN_KEY" 'https://svl-hall-of-fame.lovesyat.workers.dev/?action=export'

# 이관(전체 교체) — records 배열
curl -X POST -H "X-Admin-Key: $ADMIN_KEY" -H 'Content-Type: application/json' \
  --data-binary @hof_seed.json \
  'https://svl-hall-of-fame.lovesyat.workers.dev/?action=seed'
```

`ADMIN_KEY` 는 Cloudflare Secret 에만 있고 저장소에는 없습니다. 필요하면 대시보드 → Worker → Settings → Variables and Secrets 에서 바꿀 수 있습니다.

## 5. 게임 키

`element_ninja`, `air_bounce`, `finger_shooting`, `red_light_green_light`, `silhouette_pose`, `school_challenge`, `ox_speed_quiz`, `digital_escape_room`, `festival_booth`, `electron_runner`, `fact_check`, `voxel_science_obby`, `element_crafting_table`, `science_lab_tycoon_3d`, `science_tower_defense_3d`, `science_brawl` — `hall-of-fame.js` 의 `GAMES`/`ORDER` 와 같아야 합니다. 새 게임을 추가하면 Worker 의 `GAMES`/`ORDER` 도 함께 넣고 다시 배포하세요.
