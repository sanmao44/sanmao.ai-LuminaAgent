#!/usr/bin/env sh
set -e
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
ROOT_DIR=$SCRIPT_DIR
cd "$ROOT_DIR"
. "$SCRIPT_DIR/scripts/launcher-common.sh"
. "$SCRIPT_DIR/scripts/free-relay-common.sh"
if [ -z "${SANMAO_DATA_DIR:-}" ] && [ -z "${SANMAO_INSTALL_MODE:-}" ] && [ -z "${SANMAO_INSTALLED:-}" ] && [ ! -e "$ROOT_DIR/.git" ]; then
  SANMAO_INSTALL_MODE=installed
  export SANMAO_INSTALL_MODE
fi
NODE_RUNTIME_BIN=`sanmao_data_dir "$ROOT_DIR"`
if [ -f "$SCRIPT_DIR/scripts/ensure-node-runtime.sh" ]; then
  if ! NODE_RUNTIME_BIN=`sh "$SCRIPT_DIR/scripts/ensure-node-runtime.sh" --data-dir "$NODE_RUNTIME_BIN" --print-bin 2>/dev/null`; then
    printf '%s\n' '没有可用的 Node.js，应用内 Node.js 自动准备失败。请检查网络后重新启动。' >&2
    exit 1
  fi
  if [ -n "$NODE_RUNTIME_BIN" ] && [ -x "$NODE_RUNTIME_BIN/node" ]; then
    PATH="$NODE_RUNTIME_BIN:$PATH"
    export PATH
  else
    printf '%s\n' 'Node.js 运行时路径无效，无法启动 SANMAO.AI。' >&2
    exit 1
  fi
fi
DEPENDENCY_FINGERPRINT=`node -e 'const fs=require("fs");const crypto=require("crypto");const p=JSON.parse(fs.readFileSync("package.json","utf8"));const lines=[];for(const s of ["dependencies","optionalDependencies","peerDependencies","devDependencies"]){const d=p[s]||{};for(const n of Object.keys(d).sort())lines.push(s+"/"+n+"@"+d[n]);}process.stdout.write(crypto.createHash("sha256").update(lines.join("\n")).digest("hex").toUpperCase());' 2>/dev/null || true`
STORED_DEPENDENCY_FINGERPRINT=`cat node_modules/.sanmao-deps.sha256 2>/dev/null | tr -d '\r\n' || true`
if [ ! -x node_modules/.bin/next ] || [ ! -x node_modules/ffmpeg-static/ffmpeg ] || [ ! -f node_modules/typescript/package.json ] || [ ! -f node_modules/@types/node/package.json ] || [ ! -f node_modules/@types/react/package.json ] || [ ! -f node_modules/@types/react-dom/package.json ] || [ -z "$DEPENDENCY_FINGERPRINT" ] || [ "$STORED_DEPENDENCY_FINGERPRINT" != "$DEPENDENCY_FINGERPRINT" ]; then
  # Incremental sync: npm ci would delete node_modules and the downloaded FFmpeg binary.
  if [ -f package-lock.json ] && [ ! -d node_modules ]; then npm ci --include=dev --prefer-offline; else npm install --include=dev --prefer-offline; fi
  printf '%s' "$DEPENDENCY_FINGERPRINT" > node_modules/.sanmao-deps.sha256
fi
PORT="${SANMAO_PORT:-3210}"
case "$PORT" in
  ''|*[!0-9]*) PORT=3210 ;;
