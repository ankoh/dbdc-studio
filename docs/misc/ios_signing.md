## iOS Signing

CI signs the iOS app of the native host and uploads it to TestFlight: DBDC Studio from `main` (channel latest), DBDC
Studio Dev from `dev`. They are two apps, as on macOS (`packages/dbdc-studio-native/src/edition.rs`), so both run side
by side on one phone with their own storage and port. It is the setup of DashQL (`../dashql/docs/misc/ios_signing.md`)
with other bundle ids, in the same Apple team, but with a certificate and an API key of its own: either project can
revoke or rotate its keys without breaking the other.

| Edition         | Branch | Bundle id         | App record       | Profile                       | Icon                                  |
| --------------- | ------ | ----------------- | ---------------- | ----------------------------- | ------------------------------------- |
| DBDC Studio     | main   | `studio.dbdc`     | Database.com     | DBDC Studio iOS App Store     | `//misc/logo:app_icon_testflight`     |
| DBDC Studio Dev | dev    | `studio.dbdc.dev` | Database.com Dev | DBDC Studio Dev iOS App Store | `//misc/logo:app_icon_testflight_dev` |

On iOS the apps are named Database.com and Database.com Dev, as their app records in App Store Connect: `APP_NAME` of
`scripts/package_ios.sh` and `scripts/ios_sim.sh`, and `Edition::name` of `src/edition.rs`. macOS stays DBDC Studio.
Stable releases (tags) have no iOS build yet. Set up on 2026-11-29: the certificate and both profiles expire on
2027-11-29.

### How CI builds and uploads

- `ios` of `.github/workflows/build_trusted.yml` imports the p12 into a keychain of the run
  (`.github/actions/import-signing-identity`), picks the profile of the edition and runs
  `//packages/dbdc-studio-native:ios_package` (`scripts/package_ios.sh`): the bundle without an Xcode project, the icon
  compiled by actool, `ITSAppUsesNonExemptEncryption = false`, a `PrivacyInfo.xcprivacy`, signed for the App Store. The
  job has `continue-on-error` until it is green once, so a failure doesn't hold back the pages and the desktop release.
- The build number (`CFBundleVersion`) has to grow per app. `main` takes the commit count, `dev` the run number of
  `on_push_dev.yml`, since dev can move back to an older commit. `.<attempt>` follows, so a re-run of all jobs uploads
  a build of its own.
- `testflight` of `.github/workflows/publish.yml` uploads the `.ipa` with `xcrun altool --upload-app` and the App
  Store Connect key of the `MACOS_STORE_*` secrets, only for the tip of the branch.

### Secrets

| Secret                             | Content                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `IOS_DISTRIBUTION_BASE64`          | the p12 of the Apple Distribution certificate and its key, base64          |
| `IOS_DISTRIBUTION_SECRET`          | the password of the p12                                                    |
| `IOS_APP_STORE_PROFILE_BASE64`     | the profile DBDC Studio iOS App Store, base64                              |
| `IOS_APP_STORE_PROFILE_DEV_BASE64` | the profile DBDC Studio Dev iOS App Store, base64                          |
| `MACOS_STORE_*`                    | the App Store Connect API key of DBDC Studio, shared with notarization     |

The p12 has to be in the format of OpenSSL's `-legacy`: `security import` on the runner rejects the AES of OpenSSL 3's
default. The certificate and both profiles expire a year after they were made: renew them before.

### Setting it up

The profile is made from the App ID and the certificate, so those come first. No registered devices and no development
profile are needed: those only install builds on a phone without TestFlight. The team and the agreements are those of
DashQL and already in place. Keep every key below in the password manager, in a scratch folder only while setting up.

1. **App IDs.** developer.apple.com/account → Certificates, IDs & Profiles → Identifiers → + → App IDs → App:
   `studio.dbdc` (description "DBDC Studio") and `studio.dbdc.dev` ("DBDC Studio Dev"), platform iOS, no capabilities.
   The macOS app has the same bundle id, but a Developer ID app needs no registered App ID, so nothing collides.
   Increased Memory Limit stays off: it raises the limit of the app's process, while the limit that matters is the one
   of the WebContent process (E6 of `../dashql/docs/reports/tauri_results.md`).
2. **Apple Distribution certificate.** One of its own, DashQL keeps its certificate. A team holds only a few Apple
   Distribution certificates; the portal refuses a new one at the limit. In a scratch directory:

   ```
   mkdir -m 700 -p ~/dbdc-studio-ios-signing && cd ~/dbdc-studio-ios-signing
   openssl genrsa -out dist.key 2048
   openssl req -new -key dist.key -out dist.csr -subj "/emailAddress=<your email>/CN=DBDC Studio Distribution/C=DE"
   ```

   developer.apple.com/account → Certificates → + → Apple Distribution → upload `dist.csr` → download
   `distribution.cer`, then:

   ```
   openssl x509 -inform DER -in distribution.cer -out dist.pem
   openssl x509 -in dist.pem -noout -subject -serial -enddate      # the serial picks it in the API
   openssl pkcs12 -export -legacy -inkey dist.key -in dist.pem -out dist-legacy.p12   # asks for the export password
   ```

   The LibreSSL of macOS has no `-legacy` and writes that format anyway.
