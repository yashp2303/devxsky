#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build
# Stable signing identity (created once in the login keychain; see docs/security/security.md). macOS ties granted
# permissions to identifier + certificate, so they survive rebuilds. Falls back to ad-hoc ("-") if it is missing.
SIGN_ID="${DEVX_SIGN_ID:-$(security find-identity -p codesigning 2>/dev/null | awk '/"DevXDie Local Signing"/ {print $2; exit}')}"
SIGN_ID="${SIGN_ID:--}"
# Never fall back to ad-hoc when the stable identity exists: a new ad-hoc signature makes macOS forget every granted
# permission. If the keychain asks to use the key, enter the login password and click "Always Allow" (one time).
sign() {
  if [ "$SIGN_ID" = "-" ]; then codesign --force --sign - --identifier "$2" "$1"; return; fi
  codesign --force --sign "$SIGN_ID" --identifier "$2" "$1" >/dev/null 2>&1 && return
  echo "ERROR: could not sign $1 with 'DevXDie Local Signing' (keychain locked or key access denied)." >&2
  echo "       Unlock the keychain / click 'Always Allow' and run this again. Not falling back to ad-hoc (would drop permissions)." >&2
  exit 1
}
if [ ! -f .build/devx-native ] || [ native/macos/devx-native.swift -nt .build/devx-native ]; then swiftc -O native/macos/devx-native.swift -o .build/devx-native -framework AppKit -framework ApplicationServices -framework CoreGraphics -framework ScreenCaptureKit -framework VideoToolbox -framework CoreMedia
sign .build/devx-native ai.devxdie.native; fi; echo "built .build/devx-native"
# Rebuilding changes the ad-hoc signature, which macOS treats as a new app and drops granted Speech/Mic access:
# only rebuild when the source changed.
if [ ! -f .build/devx-voice ] || [ native/macos/devx-voice.swift -nt .build/devx-voice ] || [ native/macos/devx-voice-Info.plist -nt .build/devx-voice ]; then
swiftc -O native/macos/devx-voice.swift -o .build/devx-voice -framework Speech -framework AVFoundation -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/macos/devx-voice-Info.plist
sign .build/devx-voice ai.devxdie.voice
fi; echo "built .build/devx-voice"
# App-bundle wrapper: TCC attributes a bare CLI's permission request to its parent terminal/app, which aborts
# without that parent's usage strings. Launching the same binary via LaunchServices (open) makes it its own
# responsible process. Used for the one-time `request`; Electron spawns .build/devx-voice directly.
APP=.build/DevXVoice.app
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS"
cp native/macos/devx-voice-Info.plist "$APP/Contents/Info.plist"
cp .build/devx-voice "$APP/Contents/MacOS/devx-voice"
sign "$APP" ai.devxdie.voice
echo "built $APP"

# One-time migration: binaries still carrying an ad-hoc signature get the stable identity (no rebuild).
if [ "$SIGN_ID" != "-" ]; then
  for b in .build/devx-native:ai.devxdie.native .build/devx-voice:ai.devxdie.voice; do f=${b%%:*}; id=${b##*:}
    codesign -d -r- "$f" 2>&1 | grep -q "certificate leaf" || sign "$f" "$id"; done
fi
