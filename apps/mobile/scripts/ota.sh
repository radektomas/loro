#!/bin/bash
# Send the current main to people's phones without an App Store build.
#
#   cd apps/mobile && npm run ota -- "what changed"
#
# Reaches only installs of the SAME app version (runtimeVersion is the version
# in app.json), at their second launch after it: the first one downloads it.
#
# A NEW NATIVE PACKAGE, or any change to app.json's plugins, permissions or
# icon, needs a build and a new version. Sent this way it would crash on a
# binary that does not have it.
set -euo pipefail
cd "$(dirname "$0")/.."

message="${1:-}"
[ -n "$message" ] || { echo 'Say what changed: npm run ota -- "what changed"'; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Uncommitted changes. Commit them first."; exit 1; }
git fetch -q origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "This is not origin/main. Merge first."; exit 1; }

# EAS_BUILD_PROFILE is what stamps analytics rows "production" (app.config.ts).
# An update replaces the config the build was made with, so without it here
# everyone who took the update would vanish from the dashboard.
# Set INSIDE env:exec: with it outside, app.config.ts asks for the production
# keys before they are loaded, and stops.
export OTA_MESSAGE="$message"
npx eas-cli env:exec production \
  'EAS_BUILD_PROFILE=production npx eas-cli update --channel production --platform ios --environment production --non-interactive --message "$OTA_MESSAGE"'
