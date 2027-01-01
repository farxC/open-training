# syntax=docker/dockerfile:1
# Coach API image. Build context is server/:  docker build -t open-training-coach-api server
# Pure Go (modernc SQLite), so the binaries are static and the runtime needs no libc features.

FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG VERSION=dev
ENV CGO_ENABLED=0
RUN go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/api ./cmd/api \
 && go build -trimpath -ldflags "-s -w" -o /out/otctl ./cmd/otctl

# ---- API ------------------------------------------------------------------
FROM alpine:3.21 AS api
# Fixed uid/gid so the backup container (same uid) can read the 0600 database file.
RUN addgroup -S -g 10001 coach && adduser -S -u 10001 -G coach -h /data coach \
 && mkdir -p /data && chown coach:coach /data
COPY --from=build /out/api /out/otctl /usr/local/bin/
USER coach
ENV OT_ADDR=:8080 OT_DB_PATH=/data/opentraining.db
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/v1/health || exit 1
ENTRYPOINT ["api"]

# ---- Daily backup of the database (sqlite3 .backup, 14 days kept) ----------
FROM alpine:3.21 AS backup
RUN apk add --no-cache sqlite \
 && addgroup -S -g 10001 coach && adduser -S -u 10001 -G coach -h /backups coach \
 && mkdir -p /backups && chown coach:coach /backups
COPY deploy/backup.sh /usr/local/bin/backup.sh
USER coach
ENV OT_DB_PATH=/data/opentraining.db BACKUP_DIR=/backups BACKUP_KEEP_DAYS=14
VOLUME /backups
ENTRYPOINT ["/bin/sh", "/usr/local/bin/backup.sh"]