esac
if [ "$PORT" -lt 1024 ] || [ "$PORT" -gt 65525 ]; then PORT=3210; fi
if [ "$PORT" -ge 3210 ] && [ "$PORT" -le 3220 ]; then PORT=3210; fi
SOURCE_MARKER="$ROOT_DIR/.next/.sanmao-source-fingerprint"
CURRENT_SOURCE=$(node "$SCRIPT_DIR/scripts/source-fingerprint.mjs" --root "$ROOT_DIR")
BUILT_SOURCE=$(tr -d '\r\n' < "$SOURCE_MARKER" 2>/dev/null || true)
if [ ! -f .next/BUILD_ID ] || [ -z "$CURRENT_SOURCE" ] || [ "$CURRENT_SOURCE" != "$BUILT_SOURCE" ]; then
  if curl --noproxy '*' -fsS --connect-timeout 0.3 --max-time 1 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    printf '%s\n' '已有服务正在运行，请从应用内重启以安全更新。' >&2
    exit 1
  fi
  npm run build
  printf '%s\n' "$CURRENT_SOURCE" > "$SOURCE_MARKER"
fi
resolve_provider_config_dir() {
  CONFIG_DIR="${SANMAO_PROVIDER_CONFIG_DIR:-${SANMAO_DATA_DIR:-}}"
  if [ -n "$CONFIG_DIR" ]; then
    case "$CONFIG_DIR" in
      /*) printf '%s' "$CONFIG_DIR" ;;
      *) printf '%s/%s' "$ROOT_DIR" "$CONFIG_DIR" ;;
    esac
    return 0
  fi
  case "${SANMAO_PORTABLE:-}:${SANMAO_DATA_MODE:-}:${SANMAO_INSTALL_MODE:-}:${SANMAO_INSTALLED:-}" in
    1::*|true::*|TRUE::*|yes::*|YES::*|on::*|*:portable:*:*|*:*:installed:*|*:*:*:1|*:*:*:true|*:*:*:TRUE|*:*:*:yes|*:*:*:YES|*:*:*:on|*:*:*:ON)
      sanmao_data_dir "$ROOT_DIR"
      return 0 ;;
  esac
  COMMON_DIR=`git -C "$ROOT_DIR" rev-parse --git-common-dir 2>/dev/null || true`
  if [ -n "$COMMON_DIR" ]; then
    case "$COMMON_DIR" in
      /*) ;;
      *) COMMON_DIR="$ROOT_DIR/$COMMON_DIR" ;;
    esac
    COMMON_DIR=`CDPATH= cd -- "$COMMON_DIR" 2>/dev/null && pwd || true`
    case "$COMMON_DIR" in
      */.git) printf '%s/.data' "${COMMON_DIR%/.git}"; return 0 ;;
    esac
  fi
  printf '%s/.data' "$ROOT_DIR"
}

export SANMAO_PROVIDER_CONFIG_DIR=`resolve_provider_config_dir`
if [ -z "${SANMAO_DEFAULT_MEDIA_RELAY_URL:-}" ]; then
  SANMAO_DEFAULT_MEDIA_RELAY_URL=$(node "$SCRIPT_DIR/scripts/media-relay-policy.mjs" --print-default-relay-url 2>/dev/null || true)
  if [ -n "$SANMAO_DEFAULT_MEDIA_RELAY_URL" ]; then export SANMAO_DEFAULT_MEDIA_RELAY_URL; fi
fi
DATA_ROOT="$SANMAO_PROVIDER_CONFIG_DIR"
MEDIA_RELAY_REQUIRED=0
if [ -f "$DATA_ROOT/state.json" ] && node "$SCRIPT_DIR/scripts/media-relay-policy.mjs" "$DATA_ROOT/state.json"; then
  MEDIA_RELAY_REQUIRED=1
fi
SHARED_MEDIA_RELAY_CONFIGURED=0
if node "$SCRIPT_DIR/scripts/media-relay-policy.mjs" --has-default-relay; then
  SHARED_MEDIA_RELAY_CONFIGURED=1
fi
case "${SANMAO_MEDIA_RELAY_URL:-}" in
  https://*.trycloudflare.com|https://*.trycloudflare.com/) unset SANMAO_MEDIA_RELAY_URL ;;
