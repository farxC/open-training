# Coach API (`server/`)

Optional self-hosted API for the Coach feature. Design: `docs/superpowers/specs/2026-12-30-coach-design.md`.

```sh
make server-dev     # run locally (OT_DEV=1); prints a pairing code when the database has no users
make server-pair    # print a pairing code that creates a new user
make server-test    # gofmt check + go vet + go test -race (same as CI)
```

`otctl` (admin CLI, talks to the SQLite file directly): `pair --new-user | --user <id>`, `devices list|revoke`, `backup`, `rotate-key`.

## Environment

The full list is in design §5. Notes on the ones that need care in production:

- `OT_MASTER_KEY` is required outside dev (`openssl rand -base64 32`).
- `OT_DEV=1` is refused when `OT_PUBLIC_URL` is https.
- `OT_CORS_ORIGINS`: exact origins, comma separated; `*` is rejected.
- `OT_TRUSTED_PROXIES`: comma-separated IPs or CIDRs of the reverse proxy in front of the API (e.g. `127.0.0.1,172.18.0.0/16`).
  Only requests whose direct peer is in this list have `X-Forwarded-For` honoured. Without it every client behind the
  proxy looks like one IP, so 5 wrong pairing codes from anyone would block pairing for everybody. IPv6 clients are grouped by /64.

## Ingestion and detection (F2)

The app mirrors its data to the server and asks for the deterministic stagnation check (no AI involved):

| Route | What it does |
|---|---|
| `POST /v1/sync/bootstrap` | Full export (format 7, 8 or 9) → `{exercises, sessions, splits}` counts. Upsert by uuid, idempotent, never creates analyses and never erases a check-in. Limit `OT_MAX_BOOTSTRAP_MB` (25 MB); the route extends the read deadline for slow uploads. |
| `PUT /v1/catalog` | `{exercises}` → upsert by uuid. |
| `PUT /v1/routine` | `{splits}` (each with `archived`) → replaces the mirror; pending proposals made against another routine expire. |
| `POST /v1/sessions` | Session + exercises + `routineRef` + `checkin` + `analyze`. New → `202` (rules run now, analysis row created); same payload → `200` with the same analysis; changed payload → `200`, data updated, analyses `stale`. |
| `GET /v1/exercises/status` | Detection for every strength exercise with a session in the last 42 days. |
| `GET /v1/exercises/{uuid}/status` | Detection for one exercise, computed on the spot. |

`internal/detect` is pure (no database, no clock): thresholds and rules live in `thresholds.go` and `detect.go`; change a threshold only together with `RulesVersion`.
A new session's analysis is `needs_key`/`needs_model` (or `queued` when both are set), with `detection_json` already filled.
`testdata/export_v9.json` is a small anonymised export used by the tests.

## OpenRouter and the AI analysis (F3)

The rules decide; the model explains. Each session (and each "explain this exercise" request) becomes a job; a worker
builds the context, calls OpenRouter with a strict JSON schema, and validates the answer against the stored detection.

Environment:

- `OT_MASTER_KEY` encrypts the users' OpenRouter keys (AES-256-GCM, the user id is bound as AAD). `OT_MASTER_KEY_PREVIOUS`
  holds the old key during a rotation: run `otctl rotate-key` (idempotent, can be resumed) and then drop the old one.
  A key that cannot be read makes its analyses `needs_key` (the person saves the key again).
- `OT_WORKERS` (default 2): job workers. One job per user runs at a time; at most 30 model calls per user per hour (a sliding window kept in the database, so a restart does not reset it; analyses waiting for a key or model and retries of a transient failure do not count). A job that is still running in this process is never recovered, so a slow call (or a laptop that slept) is not run twice; each job update carries the claim time and is dropped if another run took the job over.
- `OT_OPENROUTER_ALLOW_DATA_COLLECTION=1`: by default every call sends `provider.data_collection:"deny"`, so OpenRouter only routes
  to providers that do not store prompts; with it set, the flag is omitted. Some models are unavailable under `deny`.
