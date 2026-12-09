#!/usr/bin/env bash
set -euo pipefail

# WaveLink Encrypted MySQL Restore & Google Drive Import Script
#
# Backward-compatible positional usage:
#   ./restore-db-gdrive.sh <backup.sql.gz.age> <private-key-file> [--verify-only] [--target-db <db_name>]
#
# Google Drive & flag-based usage:
#   ./restore-db-gdrive.sh --list [daily|weekly|monthly|all]
#   ./restore-db-gdrive.sh --from-gdrive latest [--tier daily] --verify-checksum
#   ./restore-db-gdrive.sh --from-gdrive latest [--tier daily] --key-file <key> [--verify-only] [--target-db <db>] [--no-pre-backup]
#   ./restore-db-gdrive.sh --from-gdrive daily/wavelink_audio_app_2026-12-08_200001.sql.gz.age --key-stdin < key.txt

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"

load_env_file() {
  local f="$1"
  [[ -f "$f" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      local key="${BASH_REMATCH[1]}"
      local val="${BASH_REMATCH[2]}"
      if [[ -z "${!key:-}" ]]; then
        export "${key}=${val}"
      fi
    fi
  done < "$f"
}

load_env_file "${REPO_DIR}/env.backup"
load_env_file "${REPO_DIR}/env.vps"

RCLONE_REMOTE="${RCLONE_REMOTE:-gdrive}"
GDRIVE_FOLDER="${GDRIVE_FOLDER:-WaveLink-Backups}"

LIST_TIER=""
FROM_GDRIVE=""
TIER="daily"
BACKUP_FILE=""
KEY_FILE=""
KEY_STDIN=false
VERIFY_CHECKSUM=false
VERIFY_ONLY=false
TARGET_DB=""
NO_PRE_BACKUP=false

usage() {
  cat >&2 <<'EOF'
Usage:
  restore-db-gdrive.sh <backup.sql.gz.age> <private-key-file> [--verify-only] [--target-db <db_name>] [--no-pre-backup]
  restore-db-gdrive.sh --list [daily|weekly|monthly|all]
  restore-db-gdrive.sh --from-gdrive <latest|tier/file|file> [--tier daily|weekly|monthly] (--verify-checksum | --key-file <path> | --key-stdin) [--verify-only] [--target-db <db_name>] [--no-pre-backup]
EOF
}

POSITIONAL=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --list)
      if [[ $# -ge 2 && "${2:-}" != --* ]]; then
        LIST_TIER="$2"
        shift 2
      else
        LIST_TIER="daily"
        shift
      fi
      ;;
    --from-gdrive)
      FROM_GDRIVE="${2:?Thiếu tham số cho --from-gdrive}"
      shift 2
      ;;
    --tier)
      TIER="${2:?Thiếu tham số cho --tier (daily|weekly|monthly)}"
      shift 2
      ;;
    --key-file)
      KEY_FILE="${2:?Thiếu đường dẫn key cho --key-file}"
      shift 2
      ;;
    --key-stdin)
      KEY_STDIN=true
      shift
      ;;
    --verify-checksum)
      VERIFY_CHECKSUM=true
      shift
      ;;
    --verify-only)
      VERIFY_ONLY=true
      shift
      ;;
    --target-db)
      TARGET_DB="${2:?Thiếu tên DB cho --target-db}"
      shift 2
      ;;
    --no-pre-backup)
      NO_PRE_BACKUP=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      echo "Unknown option: $1" >&2
      usage
      exit 1
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

