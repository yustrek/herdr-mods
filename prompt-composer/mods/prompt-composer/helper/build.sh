#!/bin/sh
# Build VoiceInput.app from this folder into $1 (ad-hoc signed).
set -eu
src="$(cd "$(dirname "$0")" && pwd)"; app="$1/VoiceInput.app"
xcode-select -p >/dev/null 2>&1 || { echo "NO_CLT" >&2; exit 3; }
tmp="$1/.build-$$"; rm -rf "$tmp"; mkdir -p "$tmp/Contents/MacOS"
cp "$src/Info.plist" "$tmp/Contents/Info.plist"
swiftc -O -swift-version 5 -o "$tmp/Contents/MacOS/VoiceInput" "$src/VoiceInput.swift" || {
  echo "swiftc failed. Command Line Tools older than macOS 26 lack SpeechAnalyzer: update them in System Settings > General > Software Update (or softwareupdate --list)." >&2
  rm -rf "$tmp"; exit 4
}
codesign --force --sign - --identifier local.herdr.prompt-composer "$tmp"
rm -rf "$app"; mv "$tmp" "$app"
