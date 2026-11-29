# macOS signing

The native host (`packages/dbdc-studio-native`) is signed with a Developer ID, notarized with an App Store Connect API
key, and its updates are signed with a minisign key of their own. The same Apple team as DashQL is used: the
Developer ID is the one of DashQL, the API key is one of DBDC Studio (made in `ios_signing.md`, it also uploads the iOS
apps), and the update key is new.

## Developer ID and notarization

A certificate of type "Developer ID Application" signs the app
(https://developer.apple.com/account/resources/certificates/list):

- `MACOS_DEVELOPER_ID_APPLICATION_BASE64`: the p12, base64-encoded
- `MACOS_DEVELOPER_ID_APPLICATION_SECRET`: the password of the p12

An API key of App Store Connect notarizes it (https://appstoreconnect.apple.com/access/integrations/api):

- `MACOS_STORE_ISSUER_ID`: the issuer ID
- `MACOS_STORE_KEY_ID`: the key ID
- `MACOS_STORE_KEY`: the content of `AuthKey_<KEY_ID>.p8`

Locally, export the identity and the key before running the package target. Without `CSC_NAME` it signs ad hoc and
doesn't notarize:

```bash
security find-identity -v -p codesigning
export CSC_NAME="Developer ID Application: XX"
export APPLE_API_KEY=/path/to/AuthKey_<KEY_ID>.p8
export APPLE_API_KEY_ID=<KEY_ID>
export APPLE_API_ISSUER=<ISSUER_ID>
bazel run --config=release //packages/dbdc-studio-native:mac_package
codesign -vvv --verify "./dist/native/DBDC Studio.app"
```

CI (`macos_native` of `.github/workflows/build_trusted.yml`) imports the p12 into a keychain of the run, takes its
Developer ID Application identity as `CSC_NAME`, writes `MACOS_STORE_KEY` to a `.p8` file and passes everything with
`--run_env`.

## The update key

The updater of the app accepts only updates signed with one minisign key, whose public key is compiled into the app
(`packages/dbdc-studio-native/src/updates.rs`). **A lost key can't be replaced for installed apps.** Make it once and
keep it in the vault:

```bash
read -rs "MACOS_UPDATE_SIGNING_SECRET?Password of the key: " && echo && export MACOS_UPDATE_SIGNING_SECRET
bazel run //packages/dbdc-studio-native:sign_update -- generate ~/dbdc-studio-update-signing
```

`generate` refuses to replace an existing key. It writes `macos_update_signing.key` (the secret key, encrypted with the
password) and `macos_update_signing.pub` (also printed). Put the public key into `updates.rs`, and store:

- `MACOS_UPDATE_SIGNING_KEY`: the content of `macos_update_signing.key`
- `MACOS_UPDATE_SIGNING_SECRET`: the password

With both variables, `mac_package` adds the `.app.tar.gz.sig` and the `latest.json` of the channel. Only a package with
`latest.json` is published by `publish.yml`.
