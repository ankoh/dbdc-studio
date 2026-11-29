#!/usr/bin/env bash
# Compile an iOS asset catalog for the simulator into a tar: Assets.car, the PNGs of iPhone and iPad, and icons.plist
# with the keys that name them in the Info.plist of the app.
set -euo pipefail

CATALOG="${1:?asset catalog}"
OUTPUT="${2:?output archive}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/dbdc-studio-ios-icons.XXXXXX")"
trap 'rm -rf "${STAGE}"' EXIT
/usr/bin/xcrun actool "${CATALOG}" --compile "${STAGE}" --platform iphonesimulator \
    --minimum-deployment-target 26.0 --target-device iphone --target-device ipad \
    --app-icon AppIcon --output-partial-info-plist "${STAGE}/icons.plist"
/usr/bin/tar -cf "${OUTPUT}" -C "${STAGE}" .
