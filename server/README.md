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
