#!/usr/bin/env bash
# actool compiled both catalogs for iPhone and iPad, and their keys merge into the Info.plist of an app without
# touching its other keys.
set -euo pipefail

for archive in "$@"; do
    STAGE="${TEST_TMPDIR}/$(basename "${archive}" .tar)"
    mkdir -p "${STAGE}"
    /usr/bin/tar -xf "${archive}" -C "${STAGE}"
    [[ -s "${STAGE}/Assets.car" ]]
    [[ -s "${STAGE}/AppIcon60x60@2x.png" ]]
    [[ -s "${STAGE}/AppIcon76x76@2x~ipad.png" ]]
    for key in CFBundleIcons 'CFBundleIcons~ipad'; do
        [[ "$(/usr/libexec/PlistBuddy -c "Print :${key}:CFBundlePrimaryIcon:CFBundleIconName" "${STAGE}/icons.plist")" == AppIcon ]]
        files="$(/usr/libexec/PlistBuddy -c "Print :${key}:CFBundlePrimaryIcon:CFBundleIconFiles" "${STAGE}/icons.plist")"
        [[ "${files}" == *AppIcon* ]]
    done

    /usr/bin/plutil -create xml1 "${STAGE}/Info.plist"
    /usr/libexec/PlistBuddy -c 'Add :CFBundleIdentifier string studio.dbdc' "${STAGE}/Info.plist"
    /usr/libexec/PlistBuddy -c "Merge ${STAGE}/icons.plist" "${STAGE}/Info.plist"
    [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "${STAGE}/Info.plist")" == studio.dbdc ]]
    [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName' "${STAGE}/Info.plist")" == AppIcon ]]
done
