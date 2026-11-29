#!/usr/bin/env bash
# The iOS package of the native host for TestFlight (docs/misc/ios_signing.md), a copy of the script of DashQL:
#
#   bazel run --config=release //packages/dbdc-studio-native:ios_package -- \
#       --build-number <n> --profile <x.mobileprovision> --identity "Apple Distribution: …"    # dist/ios
#
# - Database.com.app for devices, flat as every iOS bundle: the binary, the Info.plist with the version
#   (DBDCStudioVersion, src/system.rs), the renderer, the icon compiled by actool, the privacy manifest and the profile.
#   A version of the channel dev is Database.com Dev (src/edition.rs): the bundle `studio.dbdc.dev` and the DEV icon, an
#   app of its own beside Database.com, as on macOS. The names are those of the app records in App Store Connect and
#   of `Edition::name` on iOS; macOS stays DBDC Studio.
# - --build-number is CFBundleVersion, which App Store Connect wants higher than the last upload of the app. The version
#   counts the commits since the last tag only, and dev can move back, so CI passes the number
#   (.github/workflows/build_trusted.yml).
# - Signed for the App Store with the Apple Distribution identity of a keychain and the App Store profile of the bundle
#   id, which the script checks. There is no Xcode project: the keys that Xcode writes into the Info.plist (DT*) come
#   from the installed Xcode, App Store Connect refuses a bundle without them.
# - dist/ios/DBDC-Studio-<version>.ipa, which CI uploads to TestFlight (.github/workflows/publish.yml).
set -euo pipefail

USAGE="usage: package_ios.sh <binary> <version.env> <renderer> <icon> <icon of dev> --build-number <n> --profile <path> --identity <name>"
BINARY="${1:?${USAGE}}"
VERSION_ENV="${2:?${USAGE}}"
RENDERER="${3:?${USAGE}}"
ICON_MAIN="${4:?${USAGE}}"
ICON_DEV="${5:?${USAGE}}"
shift 5
BUILD_NUMBER=""
PROFILE=""
IDENTITY=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --build-number) BUILD_NUMBER="${2:?${USAGE}}"; shift 2 ;;
        --profile) PROFILE="${2:?${USAGE}}"; shift 2 ;;
        --identity) IDENTITY="${2:?${USAGE}}"; shift 2 ;;
        *) echo "unknown argument $1, ${USAGE}" >&2; exit 1 ;;
    esac
done
if [[ -z "${BUILD_NUMBER}" || -z "${PROFILE}" || -z "${IDENTITY}" ]]; then
    echo "${USAGE}" >&2
    exit 1
fi
# One to three numbers, as App Store Connect takes CFBundleVersion
if [[ ! "${BUILD_NUMBER}" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]]; then
    echo "--build-number ${BUILD_NUMBER} isn't one to three numbers separated by dots" >&2
    exit 1