3. **App Store profiles.** Profiles → + → Distribution → App Store Connect (not Mac App Store Connect), one per App ID
   with the certificate of step 2, named as in the table. Check a download with:

   ```
   security cms -D -i DBDC_Studio_iOS_App_Store.mobileprovision | plutil -p - | grep -E '"Name"|application-identifier|ExpirationDate'
   ```

   The application identifier is `E9YN7S4RE7.studio.dbdc` (`.dev`). `package_ios.sh` refuses a profile of another
   bundle id or one with devices. A renewed certificate or a changed capability needs new profiles.
4. **App records.** appstoreconnect.apple.com → Apps → + → New App: platform iOS, name "Database.com" (and
   "Database.com Dev"), primary language, the bundle ID of step 1 (listed once it exists), the SKU = the bundle id,
   User Access Full. The API can't create app records. A name of a record that changes changes `APP_NAME` of
   `package_ios.sh` and `ios_sim.sh` and `Edition::name` on iOS with it.
5. **API key.** One of its own, made before the steps above if they go through the API: Users and Access →
   Integrations → App Store Connect API → Team Keys → +, name "DBDC Studio CI", access App Manager (uploads, TestFlight,
   profiles and notarization). Download `AuthKey_<KEY_ID>.p8`: it can be downloaded only once. The issuer ID stands
   above the table, the same for every key of the team. It replaces the DashQL values of the three `MACOS_STORE_*`
   secrets of this repository, which also notarize the macOS app (build_signing.md).
6. **TestFlight.** In each app: TestFlight → Internal Testing → + → a group (e.g. Default) with "Enable automatic
   distribution", and the testers. Test Information: a beta description and the feedback email. Internal testers get
   every processed build without a review; external testers would also need the App Privacy questionnaire and a Beta
   App Review.
7. **Secrets.** In the folder of the downloads:

   ```
   cd ~/dbdc-studio-ios-signing
   gh secret set MACOS_STORE_ISSUER_ID -R ankoh/dbdc-studio --body "<issuer id>"
   gh secret set MACOS_STORE_KEY_ID -R ankoh/dbdc-studio --body "<key id>"
   gh secret set MACOS_STORE_KEY -R ankoh/dbdc-studio < AuthKey_<KEY_ID>.p8
   base64 -i dist-legacy.p12 | gh secret set IOS_DISTRIBUTION_BASE64 -R ankoh/dbdc-studio
   gh secret set IOS_DISTRIBUTION_SECRET -R ankoh/dbdc-studio    # prompts for the password, in a terminal of its own
   base64 -i DBDC_Studio_iOS_App_Store.mobileprovision | gh secret set IOS_APP_STORE_PROFILE_BASE64 -R ankoh/dbdc-studio
   base64 -i DBDC_Studio_Dev_iOS_App_Store.mobileprovision | gh secret set IOS_APP_STORE_PROFILE_DEV_BASE64 -R ankoh/dbdc-studio
   ```

   On Linux, `base64 -w0 <file>` in place of `base64 -i <file>`. Then keep `dist.key`, `dist-legacy.p12` with its
   password and the `.p8` in the password manager and delete `~/dbdc-studio-ios-signing`: the portal never sees the
   private key, a lost key means a new certificate. The profiles can be downloaded again.
8. **The first upload.** Push `main` (or `git push -f origin <commit>:dev`). The run shows the jobs **iOS** and
   **TestFlight**. A processed build appears in TestFlight after 5 to 30 minutes, App Store Connect mails when it is
   ready or when it was rejected. Install TestFlight on the phone and accept the invite.

### Locally, on a Mac

Xcode with an iOS simulator runtime of 27.0 or newer (Xcode → Settings → Components). The simulator shares the
loopback of the Mac, so quit the macOS app first: both hold port 43170.

```
bazel run //packages/dbdc-studio-native:run_ios_sim                    # the app in the simulator, its output here
bazel test //packages/dbdc-studio-native:ios_sim_smoke_test            # the startup of the app reports both checks ok
bazel run --config=release //packages/dbdc-studio-native:ios_package -- \
    --build-number 1 --profile ~/Downloads/DBDC_Studio_iOS_App_Store.mobileprovision \
    --identity "Apple Distribution: <name> (E9YN7S4RE7)"               # dist/ios/DBDC-Studio-<version>.ipa
```

`DBDC_STUDIO_IOS_SIMULATOR=<udid or name>` picks the simulator, else the booted iPhone. The package needs the
certificate of step 2 in the login keychain (`security find-identity -v -p codesigning` names the identity).
`xcrun altool --validate-app --type ios --file <ipa> --apiKey … --apiIssuer …` checks an `.ipa` without uploading it.

### What is known from DashQL

- iOS 27 requires the UIScene lifecycle; Tauri's runtime has it, a host of its own would crash at launch.
- A WebContent process gets only about three embedded engines (4 GiB memories each). A page reload keeps the memory of
  the stopped ones, so the page loads again in a new web view (`reload` of src/lib.rs). A relaunch always works.
- The listener of the loopback server survives a suspension. Two apps on one port: the second waits for the first.
