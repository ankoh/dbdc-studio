#!/usr/bin/env bash
# The universal macOS package of the native host:
#
#   bazel run --config=release //packages/dbdc-studio-native:mac_package    # dist/native
#
# - DBDC Studio.app: the binary of both architectures (lipo in BUILD.bazel), the Info.plist with the version
#   (DBDCStudioVersion, src/system.rs), the renderer and the icon. A version of the channel dev is DBDC Studio Dev.app
#   instead (src/edition.rs): the bundle `studio.dbdc.dev` with the DEV icon, an app of its own beside DBDC Studio.
# - Signed with the Developer ID of CSC_NAME and notarized with APPLE_API_KEY (the path of the .p8), APPLE_API_KEY_ID
#   and APPLE_API_ISSUER. Without CSC_NAME it is signed ad hoc and not notarized.
# - DBDC-Studio-<version>-universal.dmg to download, .zip, and .app.tar.gz for the updater of the native host.
# - With MACOS_UPDATE_SIGNING_KEY and MACOS_UPDATE_SIGNING_SECRET (signing/lib.rs) also the .app.tar.gz.sig and
#   latest.json, the feed of the channel of the version for src/updates.rs. //tools/pack publishes them.
set -euo pipefail

RUNFILES_ROOT="${RUNFILES_DIR:-$0.runfiles}"
WORKSPACE_ROOT="${RUNFILES_ROOT}/_main"
USAGE="usage: package_macos.sh <universal app> <rlocation of version.env> <sign_update> <icon> <icon of dev>"
APP_BINARY="${1:?${USAGE}}"
VERSION_ENV="${RUNFILES_ROOT}/${2:?${USAGE}}"
SIGN_UPDATE="${3:?${USAGE}}"
ICON_MAIN="${4:?${USAGE}}"
ICON_DEV="${5:?${USAGE}}"
# The entry of the feed, FEED_TARGET of src/updates.rs
FEED_TARGET="darwin-universal"
# The prefix of the artifacts, ARTIFACT_PREFIX of tools/pack/src/release.rs
ARTIFACT_PREFIX="DBDC-Studio"
# The executable in the bundle
EXECUTABLE="dbdc-studio"

VERSION="$(awk -F= '$1=="DBDC_STUDIO_VERSION_TEXT"{print $2}' "${VERSION_ENV}")"
if [[ -z "${VERSION}" ]]; then
    echo "no DBDC_STUDIO_VERSION_TEXT in ${VERSION_ENV}" >&2
    exit 1
fi
# CFBundleShortVersionString takes up to three numbers, the full version is DBDCStudioVersion
SHORT_VERSION="${VERSION%%-*}"
# The channel is the first prerelease identifier, none is stable (bazel/versioning.bzl, src/updates.rs)
if [[ "${VERSION}" != *-* ]]; then
    CHANNEL="stable"
else
    PRERELEASE="${VERSION#*-}"
    CHANNEL="${PRERELEASE%%.*}"
fi
# The edition of the channel, src/edition.rs
if [[ "${CHANNEL}" == "dev" ]]; then
    APP_NAME="DBDC Studio Dev"
    BUNDLE_ID="studio.dbdc.dev"
    ICON="${ICON_DEV}"
else
    APP_NAME="DBDC Studio"
    BUNDLE_ID="studio.dbdc"
    ICON="${ICON_MAIN}"
fi
NAME="${ARTIFACT_PREFIX}-${VERSION}-universal"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/dbdc-studio-package.XXXXXX")"
trap 'chmod -R u+w "${STAGE}" 2>/dev/null || true; rm -rf "${STAGE}"' EXIT
APP="${STAGE}/${APP_NAME}.app"
mkdir -p "${APP}/Contents/MacOS" "${APP}/Contents/Resources"
cp "${APP_BINARY}" "${APP}/Contents/MacOS/${EXECUTABLE}"
# The runfiles are symlinks, the bundle holds the files
cp -RL "${WORKSPACE_ROOT}/packages/dbdc-studio-app/native_deploy" "${APP}/Contents/Resources/renderer"
cp "${ICON}" "${APP}/Contents/Resources/icon.icns"
cp "${WORKSPACE_ROOT}/NOTICE" "${APP}/Contents/Resources/NOTICE"
chmod -R u+w "${APP}"
chmod 755 "${APP}/Contents/MacOS/${EXECUTABLE}"
printf 'APPL????' > "${APP}/Contents/PkgInfo"
cat > "${APP}/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>${APP_NAME}</string>
    <key>CFBundleExecutable</key>
    <string>${EXECUTABLE}</string>
    <key>CFBundleIconFile</key>
    <string>icon.icns</string>
    <key>CFBundleIdentifier</key>
    <string>${BUNDLE_ID}</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>${APP_NAME}</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>${SHORT_VERSION}</string>
    <key>CFBundleVersion</key>
    <string>${VERSION}</string>
    <key>DBDCStudioVersion</key>
    <string>${VERSION}</string>
    <key>LSApplicationCategoryType</key>
    <string>public.app-category.developer-tools</string>
    <key>LSMinimumSystemVersion</key>
    <string>26.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSSupportsAutomaticGraphicsSwitching</key>
    <true/>