- `OT_LLM_FAKE=1`: no network at all. Answers come from a built-in generator that follows the same rules as the validator, marked as simulated.
  Use it with `OT_DEV=1` to try the whole flow without a key (any key except `invalid` is accepted).

Routes (all per user; another user's id is a `404`):

| Route | What it does |
|---|---|
| `GET` `PUT` `DELETE /v1/me/openrouter-key` | Status (`last4`, never the key) / validate with `GET /key` and save / delete. Saving a key re-queues analyses that waited for one (last 7 days). |
| `POST /v1/me/openrouter-key/test` | Re-checks the saved key (`limitRemaining`, `usage`, `isFreeTier`; never the provider's `label`, which can be the masked key). |
| `GET /v1/coach/models` | Plain array `[{id, name, contextLength, promptPricePerMTok, completionPricePerMTok}]`, cached for 1 h. |
| `GET /v1/analyses?session=` | `{analyses, proposals}`: the session's analyses (full items) and the person's pending proposals. |
| `GET /v1/analyses?kind=explain_exercise&exercise=&limit=1` | Last explanation of an exercise. |
| `GET /v1/analyses?limit=30` | Light list (no `response`/`detection`). |
| `GET /v1/analyses/{id}` | Analysis + `detection` + `usage {promptTokens, completionTokens, costUsd, model, promptVersion, rulesVersion}` + `proposals` of that analysis. |
| `GET /v1/analyses/{id}/context` | Exactly the JSON that was sent to the model. |
| `POST /v1/analyses/{id}/retry` | `202 {analysisId, status, stale}` for `failed`, `needs_key`, `needs_model` or stale analyses; recomputes the detection. Queued/running: same `202`, nothing new. Done and current: `422`. |
| `POST /v1/coach/explain-exercise` | `{exerciseUuid}` → `202 {analysisId, status}` (reuses one already queued/running). `404` if not a strength exercise of the user, `422` without training in the last 42 days. |

Analysis `status`: `queued`, `running`, `done`, `failed`, `needs_key`, `needs_model`. A failed analysis carries `error {code, message}`
with a fixed pt-BR message (provider text is never stored): `openrouter_invalid_key`, `openrouter_insufficient_credits`,
`openrouter_budget_exceeded`, `openrouter_rate_limited`, `openrouter_unavailable`, `openrouter_model_unavailable`, `ai_invalid_output`,
`rate_limited` (hourly cap), `stale_analysis`, `internal`. Rate limits and outages are retried with back-off (30 s, 2 min, 10 min; `Retry-After` is honoured), 3 attempts.

Validation of the model output (`internal/coach/validate.go`): the verdict of each exercise must equal the one the rules imply, the
exercise list must match the detection exactly, the next target must be within 50–110 % of the last top load, enums are closed, and any
text that suggests a deload (under any name) or changing the split is rejected. One correction attempt, then `ai_invalid_output`.
Free text written by the person (notes, pain, limitations) goes only in the user message, flagged as data; the system prompt (`internal/coach/prompts/v1`) never contains it.
The OpenRouter key is never logged, stored in `context_json`, or returned.

`OT_LARGE_TESTS=1 go test ./internal/httpapi -run Latency` runs the `POST /v1/sessions` latency check on ~50k sessions (default ~10k).

## Deploy (F6)

Files: `Dockerfile` (targets `api` and `backup`), `compose.yaml`, `Caddyfile`, `deploy/backup.sh`, `.env.example`. All commands run in `server/`.

### Local first (no domain, no TLS)

Try the whole flow on your own machine before renting anything:

```sh
make server-dev                                   # Go toolchain, OT_DEV=1, prints a pairing code
# or, with Docker (plain HTTP on the loopback only; dev mode writes the master key next to the database):
docker build -t open-training-coach-api .
docker run --rm -p 127.0.0.1:8080:8080 -v ot-coach-dev:/data \
  -e OT_DEV=1 -e OT_LLM_FAKE=1 open-training-coach-api     # the pairing code is printed in the log
```

`OT_LLM_FAKE=1` answers with simulated text and never calls OpenRouter. In the app, Ajustes › Coach › Conectar: `http://<your machine's address>:8080` and the code.
A phone cannot reach `127.0.0.1` of your computer; use the computer's LAN address and publish the port on it (`-p 8080:8080`) only on a network you trust.

### On a VPS

1. A domain (A/AAAA record) pointing to the VPS, ports 80 and 443 open, Docker with the Compose plugin.
2. `cp .env.example .env`, then set `OT_DOMAIN` and `OT_MASTER_KEY` (`openssl rand -base64 32`). Keep a copy of the master key somewhere else (a password manager): it is not in the backups, and without it the saved OpenRouter keys cannot be read.
3. `docker compose up -d --build`. Caddy gets the certificate by itself; the API is only reachable through it.
4. `docker compose exec api otctl pair --new-user` prints a 15-minute pairing code. In the app: Ajustes › Coach › Conectar, `https://<OT_DOMAIN>` and the code. More people: repeat the command (each code creates a separate user).
5. Update: `git pull && docker compose up -d --build`. Migrations run when the API starts.

What the compose file sets up:

- **Proxy trust.** Caddy has the fixed address `172.30.0.10` on a private network and `OT_TRUSTED_PROXIES=172.30.0.10/32`, so the API reads the real client address from Caddy's `X-Forwarded-For` (rate limits are per client, not one shared bucket). Nothing else can set that header.
- **Data.** The database lives in the `coach-data` volume, owned by an unprivileged user (uid 10001, the image runs as non-root).
- **Backup.** The `backup` service runs `sqlite3 .backup` at start and then every 24 h into the `coach-backups` volume, checks the copy (`PRAGMA integrity_check`) and deletes copies older than 14 days (`BACKUP_KEEP_DAYS`). It is safe while the API writes. One extra copy on demand: `docker compose run --rm -e BACKUP_ONCE=1 backup`. Copy the backups off the VPS yourself (for example `docker run --rm -v open-training-coach_coach-backups:/b -v "$PWD":/out alpine tar czf /out/backups.tgz -C /b .`); a backup on the same disk does not survive the disk.
- **Deleted data and backups.** When someone deletes their Coach data, the live database forgets it at once (`secure_delete`), but copies made before can hold it until the 14-day rotation removes them. The app says so on the delete screen.
- **Restore.** The copy must end up owned by uid 10001 with mode 0600, or the API cannot open it. Pick a copy (`docker compose run --rm --no-deps --entrypoint ls backup /backups`), then:

  ```sh
  docker compose stop api
  docker compose run --rm --no-deps --user root --entrypoint sh backup -c '
    set -e
    cp /backups/opentraining-YYYYMMDD-HHMMSS.db /data/opentraining.db   # the copy you chose
    rm -f /data/opentraining.db-wal /data/opentraining.db-shm
    chown 10001:10001 /data/opentraining.db && chmod 600 /data/opentraining.db'
  docker compose up -d api
  ```

  Keep the current file first if you are unsure (`cp /data/opentraining.db /data/opentraining.db.before-restore`, same shell). The same master key must be set in `.env`.
- **IPv6.** Docker networks are IPv4-only by default. A client that reaches Caddy over IPv6 is NAT-ed to the gateway address, so everyone on IPv6 shares one pairing-attempt limit (5 wrong codes block them all for 15 min). Either enable IPv6 on the Docker daemon and the compose network (Caddy then sees the real client address, grouped by /64), or accept the shared limit: it only affects pairing, never a paired device.

Not done by this setup: firewall, OS updates, monitoring and off-site backups are up to whoever runs the host.