esac
FREE_RELAY_REQUESTED=0
if free_relay_should_start "$MEDIA_RELAY_REQUIRED" "${SANMAO_MEDIA_RELAY_URL:-}" "$SHARED_MEDIA_RELAY_CONFIGURED"; then FREE_RELAY_REQUESTED=1; fi
if [ "$FREE_RELAY_REQUESTED" -eq 1 ]; then
  free_relay_ensure_upload_token || { printf '%s\n' '无法为免费媒体中转生成临时授权。' >&2; exit 1; }
  unset SANMAO_RELAY_MODE SANMAO_RELAY_PUBLIC_BASE_URL SANMAO_RELAY_FAILOVER_ENABLED
  export SANMAO_RELAY_MODE=1
  export SANMAO_RELAY_FAILOVER_ENABLED=1
  case "${SANMAO_MEDIA_RELAY_URL:-}" in
    https://*.trycloudflare.com|https://*.trycloudflare.com/) unset SANMAO_MEDIA_RELAY_URL ;;
  esac
  free_relay_stop "$ROOT_DIR"
  printf '%s\n' '正在准备免费媒体中转通道（首次运行会自动下载组件）…'
else
  unset SANMAO_RELAY_MODE SANMAO_RELAY_PUBLIC_BASE_URL SANMAO_RELAY_FAILOVER_ENABLED
  case "${SANMAO_MEDIA_RELAY_URL:-}" in
    https://*.trycloudflare.com|https://*.trycloudflare.com/) unset SANMAO_MEDIA_RELAY_URL ;;
  esac
  free_relay_stop "$ROOT_DIR"
  if [ "$MEDIA_RELAY_REQUIRED" -eq 1 ] && [ "$SHARED_MEDIA_RELAY_CONFIGURED" -eq 1 ]; then
    printf '%s\n' '已配置共享媒体中转，跳过本机临时通道。'
  elif [ "$MEDIA_RELAY_REQUIRED" -eq 1 ] && [ -n "${SANMAO_MEDIA_RELAY_URL:-}" ]; then
    printf '%s\n' '已配置自定义媒体中转地址，跳过本机临时通道。'
  fi
fi
export SANMAO_LIFECYCLE=1
SANMAO_BUILD_ID=$(tr -d '\r\n' < "$ROOT_DIR/.next/BUILD_ID" 2>/dev/null || true)
export SANMAO_BUILD_ID
RELAY_WATCH_PID=''
SERVER_PID=''
cleanup() {
  if [ -n "${RELAY_WATCH_PID:-}" ]; then kill "$RELAY_WATCH_PID" 2>/dev/null || true; wait "$RELAY_WATCH_PID" 2>/dev/null || true; fi
  free_relay_stop "$ROOT_DIR"
}
trap cleanup EXIT
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$PORT" &
SERVER_PID=$!
READY=0
ATTEMPT=0
while [ $ATTEMPT -lt 150 ]; do
  ATTEMPT=$((ATTEMPT + 1))
  sleep 0.2
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
  if curl --noproxy '*' -fsS --connect-timeout 0.3 --max-time 1 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then READY=1; break; fi
done
if [ "$READY" -ne 1 ]; then
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  printf '%s\n' 'SANMAO.AI 服务启动超时。' >&2
  exit 1
fi
if [ "$FREE_RELAY_REQUESTED" -eq 1 ]; then
  if RELAY_URL=$(free_relay_start "$ROOT_DIR" "$PORT"); then
    export SANMAO_RELAY_MODE=1
    export SANMAO_RELAY_FAILOVER_ENABLED=1
    export SANMAO_RELAY_PUBLIC_BASE_URL="$RELAY_URL"
    export SANMAO_MEDIA_RELAY_URL="$RELAY_URL"
  else
    printf '%s\n' '免费媒体中转通道暂时不可用；后台将继续自动重试。'
  fi
  free_relay_watch "$ROOT_DIR" "$SERVER_PID" "$PORT" &
  RELAY_WATCH_PID=$!
fi
wait "$SERVER_PID"