</dict>
</plist>
PLIST
plutil -lint "${APP}/Contents/Info.plist" >/dev/null

# The hardened runtime needs no entitlements: WebKit compiles the engine in its own processes, and the app is not
# sandboxed
if [[ -n "${CSC_NAME:-}" ]]; then
    SIGN=(codesign --force --timestamp --options runtime --sign "${CSC_NAME}")
else
    echo "CSC_NAME is not set: signed ad hoc, not notarized" >&2
    SIGN=(codesign --force --options runtime --sign -)
fi
"${SIGN[@]}" "${APP}"
codesign --verify --strict --deep "${APP}"

if [[ -n "${CSC_NAME:-}" ]]; then
    : "${APPLE_API_KEY:?a signed package is notarized, APPLE_API_KEY is not set}"
    : "${APPLE_API_KEY_ID:?APPLE_API_KEY_ID is not set}"
    : "${APPLE_API_ISSUER:?APPLE_API_ISSUER is not set}"
    ditto -c -k --keepParent "${APP}" "${STAGE}/notarize.zip"
    xcrun notarytool submit "${STAGE}/notarize.zip" --key "${APPLE_API_KEY}" --key-id "${APPLE_API_KEY_ID}" \
        --issuer "${APPLE_API_ISSUER}" --wait
    xcrun stapler staple "${APP}"
    rm "${STAGE}/notarize.zip"
fi

OUTPUT="${BUILD_WORKSPACE_DIRECTORY:-$PWD}/dist/native"
rm -rf "${OUTPUT}"
mkdir -p "${OUTPUT}"
# The updater extracts the archive and drops its first folder, DBDC Studio.app (tauri-plugin-updater)
COPYFILE_DISABLE=1 tar -czf "${OUTPUT}/${NAME}.app.tar.gz" -C "${STAGE}" "${APP_NAME}.app"
ditto -c -k --sequesterRsrc --keepParent "${APP}" "${OUTPUT}/${NAME}.zip"
mkdir "${STAGE}/dmg"
cp -R "${APP}" "${STAGE}/dmg/${APP_NAME}.app"
ln -s /Applications "${STAGE}/dmg/Applications"
hdiutil create -quiet -volname "${APP_NAME}" -srcfolder "${STAGE}/dmg" -ov -format UDZO "${OUTPUT}/${NAME}.dmg"
if [[ -n "${CSC_NAME:-}" ]]; then
    codesign --force --timestamp --sign "${CSC_NAME}" "${OUTPUT}/${NAME}.dmg"
fi
cp -R "${APP}" "${OUTPUT}/${APP_NAME}.app"

if [[ -n "${MACOS_UPDATE_SIGNING_KEY:-}" ]]; then
    "${SIGN_UPDATE}" sign "${OUTPUT}/${NAME}.app.tar.gz"
    # The archives of a release sit in releases/<version>/ of get.dbdc.studio, the feed in
    # channels/<channel>/macos/latest.json (src/updates.rs). //tools/pack publishes both and sets the URL again
    cat > "${OUTPUT}/latest.json" <<JSON
{
  "version": "${VERSION}",
  "pub_date": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "platforms": {
    "${FEED_TARGET}": {
      "url": "https://get.dbdc.studio/releases/${VERSION}/${NAME}.app.tar.gz",
      "signature": "$(cat "${OUTPUT}/${NAME}.app.tar.gz.sig")"
    }
  }
}
JSON
else
    echo "MACOS_UPDATE_SIGNING_KEY is not set: no signature and no feed for the updater" >&2
fi
echo "${OUTPUT} (${APP_NAME} ${VERSION}, universal, channel ${CHANNEL})"
