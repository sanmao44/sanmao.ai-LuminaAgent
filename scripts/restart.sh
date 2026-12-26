#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
. "$SCRIPT_DIR/launcher-common.sh"
PORT=${1:-0}
OPERATION_ID=${2:?operation id is required}
OPERATION_TOKEN=${3:?operation token is required}
case "$OPERATION_ID" in
  ????????-????-????-????-????????????) ;;
  *) printf '%s\n' '重启任务编号无效。' >&2; exit 2 ;;
esac
case "$OPERATION_ID" in
  *[!0-9a-fA-F-]*) printf '%s\n' '重启任务编号无效。' >&2; exit 2 ;;
esac
DATA_DIR=$(sanmao_data_dir "$ROOT_DIR")
LOCK_PATH="$DATA_DIR/update-staging/update.lock"
DRAIN_PATH="$DATA_DIR/runtime-draining.json"
STATUS_PATH="$DATA_DIR/runtime-restart/status.json"
BACKUP_DIR="$DATA_DIR/runtime-restart/previous-$OPERATION_ID"
STAGING_DIST_DIR=".next-runtime-restart-$OPERATION_ID"
STAGING_DIR="$ROOT_DIR/$STAGING_DIST_DIR"
BUILD_LOG_PATH="$DATA_DIR/runtime-restart/build-$OPERATION_ID.log"
RESTART_STARTED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)

write_status() {
  STATE=$1
  ERROR_TEXT=${2:-}
  ROLLED_BACK=${3:-false}
  PROGRESS_PERCENT=${4:-}
  PROGRESS_MESSAGE=${5:-}
  mkdir -p "$(dirname "$STATUS_PATH")"
  node - "$STATUS_PATH" "$OPERATION_ID" "$STATE" "$ERROR_TEXT" "$ROLLED_BACK" "$RESTART_STARTED_AT" "$PROGRESS_PERCENT" "$PROGRESS_MESSAGE" <<'NODE' >/dev/null 2>&1 || true
const fs = require('fs');
const [statusPath, operationId, state, error, rolledBack, startedAt, percentText, progressMessage] = process.argv.slice(2);
const payload = { operationId, state, startedAt, updatedAt: new Date().toISOString(), rolledBack: rolledBack === 'true' };
if (error) payload.error = error;
if (percentText !== '' && Number.isFinite(Number(percentText))) payload.progressPercent = Number(percentText);
if (progressMessage) payload.progressMessage = progressMessage;
const temporary = `${statusPath}.${operationId}.tmp`;
fs.writeFileSync(temporary, JSON.stringify(payload, null, 2));
fs.renameSync(temporary, statusPath);
NODE
}

lock_matches() {
  node - "$LOCK_PATH" "$OPERATION_ID" "$OPERATION_TOKEN" <<'NODE' >/dev/null 2>&1
const fs = require('fs');
const [lockPath, operationId, token] = process.argv.slice(2);
try {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  process.exit(lock.operationId === operationId && lock.token === token ? 0 : 1);
} catch { process.exit(1); }
NODE
}

claim_lock() {
  lock_matches || { printf '%s\n' '重启任务锁校验失败，操作已取消。' >&2; return 1; }
  node - "$LOCK_PATH" "$OPERATION_TOKEN" "$$" <<'NODE' >/dev/null 2>&1
const fs = require('fs');
const [lockPath, token, pid] = process.argv.slice(2);
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
if (lock.token !== token) process.exit(1);
lock.pid = Number(pid);
const temporary = `${lockPath}.${pid}.tmp`;
fs.writeFileSync(temporary, JSON.stringify(lock, null, 2));
fs.renameSync(temporary, lockPath);
NODE
}

remove_owned_markers() {
  if lock_matches; then rm -f "$LOCK_PATH"; fi
  node - "$DRAIN_PATH" "$OPERATION_ID" <<'NODE' >/dev/null 2>&1 || true
const fs = require('fs');
const [drainPath, operationId] = process.argv.slice(2);
try { if (JSON.parse(fs.readFileSync(drainPath, 'utf8')).operationId === operationId) fs.rmSync(drainPath, { force: true }); } catch {}
NODE
}