fi
# bazel run starts in the runfiles, the paths of the caller are relative to the workspace
if [[ "${PROFILE}" != /* ]]; then PROFILE="${BUILD_WORKSPACE_DIRECTORY:-$PWD}/${PROFILE}"; fi

# The deployment target, --ios_minimum_os of .bazelrc
MINIMUM_OS="27.0"

VERSION="$(awk -F= '$1=="DBDC_STUDIO_VERSION_TEXT"{print $2}' "${VERSION_ENV}")"
if [[ -z "${VERSION}" ]]; then
    echo "no DBDC_STUDIO_VERSION_TEXT in ${VERSION_ENV}" >&2
    exit 1
fi
# CFBundleShortVersionString takes up to three numbers, the full version is DBDCStudioVersion
SHORT_VERSION="${VERSION%%-*}"
# The channel is the first prerelease identifier, none is stable (bazel/versioning.bzl, src/edition.rs)
if [[ "${VERSION}" != *-* ]]; then
    CHANNEL="stable"
else
    PRERELEASE="${VERSION#*-}"
    CHANNEL="${PRERELEASE%%.*}"
fi
# The edition of the channel, src/edition.rs
if [[ "${CHANNEL}" == "dev" ]]; then
    APP_NAME="Database.com Dev"
    BUNDLE_ID="studio.dbdc.dev"
    ICON="${ICON_DEV}"
else
    APP_NAME="Database.com"
    BUNDLE_ID="studio.dbdc"
    ICON="${ICON_MAIN}"
fi
# The name of the binary, as on macOS (scripts/package_macos.sh), and the prefix of the artifacts
EXECUTABLE="dbdc-studio"
ARTIFACT_PREFIX="DBDC-Studio"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/dbdc-studio-ios-package.XXXXXX")"
trap 'chmod -R u+w "${STAGE}" 2>/dev/null || true; rm -rf "${STAGE}"' EXIT

# The profile: an App Store profile of the bundle id, the entitlements of the signature are taken from it
security cms -D -i "${PROFILE}" > "${STAGE}/profile.plist"
profile_value() { /usr/libexec/PlistBuddy -c "Print :$1" "${STAGE}/profile.plist"; }
TEAM_ID="$(profile_value TeamIdentifier:0)"
APPLICATION_ID="$(profile_value Entitlements:application-identifier)"
if [[ "${APPLICATION_ID}" != "${TEAM_ID}.${BUNDLE_ID}" ]]; then
    echo "the profile $(profile_value Name) is for ${APPLICATION_ID}, ${APP_NAME} is ${TEAM_ID}.${BUNDLE_ID}" >&2
    exit 1
fi
if [[ "$(profile_value Entitlements:get-task-allow)" != "false" ]] \
    || /usr/libexec/PlistBuddy -c "Print :ProvisionedDevices" "${STAGE}/profile.plist" >/dev/null 2>&1; then
    echo "the profile $(profile_value Name) isn't an App Store profile" >&2
    exit 1
fi

# The bundle is flat: the binary, the Info.plist and the resources side by side. The resource folder of Tauri is the
# bundle, the app finds the renderer in it (src/lib.rs)
APP="${STAGE}/Payload/${APP_NAME}.app"
mkdir -p "${APP}"
cp "${BINARY}" "${APP}/${EXECUTABLE}"
cp -RL "${RENDERER}" "${APP}/renderer"
cp "${PROFILE}" "${APP}/embedded.mobileprovision"
# The files of Bazel are read only
chmod -R u+w "${APP}"
chmod 755 "${APP}/${EXECUTABLE}"

# The icon: one 1024 point image in an asset catalog, actool makes the sizes of iPhone and iPad and the keys of the
# Info.plist that name them
ICONSET="${STAGE}/Assets.xcassets/AppIcon.appiconset"
mkdir -p "${ICONSET}"
cp "${ICON}" "${ICONSET}/icon.png"
cat > "${STAGE}/Assets.xcassets/Contents.json" <<'JSON'
{ "info": { "author": "xcode", "version": 1 } }
JSON
cat > "${ICONSET}/Contents.json" <<'JSON'
{
  "images": [{ "filename": "icon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024" }],
  "info": { "author": "xcode", "version": 1 }
}
JSON
xcrun actool "${STAGE}/Assets.xcassets" --compile "${APP}" --platform iphoneos \
    --minimum-deployment-target "${MINIMUM_OS}" --target-device iphone --target-device ipad --app-icon AppIcon \
    --output-partial-info-plist "${STAGE}/icon.plist" --errors --warnings --output-format human-readable-text

# The keys that Xcode writes about the SDK and itself
SDK_VERSION="$(xcrun --sdk iphoneos --show-sdk-version)"
SDK_BUILD="$(xcrun --sdk iphoneos --show-sdk-build-version)"
# An SDK below the deployment target builds, but App Store Connect warns (ITMS-90725) and later refuses it
if [[ "${SDK_VERSION%%.*}" -lt "${MINIMUM_OS%%.*}" ]]; then
    echo "the iOS SDK ${SDK_VERSION} is older than the deployment target ${MINIMUM_OS}: select Xcode ${MINIMUM_OS%%.*} or newer" >&2
    exit 1
fi
XCODE_VERSION="$(xcodebuild -version | awk '/^Xcode/ { print $2 }')"
XCODE_BUILD="$(xcodebuild -version | awk '/^Build version/ { print $3 }')"
# 27.1 is 2710, 26.0.1 is 2601
IFS=. read -r XCODE_MAJOR XCODE_MINOR XCODE_PATCH <<<"${XCODE_VERSION}"
DT_XCODE="$(printf '%d%d%d' "${XCODE_MAJOR}" "${XCODE_MINOR:-0}" "${XCODE_PATCH:-0}")"
MACHINE_BUILD="$(sw_vers -buildVersion)"

cat > "${APP}/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>BuildMachineOSBuild</key>
    <string>${MACHINE_BUILD}</string>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>${APP_NAME}</string>
    <key>CFBundleExecutable</key>
    <string>${EXECUTABLE}</string>
    <key>CFBundleIconName</key>
    <string>AppIcon</string>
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
    <key>CFBundleSupportedPlatforms</key>
    <array>
        <string>iPhoneOS</string>
    </array>
    <key>CFBundleVersion</key>
    <string>${BUILD_NUMBER}</string>
    <key>DTCompiler</key>
    <string>com.apple.compilers.llvm.clang.1_0</string>
    <key>DTPlatformBuild</key>
    <string>${SDK_BUILD}</string>
    <key>DTPlatformName</key>
    <string>iphoneos</string>
    <key>DTPlatformVersion</key>
    <string>${SDK_VERSION}</string>
    <key>DTSDKBuild</key>
    <string>${SDK_BUILD}</string>
    <key>DTSDKName</key>
    <string>iphoneos${SDK_VERSION}</string>
    <key>DTXcode</key>
    <string>${DT_XCODE}</string>
    <key>DTXcodeBuild</key>
    <string>${XCODE_BUILD}</string>
    <key>DBDCStudioVersion</key>
    <string>${VERSION}</string>
    <key>ITSAppUsesNonExemptEncryption</key>
    <false/>
    <key>LSRequiresIPhoneOS</key>
    <true/>
    <key>MinimumOSVersion</key>
    <string>${MINIMUM_OS}</string>
    <key>UIDeviceFamily</key>
    <array>
        <integer>1</integer>
        <integer>2</integer>
    </array>
    <key>UILaunchScreen</key>
    <dict/>
    <key>UIRequiredDeviceCapabilities</key>
    <array>
        <string>arm64</string>
    </array>
    <key>UISupportedInterfaceOrientations</key>
    <array>
        <string>UIInterfaceOrientationPortrait</string>
        <string>UIInterfaceOrientationLandscapeLeft</string>
        <string>UIInterfaceOrientationLandscapeRight</string>
    </array>
    <key>UISupportedInterfaceOrientations~ipad</key>
    <array>
        <string>UIInterfaceOrientationPortrait</string>
        <string>UIInterfaceOrientationPortraitUpsideDown</string>
        <string>UIInterfaceOrientationLandscapeLeft</string>
        <string>UIInterfaceOrientationLandscapeRight</string>
    </array>
</dict>
</plist>
PLIST
# CFBundleIcons and CFBundleIcons~ipad of actool
/usr/libexec/PlistBuddy -c "Merge ${STAGE}/icon.plist" "${APP}/Info.plist" >/dev/null
plutil -lint "${APP}/Info.plist" >/dev/null

# The privacy manifest: no tracking, no data collected. The reasons are those of the APIs that the binary calls through
# Rust's std and tokio: the times of files (metadata of the storage, in the container of the app) and the time since
# boot (Instant)
cat > "${APP}/PrivacyInfo.xcprivacy" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>NSPrivacyTracking</key>
    <false/>
    <key>NSPrivacyTrackingDomains</key>
    <array/>
    <key>NSPrivacyCollectedDataTypes</key>
    <array/>
    <key>NSPrivacyAccessedAPITypes</key>
    <array>
        <dict>
            <key>NSPrivacyAccessedAPIType</key>
            <string>NSPrivacyAccessedAPICategoryFileTimestamp</string>
            <key>NSPrivacyAccessedAPITypeReasons</key>
            <array>
                <string>C617.1</string>
            </array>
        </dict>
        <dict>
            <key>NSPrivacyAccessedAPIType</key>
            <string>NSPrivacyAccessedAPICategorySystemBootTime</string>
            <key>NSPrivacyAccessedAPITypeReasons</key>
            <array>
                <string>35F9.1</string>
            </array>
        </dict>
    </array>
</dict>
</plist>
PLIST
plutil -lint "${APP}/PrivacyInfo.xcprivacy" >/dev/null

# The entitlements of an App Store build: the app id and team of the profile, no debugger, TestFlight
cat > "${STAGE}/entitlements.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>application-identifier</key>
    <string>${APPLICATION_ID}</string>
    <key>beta-reports-active</key>
    <true/>
    <key>com.apple.developer.team-identifier</key>
    <string>${TEAM_ID}</string>
    <key>get-task-allow</key>
    <false/>
</dict>
</plist>
PLIST
codesign --force --sign "${IDENTITY}" --entitlements "${STAGE}/entitlements.plist" --generate-entitlement-der "${APP}"
codesign --verify --strict "${APP}"

OUTPUT="${BUILD_WORKSPACE_DIRECTORY:-$PWD}/dist/ios"
rm -rf "${OUTPUT}"
mkdir -p "${OUTPUT}"
IPA="${OUTPUT}/${ARTIFACT_PREFIX}-${VERSION}.ipa"
(cd "${STAGE}" && zip -qry -X "${IPA}" Payload)
echo "${IPA} (${APP_NAME} ${VERSION}, build ${BUILD_NUMBER}, channel ${CHANNEL})"
