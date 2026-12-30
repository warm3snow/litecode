#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

TARGET="${1:-}"
if [[ -z "$TARGET" ]]; then
  TARGET="$(cd app/src-tauri && rustc -vV | sed -n 's/^host: //p')"
fi

VERSION="$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' app/src-tauri/tauri.conf.json | head -1)"
BUNDLES="${LITECODE_BUNDLES:-}"

case "$TARGET" in
  x86_64-apple-darwin)
    BUN_TARGET="bun-darwin-x64"; DAEMON_NAME="litecode-daemon"; PLATFORM="macos-x64"; BUNDLES="${BUNDLES:-app,dmg}" ;;
  aarch64-apple-darwin)
    BUN_TARGET="bun-darwin-arm64"; DAEMON_NAME="litecode-daemon"; PLATFORM="macos-arm64"; BUNDLES="${BUNDLES:-app,dmg}" ;;
  x86_64-unknown-linux-gnu)
    BUN_TARGET="bun-linux-x64"; DAEMON_NAME="litecode-daemon"; PLATFORM="linux-x64"; BUNDLES="${BUNDLES:-deb,appimage}" ;;
  aarch64-unknown-linux-gnu)
    BUN_TARGET="bun-linux-arm64"; DAEMON_NAME="litecode-daemon"; PLATFORM="linux-arm64"; BUNDLES="${BUNDLES:-deb,appimage}" ;;
  x86_64-pc-windows-msvc)
    BUN_TARGET="bun-windows-x64"; DAEMON_NAME="litecode-daemon.exe"; PLATFORM="windows-x64"; BUNDLES="${BUNDLES:-nsis}" ;;
  *)
    echo "Unsupported target: $TARGET" >&2
    echo "Supported: x86_64-apple-darwin, aarch64-apple-darwin, x86_64-unknown-linux-gnu, aarch64-unknown-linux-gnu, x86_64-pc-windows-msvc" >&2
    exit 1 ;;
esac

echo "==> Litecode $VERSION · $TARGET ($PLATFORM)"
echo "==> [1/4] install daemon dependencies and run tests"
(cd daemon && bun install && bun test)

echo "==> [2/4] compile daemon sidecar ($BUN_TARGET)"
(cd daemon && bun build --compile --minify --target="$BUN_TARGET" --outfile "$ROOT/daemon/dist/$DAEMON_NAME" src/main.ts)

mkdir -p app/src-tauri/resources/bin
rm -f "app/src-tauri/resources/bin/$DAEMON_NAME" "app/src-tauri/resources/bin/$DAEMON_NAME.gz"
cp "daemon/dist/$DAEMON_NAME" "app/src-tauri/resources/bin/$DAEMON_NAME"
chmod +x "app/src-tauri/resources/bin/$DAEMON_NAME" 2>/dev/null || true
bun run scripts/compress-sidecar.ts "app/src-tauri/resources/bin/$DAEMON_NAME" "app/src-tauri/resources/bin/$DAEMON_NAME.gz"
rm -f "app/src-tauri/resources/bin/$DAEMON_NAME"

echo "==> [3/4] build Tauri desktop app ($BUNDLES)"
# Prefer /usr/bin so macOS uses the system xattr (some Homebrew builds lack `xattr -r`).
(cd app && PATH="/usr/bin:$PATH" bun install && PATH="/usr/bin:$PATH" bun run typecheck && PATH="/usr/bin:$PATH" bunx tauri build --target "$TARGET" --bundles "$BUNDLES")

echo "==> [4/4] collect artifacts"
mkdir -p release
TARGET_DIR="app/src-tauri/target/$TARGET/release/bundle"

if [[ "$TARGET" == *apple-darwin ]]; then
  APP_PATH="$(find "$TARGET_DIR/macos" -maxdepth 1 -name '*.app' 2>/dev/null | head -1 || true)"
  if [[ -n "$APP_PATH" ]]; then
    (cd "$(dirname "$APP_PATH")" && rm -f "$ROOT/release/litecode-${VERSION}-${PLATFORM}.app.zip" && zip -qry "$ROOT/release/litecode-${VERSION}-${PLATFORM}.app.zip" "$(basename "$APP_PATH")")
  fi
  DMG_PATH="$(find "$TARGET_DIR/dmg" -maxdepth 1 -name '*.dmg' 2>/dev/null | head -1 || true)"
  if [[ -n "$DMG_PATH" ]]; then
    cp "$DMG_PATH" "release/litecode-${VERSION}-${PLATFORM}.dmg"
  fi
elif [[ "$TARGET" == *linux-gnu ]]; then
  for file in "$TARGET_DIR"/deb/*.deb "$TARGET_DIR"/appimage/*.AppImage; do
    if [[ -f "$file" ]]; then
      ext="${file##*.}"
      cp "$file" "release/litecode-${VERSION}-${PLATFORM}.${ext}"
    fi
  done
elif [[ "$TARGET" == *windows-msvc ]]; then
  SETUP_PATH="$(find "$TARGET_DIR/nsis" -maxdepth 1 -name '*-setup.exe' 2>/dev/null | head -1 || true)"
  if [[ -n "$SETUP_PATH" ]]; then
    cp "$SETUP_PATH" "release/litecode-${VERSION}-${PLATFORM}-setup.exe"
  fi
fi

echo
echo "Artifacts in release/:"
ls -lh release || true
