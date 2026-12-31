# Coach API (`server/`)

Optional self-hosted API for the Coach feature. Design: `docs/superpowers/specs/2026-12-30-coach-design.md`.

```sh
make server-dev     # run locally (OT_DEV=1); prints a pairing code when the database has no users
make server-pair    # print a pairing code that creates a new user
make server-test    # gofmt check + go vet + go test -race (same as CI)
```

`otctl` (admin CLI, talks to the SQLite file directly): `pair --new-user | --user <id>`, `devices list|revoke`, `backup`.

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
Until the workers of F3 exist, a new session's analysis is `needs_key`/`needs_model` (or `queued` when both are set), with `detection_json` already filled.
`testdata/export_v9.json` is a small anonymised export used by the tests.