start_service() {
  START_SKIP_BUILD=${1:-0}
  START_FORCE_BUILD=1
  if [ "$START_SKIP_BUILD" = 1 ]; then START_FORCE_BUILD=0; fi
  if [ "$(uname -s 2>/dev/null || true)" = Darwin ] && [ -f "$SCRIPT_DIR/start-macos.sh" ]; then
    SANMAO_PORT="$PORT" SANMAO_OPERATION_TOKEN="$OPERATION_TOKEN" SANMAO_FORCE_BUILD="$START_FORCE_BUILD" SANMAO_SKIP_BUILD="$START_SKIP_BUILD" SANMAO_NONINTERACTIVE=1 SANMAO_DETACH_SERVER=1 sh "$SCRIPT_DIR/start-macos.sh" --non-interactive --detach --operation-token "$OPERATION_TOKEN"
    return $?
  fi
  if [ -f "$SCRIPT_DIR/start-linux.sh" ]; then
    SANMAO_PORT="$PORT" SANMAO_OPERATION_TOKEN="$OPERATION_TOKEN" SANMAO_FORCE_BUILD="$START_FORCE_BUILD" SANMAO_SKIP_BUILD="$START_SKIP_BUILD" SANMAO_NONINTERACTIVE=1 SANMAO_DETACH_SERVER=1 sh "$SCRIPT_DIR/start-linux.sh" --non-interactive --detach --operation-token "$OPERATION_TOKEN"
    return $?
  fi

  # Linux installations without a bundled launcher still get a safe local
  # restart: the verified build is started on the original port and readiness
  # is checked before the operation lock is released.
  if [ ! -x "$ROOT_DIR/node_modules/.bin/next" ]; then return 1; fi
  SERVER_STDOUT="$DATA_DIR/runtime-restart/server.out.log"
  SERVER_STDERR="$DATA_DIR/runtime-restart/server.err.log"
  mkdir -p "$(dirname "$SERVER_STDOUT")"
  SANMAO_RUNTIME_INSTANCE_ID=$(node -e "process.stdout.write(require('node:crypto').randomUUID())") SANMAO_BUILD_ID=$(tr -d '\r\n' < "$ROOT_DIR/.next/BUILD_ID" 2>/dev/null || true) SANMAO_NETWORK_MODE=local SANMAO_LIFECYCLE=1 nohup "$ROOT_DIR/node_modules/.bin/next" start -H 127.0.0.1 -p "$PORT" >"$SERVER_STDOUT" 2>"$SERVER_STDERR" </dev/null &
  SERVER_PID=$!
  for _ in $(seq 1 180); do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then return 1; fi
    if curl --noproxy '*' -fsS --connect-timeout 0.3 --max-time 1 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
      BUILD_ID_FILE="$ROOT_DIR/.next/BUILD_ID"
      [ -f "$BUILD_ID_FILE" ] && tr -d '\r\n' < "$BUILD_ID_FILE" > "$ROOT_DIR/.next/.sanmao-running-build-id"
      cp "$ROOT_DIR/.next/.sanmao-source-fingerprint" "$ROOT_DIR/.next/.sanmao-running-source-fingerprint"
      return 0
    fi
    sleep 1
  done
  return 1
}

rollback() {
  ERROR_TEXT=$1
  rm -rf "$STAGING_DIR"
  write_status failed "$ERROR_TEXT" false
  if [ -d "$BACKUP_DIR" ]; then
    rm -rf "$ROOT_DIR/.next"
    mv "$BACKUP_DIR" "$ROOT_DIR/.next"
    write_status rolling-back "$ERROR_TEXT" true
    if start_service 1; then
      write_status failed-rolled-back "$ERROR_TEXT" true
    else
      write_status failed "$ERROR_TEXT" false
    fi
  fi
}

cleanup() {
  remove_owned_markers
}
trap cleanup EXIT HUP INT TERM

claim_lock
write_status building '' false 0 '正在准备新版本构建，当前服务仍可使用。'

if [ "$PORT" -lt 1024 ] 2>/dev/null || [ "$PORT" -gt 65525 ] 2>/dev/null; then PORT=3210; fi
if [ "$PORT" -ge 3210 ] 2>/dev/null && [ "$PORT" -le 3220 ] 2>/dev/null; then PORT=3210; fi
export SANMAO_PORT="$PORT"

if ! (
  SANMAO_RESTART_STATUS_PATH="$STATUS_PATH" \
  SANMAO_RESTART_OPERATION_ID="$OPERATION_ID" \
  SANMAO_RESTART_BUILD_LOG_PATH="$BUILD_LOG_PATH" \
  SANMAO_RESTART_BUILD_DIST_DIR="$STAGING_DIST_DIR" \
  node "$SCRIPT_DIR/runtime-restart-build.mjs"
); then
  rollback '新版本构建失败，旧服务仍在运行'
  exit 1
fi
if [ ! -f "$STAGING_DIR/BUILD_ID" ]; then
  rollback '新版本构建产物不完整，旧服务仍在运行'
  exit 1
fi
if ! lock_matches; then
  rollback '重启任务锁在构建期间发生变化'
  exit 1
fi

write_status stopping '' false 90 '新版本已构建，正在停止旧服务。'
if ! sh "$SCRIPT_DIR/stop-macos.sh" --operation-token "$OPERATION_TOKEN"; then
  rollback '旧服务未能安全停止；当前构建尚未切换'
  exit 1
fi

BUILD_DIR="$ROOT_DIR/.next"
if [ -e "$BACKUP_DIR" ]; then rm -rf "$BACKUP_DIR"; fi
mkdir -p "$(dirname "$BACKUP_DIR")"
if [ -d "$BUILD_DIR" ]; then mv "$BUILD_DIR" "$BACKUP_DIR"; fi
mv "$STAGING_DIR" "$BUILD_DIR"

write_status starting '' false 93 '新构建已切换，正在启动服务并执行健康检查。'
if ! start_service 1; then
  rollback '新版本启动失败'
  exit 1
fi

rm -rf "$BACKUP_DIR"
write_status completed '' false 100 '服务已就绪，正在载入最新页面。'
exit 0
