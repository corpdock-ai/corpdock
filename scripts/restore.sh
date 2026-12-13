#!/usr/bin/env bash
# CorpDock (企坞) Verifiable Restore Script
# Usage:
#   ./scripts/restore.sh <backup_dir> --dry-run   # Verify SHA-256 checksums & inspect pg_dump TOC (safe, read-only)
#   ./scripts/restore.sh <backup_dir> --yes       # Restore PostgreSQL 17 database cleanly
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <backup_dir> [--dry-run | --yes]"
  exit 1
fi

BACKUP_DIR=""
MODE="--dry-run"
for arg in "$@"; do
  case "${arg}" in
    --dry-run|--yes) MODE="${arg}" ;;
    *)
      if [[ -z "${BACKUP_DIR}" ]]; then
        BACKUP_DIR="${arg}"
      fi
      ;;
  esac
done

if [[ -z "${BACKUP_DIR}" ]]; then
  echo "Usage: $0 <backup_dir> [--dry-run | --yes]"
  exit 1
fi
PG_CONTAINER="${PG_CONTAINER:-corpdock-postgres}"
PG_USER="${PG_USER:-corpdock}"
PG_DB="${PG_DB:-corpdock}"

if [[ ! -f "${BACKUP_DIR}/postgres.dump" || ! -f "${BACKUP_DIR}/SHA256SUMS" ]]; then
  echo "[ERROR] Invalid backup directory: missing postgres.dump or SHA256SUMS"
  exit 1
fi

echo "[1/2] Verifying SHA-256 integrity checksums..."
(
  cd "${BACKUP_DIR}"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c SHA256SUMS
  else
    sha256sum -c SHA256SUMS
  fi
)

echo "[2/2] Inspecting PostgreSQL dump archive..."
TOC_COUNT="$(docker exec -i "${PG_CONTAINER}" pg_restore --list < "${BACKUP_DIR}/postgres.dump" | grep -cv '^;' || true)"
echo "      -> Verified archive contains ${TOC_COUNT} database objects."

if [[ "${MODE}" == "--dry-run" ]]; then
  echo "[DRY-RUN PASSED] Backup is intact and ready for restore. Pass --yes to execute live restore."
  exit 0
fi

if [[ "${MODE}" != "--yes" ]]; then
  echo "[ABORT] Unknown flag '${MODE}'. Pass --dry-run to inspect or --yes to overwrite ${PG_DB}."
  exit 1
fi

echo "[RESTORE] Restoring ${BACKUP_DIR}/postgres.dump into ${PG_CONTAINER}/${PG_DB}..."
docker exec -i "${PG_CONTAINER}" pg_restore -U "${PG_USER}" -d "${PG_DB}" --clean --if-exists --no-owner < "${BACKUP_DIR}/postgres.dump"
echo "[RESTORE COMPLETE] Please restart corpdock-server: docker compose restart server"
