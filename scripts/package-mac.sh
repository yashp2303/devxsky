#!/usr/bin/env bash
# Builds release/VisionSky-darwin-arm64/VisionSky.app (ad-hoc signed; for local use — not notarized).
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/build-native.sh
node scripts/build-desktop.mjs
rm -rf release && mkdir -p release/stage/native
cp .build/devx-native .build/devx-voice release/stage/native/
cp -R apps/desktop/dist apps/desktop/package.json release/stage/ 2>/dev/null
mkdir -p release/stage/apps/desktop && cp -R apps/desktop/assets release/stage/apps/desktop/
npx --yes @electron/packager release/stage VisionSky --platform=darwin --arch=arm64 --out=release --overwrite \
  --electron-version="$(node -p "require('electron/package.json').version")" \
  --extra-resource=release/stage/native --app-bundle-id=ai.devxlabs.visionsky --extend-info=apps/desktop/assets/Info.plist --icon=apps/desktop/assets/icon.icns \
  --ignore='^/native$' --osx-sign=false
APP=release/VisionSky-darwin-arm64/VisionSky.app
SIGN_ID="${DEVX_SIGN_ID:-$(security find-identity -p codesigning 2>/dev/null | awk '/"DevXDie Local Signing"/ {print $2; exit}')}"
# stable identity → Accessibility / Screen Recording / Mic / Speech grants survive repackaging
codesign --force --deep --sign "${SIGN_ID:--}" --identifier ai.devxlabs.visionsky "$APP" && codesign --verify --deep "$APP" && echo "signed (${SIGN_ID:-ad-hoc}): $APP"
du -sh "$APP"