if [[ ${#POSITIONAL[@]} -ge 1 && -z "${BACKUP_FILE}" ]]; then
  BACKUP_FILE="${POSITIONAL[0]}"
fi
if [[ ${#POSITIONAL[@]} -ge 2 && -z "${KEY_FILE}" ]]; then
  KEY_FILE="${POSITIONAL[1]}"
fi

if [[ -n "${LIST_TIER}" ]]; then
  command -v rclone >/dev/null 2>&1 || { echo "ERROR: Thiếu rclone" >&2; exit 1; }
  list_one_tier() {
    local t="$1"
    echo "=== ${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${t}/ ==="
    rclone lsl "${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${t}" 2>/dev/null | grep '\.sql\.gz\.age$' | sort -k4 || echo "(trống)"
  }
  case "${LIST_TIER}" in
    daily|weekly|monthly)
      list_one_tier "${LIST_TIER}"
      ;;
    all)
      list_one_tier daily
      list_one_tier weekly
      list_one_tier monthly
      ;;
    *)
      echo "ERROR: Tier không hợp lệ: ${LIST_TIER} (chọn: daily|weekly|monthly|all)" >&2
      exit 1
      ;;
  esac
  exit 0
fi

TMP_DIR=""
TMP_KEY=""
cleanup() {
  if [[ -n "${TMP_KEY}" && -f "${TMP_KEY}" ]]; then
    shred -u "${TMP_KEY}" 2>/dev/null || rm -f "${TMP_KEY}"
  fi
  if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then
    rm -rf "${TMP_DIR}"
  fi
}
trap cleanup EXIT

if [[ -n "${FROM_GDRIVE}" ]]; then
  command -v rclone >/dev/null 2>&1 || { echo "ERROR: Thiếu rclone" >&2; exit 1; }
  TMP_DIR="$(mktemp -d)"
  chmod 700 "${TMP_DIR}"

  REMOTE_REL=""
  if [[ "${FROM_GDRIVE}" == "latest" ]]; then
    LATEST_NAME="$(rclone lsf "${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${TIER}" --files-only 2>/dev/null | grep '\.sql\.gz\.age$' | sort | tail -n 1 || true)"
    if [[ -z "${LATEST_NAME}" ]]; then
      echo "ERROR: Không tìm thấy bản backup nào trong ${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${TIER}" >&2
      exit 1
    fi
    REMOTE_REL="${TIER}/${LATEST_NAME}"
  elif [[ "${FROM_GDRIVE}" == */* ]]; then
    REMOTE_REL="${FROM_GDRIVE}"
  else
    REMOTE_REL="${TIER}/${FROM_GDRIVE}"
  fi

  BASE_NAME="$(basename "${REMOTE_REL}")"
  echo "Đang tải từ Google Drive: ${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${REMOTE_REL} ..."
  rclone copyto "${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${REMOTE_REL}" "${TMP_DIR}/${BASE_NAME}" --retries 3
  rclone copyto "${RCLONE_REMOTE}:${GDRIVE_FOLDER}/${REMOTE_REL}.sha256" "${TMP_DIR}/${BASE_NAME}.sha256" --retries 2 2>/dev/null || true
  BACKUP_FILE="${TMP_DIR}/${BASE_NAME}"
fi

if [[ -z "${BACKUP_FILE}" ]]; then
  usage
  exit 1
fi
if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "ERROR: Không tìm thấy file backup: ${BACKUP_FILE}" >&2
  exit 1
fi

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  (cd "$(dirname "${BACKUP_FILE}")" && sha256sum -c "$(basename "${BACKUP_FILE}.sha256")")
elif [[ "${VERIFY_CHECKSUM}" == "true" ]]; then
  echo "ERROR: Không tìm thấy file checksum .sha256 đi kèm để xác thực." >&2
  exit 1
else
  echo "WARN: Không có file .sha256 đi kèm; bỏ qua bước kiểm tra checksum." >&2
fi

if [[ "${VERIFY_CHECKSUM}" == "true" ]]; then
  BYTES="$(wc -c < "${BACKUP_FILE}")"
  echo "Checksum OK: ${BACKUP_FILE} (${BYTES} bytes)."
  exit 0
fi

if [[ "${KEY_STDIN}" == "true" ]]; then
  KEY_DIR="/dev/shm"
  [[ -d "${KEY_DIR}" && -w "${KEY_DIR}" ]] || KEY_DIR="${TMP_DIR:-/tmp}"
  TMP_KEY="$(mktemp "${KEY_DIR}/wl-age-key.XXXXXX")"
  chmod 600 "${TMP_KEY}"
  sed '1s/^\xef\xbb\xbf//' | tr -d '\r' | grep -oE 'AGE-SECRET-KEY-1[A-Za-z0-9]+' | head -n1 > "${TMP_KEY}" || true
  if [[ ! -s "${TMP_KEY}" ]]; then
    echo "ERROR: Không tìm thấy khóa AGE-SECRET-KEY-1... hợp lệ từ stdin." >&2
    exit 1
  fi
  KEY_FILE="${TMP_KEY}"
fi

if [[ -z "${KEY_FILE}" || ! -s "${KEY_FILE}" ]]; then
  echo "ERROR: Cần cung cấp --key-file <path> hoặc --key-stdin (trừ khi dùng --verify-checksum)." >&2
  exit 1
fi

command -v age >/dev/null 2>&1 || { echo "ERROR: Thiếu công cụ 'age'" >&2; exit 1; }

if [[ "${VERIFY_ONLY}" == "true" ]]; then
  TABLES_COUNT="$(age -d -i "${KEY_FILE}" "${BACKUP_FILE}" | gunzip | grep -c '^CREATE TABLE')"
  if [[ "${TABLES_COUNT}" -lt 1 ]]; then
    echo "ERROR: Giải mã thành công nhưng không tìm thấy bảng CREATE TABLE nào trong dump." >&2
    exit 1
  fi
  echo "Verify OK: giải mã & giải nén thành công, phát hiện ${TABLES_COUNT} bảng CREATE TABLE."
  exit 0
fi

DB_HOST="${BACKUP_DB_HOST:-127.0.0.1}"
DB_PORT="${BACKUP_DB_PORT:-3306}"
DB_NAME="${TARGET_DB:-${MYSQL_DATABASE:-audio_app}}"
DB_USER="${BACKUP_DB_USER:-${MYSQL_USER:-root}}"
DB_PASS="${BACKUP_DB_PASS:-${MYSQL_PASSWORD:-${MYSQL_ROOT_PASSWORD:-}}}"

if [[ -z "${DB_PASS}" ]]; then
  echo "ERROR: Thiếu mật khẩu MySQL trong env.vps / env.backup" >&2
  exit 1
fi

if [[ "${NO_PRE_BACKUP}" == "false" && -x "${SCRIPT_DIR}/backup-db-gdrive.sh" ]]; then
  echo "Tạo bản sao lưu an toàn cục bộ trước khi ghi đè DB (${DB_NAME})..."
  "${SCRIPT_DIR}/backup-db-gdrive.sh" --local-only
fi

echo "Đang khôi phục ${BACKUP_FILE} -> ${DB_USER}@${DB_HOST}:${DB_PORT}/${DB_NAME} ..."
age -d -i "${KEY_FILE}" "${BACKUP_FILE}" \
  | gunzip \
  | MYSQL_PWD="${DB_PASS}" mysql -h "${DB_HOST}" -P "${DB_PORT}" -u "${DB_USER}" "${DB_NAME}"

echo "Restore hoàn tất vào database '${DB_NAME}'."
