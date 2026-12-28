#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TARGET="$(cd app/src-tauri && rustc -vV | sed -n 's/^host: //p')"
case "$TARGET" in
  x86_64-apple-darwin) BUN_TARGET="bun-darwin-x64"; DAEMON_NAME="litecode-daemon" ;;
  aarch64-apple-darwin) BUN_TARGET="bun-darwin-arm64"; DAEMON_NAME="litecode-daemon" ;;
  x86_64-unknown-linux-gnu) BUN_TARGET="bun-linux-x64"; DAEMON_NAME="litecode-daemon" ;;
  aarch64-unknown-linux-gnu) BUN_TARGET="bun-linux-arm64"; DAEMON_NAME="litecode-daemon" ;;
  x86_64-pc-windows-msvc) BUN_TARGET="bun-windows-x64"; DAEMON_NAME="litecode-daemon.exe" ;;
  *) echo "Unsupported host: $TARGET" >&2; exit 1 ;;
esac

echo "==> staging daemon sidecar for $TARGET"
mkdir -p app/src-tauri/resources/bin
(cd daemon && bun install && bun build --compile --minify --target="$BUN_TARGET" --outfile "$ROOT/app/src-tauri/resources/bin/$DAEMON_NAME" src/main.ts)
chmod +x "app/src-tauri/resources/bin/$DAEMON_NAME" 2>/dev/null || true

echo "==> starting tauri dev (daemon runs from TypeScript source in debug builds)"
(cd app && bun install && bunx tauri dev)
