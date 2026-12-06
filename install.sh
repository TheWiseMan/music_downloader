#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="music-downloader"
SERVICE_PATH="/etc/systemd/system/${SERVICE_NAME}.service"
PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

fail() {
  printf 'Error: %s\n' "$*" >&2
  exit 1
}

usage() {
  printf 'Usage: %s [--output DIRECTORY]\n' "$0"
}

OUTPUT_DIR="${MUSIC_OUT:-}"
while (($#)); do
  case "$1" in
    -o|--output)
      [[ $# -ge 2 && -n "$2" ]] || fail "--output requires a directory."
      OUTPUT_DIR="$2"
      shift 2
      ;;
    --output=*)
      OUTPUT_DIR="${1#*=}"
      [[ -n "${OUTPUT_DIR}" ]] || fail "--output requires a directory."
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "Unknown option: $1"
      ;;
  esac
done

as_root() {
  if [[ "${EUID}" -eq 0 ]]; then
    "$@"
  else
    sudo "$@"
  fi
}

[[ "$(uname -s)" == "Linux" ]] || fail "This installer supports Linux only."
command -v systemctl >/dev/null 2>&1 || fail "systemctl is required."
[[ -f "${PROJECT_DIR}/package.json" && -f "${PROJECT_DIR}/src/index.ts" ]] ||
  fail "Run this script from a Tape Deck checkout."

if [[ "${EUID}" -eq 0 ]]; then
  SERVICE_USER="${SERVICE_USER:-${SUDO_USER:-}}"
  [[ -n "${SERVICE_USER}" ]] || fail "Run as your user, or set SERVICE_USER when running as root."
else
  SERVICE_USER="$(id -un)"
  command -v sudo >/dev/null 2>&1 || fail "sudo is required to install a system service."
fi

id "${SERVICE_USER}" >/dev/null 2>&1 || fail "Unknown service user: ${SERVICE_USER}"
[[ "${SERVICE_USER}" =~ ^[a-zA-Z0-9_.-]+$ ]] || fail "Unsupported service username: ${SERVICE_USER}"

if [[ -n "${OUTPUT_DIR}" ]]; then
  if [[ "${OUTPUT_DIR}" == "~" || "${OUTPUT_DIR}" == "~/"* ]]; then
    SERVICE_HOME="$(getent passwd "${SERVICE_USER}" | cut -d: -f6)"
    [[ -n "${SERVICE_HOME}" ]] || fail "Could not resolve the service user's home directory."
    if [[ "${OUTPUT_DIR}" == "~" ]]; then
      OUTPUT_DIR="${SERVICE_HOME}"
    else
      OUTPUT_DIR="${SERVICE_HOME}/${OUTPUT_DIR:2}"
    fi
  fi
  [[ "${OUTPUT_DIR}" == /* ]] || OUTPUT_DIR="${PROJECT_DIR}/${OUTPUT_DIR}"
  OUTPUT_DIR="$(realpath -m -- "${OUTPUT_DIR}")"
fi

BUN_BIN="$(command -v bun || true)"
[[ -n "${BUN_BIN}" ]] || fail "Bun is required. Install Bun and ensure it is on PATH."
BUN_BIN="$(realpath -e "${BUN_BIN}")"

if [[ -n "${PYTHON:-}" ]]; then
  PYTHON_BIN="$(command -v "${PYTHON}" || true)"
elif [[ -x "${PROJECT_DIR}/.venv/bin/python" ]]; then
  PYTHON_BIN="${PROJECT_DIR}/.venv/bin/python"
else
  PYTHON_BIN="$(command -v python3 || true)"
fi
[[ -n "${PYTHON_BIN}" ]] || fail "Python 3 is required."
# Keep the venv interpreter symlink so Python locates its virtual environment.
PYTHON_BIN="$(realpath -se "${PYTHON_BIN}")"
"${PYTHON_BIN}" -c 'import sys; sys.exit(sys.version_info < (3, 10))' ||
  fail "Python 3.10 or later is required."
"${PYTHON_BIN}" -c 'import yt_dlp, mutagen' >/dev/null 2>&1 ||
  fail "Python packages yt-dlp and mutagen must be installed for ${PYTHON_BIN}."
command -v ffmpeg >/dev/null 2>&1 || fail "FFmpeg must be installed and on PATH."
SERVICE_ENV_PATH="${PATH:-/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin}"

cd "${PROJECT_DIR}"
"${BUN_BIN}" install --frozen-lockfile

systemd_quote() {
  local value="$1"
  [[ "${value}" != *$'\n'* ]] || fail "Paths containing newlines are not supported."
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//%/%%}"
  printf '"%s"' "${value}"
}

systemd_working_directory() {
  local value="$1"
  [[ "${value}" != *$'\n'* && "${value}" != *$'\r'* &&
     "${value}" != *$'\t' && "${value}" != *' ' && "${value}" != *\\ ]] ||
    fail "The project path cannot contain newlines or end with whitespace or a backslash."
  value="${value//%/%%}"
  printf '%s' "${value}"
}

UNIT_FILE="$(mktemp)"
trap 'rm -f "${UNIT_FILE}"' EXIT
{
  printf '[Unit]\nDescription=Tape Deck music downloader\nAfter=network.target\n\n'
  printf '[Service]\nType=simple\nUser=%s\n' "${SERVICE_USER}"
  printf 'WorkingDirectory=%s\n' "$(systemd_working_directory "${PROJECT_DIR}")"
  printf 'Environment=NODE_ENV=production\n'
  printf 'Environment=%s\n' "$(systemd_quote "PATH=${SERVICE_ENV_PATH}")"
  printf 'Environment=%s\n' "$(systemd_quote "PYTHON=${PYTHON_BIN}")"
  if [[ -n "${OUTPUT_DIR}" ]]; then
    printf 'Environment=%s\n' "$(systemd_quote "MUSIC_OUT=${OUTPUT_DIR}")"
  fi
  printf 'ExecStart=%s src/index.ts\n' "$(systemd_quote "${BUN_BIN}")"
  printf 'Restart=on-failure\nRestartSec=5\n\n'
  printf '[Install]\nWantedBy=multi-user.target\n'
} > "${UNIT_FILE}"

as_root install -o root -g root -m 0644 "${UNIT_FILE}" "${SERVICE_PATH}"
as_root systemctl daemon-reload
as_root systemctl enable "${SERVICE_NAME}.service"
as_root systemctl restart "${SERVICE_NAME}.service"

printf 'Installed and started %s.service.\n' "${SERVICE_NAME}"
if [[ "${EUID}" -eq 0 ]]; then
  printf 'Check status: systemctl status %s.service\n' "${SERVICE_NAME}"
  printf 'View logs: journalctl -u %s.service -f\n' "${SERVICE_NAME}"
else
  printf 'Check status: sudo systemctl status %s.service\n' "${SERVICE_NAME}"
  printf 'View logs: sudo journalctl -u %s.service -f\n' "${SERVICE_NAME}"
fi
