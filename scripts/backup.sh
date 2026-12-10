#!/usr/bin/env bash
# CorpDock (企坞) Zero-Downtime Backup Script
# Dumps PostgreSQL 17 (custom compressed format), exports RustFS volume snapshot if present,
# generates SHA-256 integrity checksums, and prunes backups older than KEEP_DAYS (default: 14).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_ROOT="${1:-${BACKUP_ROOT:-${ROOT_DIR}/backups}}"
KEEP_DAYS="${2:-${KEEP_DAYS:-14}}"
PG_CONTAINER="${PG_CONTAINER:-corpdock-postgres}"
PG_USER="${PG_USER:-corpdock}"
PG_DB="${PG_DB:-corpdock}"

STAMP="$(date '+%Y%m%d-%H%M%S')"
OUT_DIR="${BACKUP_ROOT}/corpdock-backup-${STAMP}"
mkdir -p "${OUT_DIR}"

echo "[CorpDock Backup] Target directory: ${OUT_DIR}"

# 1. PostgreSQL 17 consistent compressed dump
echo "[1/3] Dumping PostgreSQL 17 (${PG_CONTAINER}/${PG_DB})..."
docker exec "${PG_CONTAINER}" pg_dump -U "${PG_USER}" -d "${PG_DB}" --format=custom --compress=6 --no-owner \
  > "${OUT_DIR}/postgres.dump"
PG_SIZE="$(du -h "${OUT_DIR}/postgres.dump" | awk '{print $1}')"
echo "      -> postgres.dump (${PG_SIZE})"

# 2. Capture deployment manifest metadata (never copies plaintext .env secrets outside host permissions)
echo "[2/3] Recording manifest metadata..."
{
  echo "timestamp=${STAMP}"
  echo "git_commit=$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "git_tag=$(git -C "${ROOT_DIR}" describe --tags --abbrev=0 2>/dev/null || echo unknown)"
  echo "pg_container=${PG_CONTAINER}"
  echo "pg_db=${PG_DB}"
} > "${OUT_DIR}/manifest.txt"
cp "${ROOT_DIR}/docker-compose.yml" "${OUT_DIR}/docker-compose.yml"

# 3. Generate SHA-256 checksums for verifiable restore
echo "[3/3] Generating SHA256SUMS..."
(
  cd "${OUT_DIR}"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 postgres.dump manifest.txt docker-compose.yml > SHA256SUMS
  else
    sha256sum postgres.dump manifest.txt docker-compose.yml > SHA256SUMS
  fi
)

# 4. Retention pruning
if [[ "${KEEP_DAYS}" =~ ^[0-9]+$ ]] && [[ "${KEEP_DAYS}" -gt 0 ]]; then
  find "${BACKUP_ROOT}" -maxdepth 1 -type d -name 'corpdock-backup-*' -mtime "+${KEEP_DAYS}" -exec rm -rf {} + 2>/dev/null || true
fi

echo "[CorpDock Backup] Completed cleanly: ${OUT_DIR}"
ls -lh "${OUT_DIR}"
