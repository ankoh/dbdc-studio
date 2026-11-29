use aws_sdk_s3::primitives::ByteStream;
use chrono::prelude::*;
use futures::StreamExt;
use std::io::Read;
use std::{collections::HashMap, path::PathBuf};

use crate::{
    badge::build_version_badge,
    git_info::GitInfo,
    release_metadata::{Architecture, Bundle, BundleTarget, BundleType, Platform, ReleaseMetadata, UpdateManifest},
    release_version::ReleaseVersion,
    remote_paths::{derive_remote_paths, tauri_channel_feed, RemotePaths, TAURI_FEED_TARGET},
};

const LATEST_BADGE_PATH: &str = "channels/latest/badge.svg";

/// The prefix of the artifacts of packages/dbdc-studio-native/scripts/package_macos.sh, `DBDC-Studio-<version>-universal`
pub const ARTIFACT_PREFIX: &str = "DBDC-Studio";

/// A local file to upload into the release bucket
#[derive(Debug)]
pub struct FileUpload {
    /// The local path of the file
    pub source_path: PathBuf,
    /// The object key in the release bucket
    pub remote_path: String,
}

/// A release prepared for upload, with its artifacts, metadata and channel pointers
#[derive(Default, Debug)]
pub struct Release {
    /// The artifact uploads, keyed by remote path
    pub file_uploads: HashMap<String, FileUpload>,
    /// The metadata of the release
    pub release_metadata: ReleaseMetadata,
    /// The object key of the release metadata
    pub release_metadata_path: String,
    /// The update manifest of the release
    pub release_update_manifest: UpdateManifest,
    /// The object key of the release update manifest
    pub release_update_manifest_path: String,
    /// The channel metadata key that is pointed to this release
    pub channel_metadata_path: &'static str,
    /// The channel update manifest key that is pointed to this release
    pub channel_update_manifest_path: &'static str,
    /// The feed of the updater of the native host as `(object key, content)`
    pub tauri_channel_feed: Option<(String, Vec<u8>)>,
    /// The SVG version badge, only a release of the latest channel has one
    pub latest_badge: Option<Vec<u8>>,
}

/// The inputs for building a [`Release`]
pub struct ReleaseArgs {
    /// The public base URL of the release bucket, e.g. `https://get.dbdc.studio`
    pub remote_base_url: String,
    /// The git information of the released commit
    pub git_repo: GitInfo,
    /// The version, id and channel of the release
    pub release_version: ReleaseVersion,
    /// The artifacts of the native host
    pub tauri: TauriArtifacts,
}

/// The artifacts of the native host of a release: the folder of packages/dbdc-studio-native/scripts/package_macos.sh
/// with `DBDC-Studio-<version>-universal.{dmg,app.tar.gz,app.tar.gz.sig,zip}` and the feed `latest.json`
#[derive(Debug, Clone)]
pub struct TauriArtifacts {
    /// The folder of the package
    pub dir: PathBuf,
}

impl TauriArtifacts {
    /// The artifact of a version, `DBDC-Studio-<version>-universal<suffix>`
    fn artifact(&self, version: &semver::Version, suffix: &str) -> PathBuf {
        self.dir.join(format!("{ARTIFACT_PREFIX}-{version}-universal{suffix}"))
    }
}

/// Add the uploads of the artifacts to `uploads` and return the feed of the channel. The feed must be of the version of
/// the release and carry the signature of the archive, its URL points to the archive in the release
fn add_tauri_artifacts(
    tauri: &TauriArtifacts,
    remote_base_url: &str,
    remote_paths: &RemotePaths,
    version: &semver::Version,
    uploads: &mut HashMap<String, FileUpload>,
) -> anyhow::Result<(String, Vec<u8>)> {
    let directory = &remote_paths.release_directory;
    let archive = tauri.artifact(version, ".app.tar.gz");
    let signature = tauri.artifact(version, ".app.tar.gz.sig");
    for artifact in [tauri.artifact(version, ".dmg"), archive.clone(), signature.clone()] {
        if !artifact.is_file() {
            return Err(anyhow::anyhow!("missing native artifact: {:?}", artifact));
        }
        let remote_path = format!("{}/{}", directory, file_name(&artifact)?);
        uploads.insert(remote_path.clone(), FileUpload { source_path: artifact, remote_path });
    }
    // The zip of the app is optional, a download for people who don't want the disk image
    let zip = tauri.artifact(version, ".zip");
    if zip.is_file() {
        let remote_path = format!("{}/{}", directory, file_name(&zip)?);
        uploads.insert(remote_path.clone(), FileUpload { source_path: zip, remote_path });
    }

    let mut feed: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(tauri.dir.join("latest.json"))?)?;
    let feed_version = feed.get("version").and_then(|v| v.as_str()).unwrap_or_default();
    if semver::Version::parse(feed_version).ok().as_ref() != Some(version) {
        return Err(anyhow::anyhow!("the native feed is of version {:?}, the release of {}", feed_version, version));
    }
    let signature = std::fs::read_to_string(&signature)?;
    let entry = feed
        .get_mut("platforms")
        .and_then(|platforms| platforms.get_mut(TAURI_FEED_TARGET))
        .ok_or_else(|| anyhow::anyhow!("the native feed has no entry {}", TAURI_FEED_TARGET))?;
    if entry.get("signature").and_then(|s| s.as_str()).map(str::trim) != Some(signature.trim()) {
        return Err(anyhow::anyhow!("the native feed doesn't carry the signature of its archive"));
    }
    let archive = file_name(&archive)?;
    entry["url"] = serde_json::Value::String(format!("{}/{}/{}", remote_base_url, directory, archive));
    Ok((tauri_channel_feed(remote_paths.channel), serde_json::to_vec_pretty(&feed)?))
}

fn file_name(path: &PathBuf) -> anyhow::Result<String> {
    path.file_name()
        .and_then(|value| value.to_str())
        .map(str::to_owned)
        .ok_or_else(|| anyhow::anyhow!("artifact path has no valid file name: {:?}", path))
}

impl Release {
    pub async fn build(args: ReleaseArgs) -> anyhow::Result<Self> {
        let remote_paths = derive_remote_paths(&args.release_version);
        let version = &args.release_version.version;

        let mut release = Release::default();
        let pub_date = Utc::now();

        // Prepare release metadata
        release.release_metadata_path = remote_paths.release_metadata.clone();
        release.release_metadata.release_id = args.release_version.id.to_string();
        release.release_metadata.version = version.clone();
        release.release_metadata.pub_date = pub_date;
        release.release_metadata.update_manifest_url =
            format!("{}/{}", &args.remote_base_url, remote_paths.release_update.clone());
        release.release_metadata.git_commit_hash = args.git_repo.version.short_hash.clone();
        release.release_metadata.git_commit_url =
            format!("https://github.com/ankoh/dbdc-studio/tree/{}", &args.git_repo.version.short_hash);

        // Prepare update manifest
        release.release_update_manifest_path = remote_paths.release_update.clone();
        release.release_update_manifest.version = version.clone();
        release.release_update_manifest.pub_date = pub_date;
        release.release_update_manifest.notes = "".to_string();
        if remote_paths.channel == "latest" {
            release.latest_badge = Some(build_version_badge(&version.to_string()).into_bytes());
        }

        // Prepare channel paths
        release.channel_metadata_path = remote_paths.channel_metadata;
        release.channel_update_manifest_path = remote_paths.channel_update;

        release.tauri_channel_feed = Some(add_tauri_artifacts(
            &args.tauri,
            &args.remote_base_url,
            &remote_paths,
            version,
            &mut release.file_uploads,
        )?);
        // The download of the website: the universal disk image
        let dmg_name = file_name(&args.tauri.artifact(version, ".dmg"))?;
        release.release_metadata.bundles = vec![Bundle {
            url: format!("{}/{}/{}", args.remote_base_url, remote_paths.release_directory, dmg_name),
            signature: None,
            name: dmg_name,
            bundle_type: BundleType::Dmg,
            targets: vec![
                BundleTarget { platform: Platform::Darwin, arch: Architecture::Aarch64 },
                BundleTarget { platform: Platform::Darwin, arch: Architecture::X86_64 },
            ],
        }];

        log::info!("{:?}", &release);
        Ok(release)
    }

    pub async fn publish(&self, client: &aws_sdk_s3::Client) -> anyhow::Result<()> {
        // Upload files one by one first to work around R2 upload issue
        for (_, file_upload) in self.file_uploads.iter() {
            let path = file_upload.remote_path.clone();
            let client = client.clone();
            log::info!("upload started, path={}", &path);

            let result = multipart_upload(&client, &file_upload.source_path, &path).await;
            match result {
                Ok(_) => {
                    log::info!("multipart upload finished, path={}", &path);
                }
                Err(e) => {
                    log::error!("multipart upload failed, path={}, error={}", &path, &e);
                    return Err(e);
                }
            }
        }

        // Serialize release metadata and update manifest and abort after serialization errors
        let release_metadata = serde_json::to_string_pretty(&self.release_metadata)?.as_bytes().to_vec();
        let update_manifest = serde_json::to_string_pretty(&self.release_update_manifest)?.as_bytes().to_vec();

        // Collect json file uploads
        let mut pending_uploads = vec![
            (self.release_metadata_path.clone(), &release_metadata),
            (self.release_update_manifest_path.clone(), &update_manifest),
        ];

        // Spawn json uploads for release files
        let mut upload_futures = futures::stream::FuturesUnordered::new();
        for (path, metadata) in pending_uploads.drain(..) {
            let path = path.clone();
            let bytes = ByteStream::from(metadata.to_vec());
            let client = client.clone();
            let content_type = if path.ends_with(".yml") { "application/yaml" } else { "application/json" };
            log::info!("upload started, path={}", &path);
            upload_futures.push(tokio::spawn(async move {
                client
                    .put_object()
                    .bucket("dbdc-studio-get")
                    .key(&path)
                    .body(bytes)
                    .content_type(content_type)
                    // Versioned release files are immutable, cache them aggressively.
                    .cache_control("public, max-age=31536000, immutable")
                    .send()
                    .await
                    .map_err(|e| (path.clone(), e))
                    .map(|_| path.clone())
            }));
        }

        // Join all uploads
        let mut upload_error: Option<anyhow::Error> = None;
        let mut channel_upload_error: Option<anyhow::Error> = None;
        while let Some(next) = upload_futures.next().await {
            match next {
                Ok(Ok(path)) => {
                    log::info!("upload finished, path={}", &path);
                }
                Ok(Err((path, e))) => {
                    log::error!("upload failed, path={}, error={}", &path, &e);
                    upload_error = Some(e.into());
                }
                Err(e) => {
                    log::error!("failed to join upload task, error={}", &e);
                    upload_error = Some(anyhow::format_err!("failed to join upload task, error={}", &e));
                }
            }
        }
        // Don't update the top-level release metadata if any of the release uploads failed
        if let Some(e) = upload_error {
            return Err(e);
        }

        // Update mutable channel pointers only after every immutable artifact is available.
        pending_uploads.push((self.channel_metadata_path.to_string(), &release_metadata));
        pending_uploads.push((self.channel_update_manifest_path.to_string(), &update_manifest));
        if let Some((path, feed)) = &self.tauri_channel_feed {
            pending_uploads.push((path.clone(), feed));
        }
        if let Some(badge) = &self.latest_badge {
            pending_uploads.push((LATEST_BADGE_PATH.to_string(), badge));
        }
        for (path, metadata) in pending_uploads.drain(..) {
            let path = path.clone();
            let bytes = ByteStream::from(metadata.to_vec());
            let client = client.clone();
            log::info!("upload started, path={}", &path);
            upload_futures.push(tokio::spawn(async move {
                client
                    .put_object()
                    .bucket("dbdc-studio-get")
                    .key(&path)
                    .body(bytes)
                    .content_type(content_type(&path))
                    // Channel pointers (stable.json/latest.json + update manifests) are mutable.
                    // Force revalidation on every load so clients never serve a stale channel
                    // manifest from heuristic browser caching (revalidates cheaply via ETag).
                    .cache_control("no-cache")
                    .send()
                    .await
                    .map_err(|e| (path.clone(), e))
                    .map(|_| path.clone())
            }));
        }

        // Join all uploads
        while let Some(next) = upload_futures.next().await {
            match next {
                Ok(Ok(path)) => {
                    log::info!("upload finished, path={}", &path);
                }
                Ok(Err((path, e))) => {
                    log::error!("upload failed, path={}, error={}", &path, &e);
                    channel_upload_error = Some(e.into());
                }
                Err(e) => {
                    log::error!("failed to join upload task, error={}", &e);
                    channel_upload_error = Some(e.into());
                }
            }
        }
        if let Some(error) = channel_upload_error {
            return Err(error);
        }
        Ok(())
    }
}

fn content_type(path: &str) -> &'static str {
    if path.ends_with(".svg") {
        "image/svg+xml"
    } else if path.ends_with(".yml") {
        "application/yaml"
    } else {
        "application/json"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git_info::{GitInfo, GitVersion};
    use crate::release_version::{build_release_version, ReleaseChannel};
    use crate::test_s3::{FakeS3, TempDir};
    use clap::Parser as _;
    use semver::Version;

    #[test]
    fn detects_upload_content_type() {
        assert_eq!(content_type("channels/latest/badge.svg"), "image/svg+xml");
        assert_eq!(content_type("latest.json"), "application/json");
    }

    const IMMUTABLE: &str = "public, max-age=31536000, immutable";

    /// The feed of the native host of a version as package_macos.sh writes it
    fn tauri_feed(version: &str) -> Vec<u8> {
        let feed = serde_json::json!({
            "version": version,
            "pub_date": "2026-11-28T00:00:00Z",
            "platforms": { "darwin-universal": {
                "url": format!("https://get.dbdc.studio/releases/{version}/DBDC-Studio-{version}-universal.app.tar.gz"),
                "signature": "c2lnbmF0dXJl",
            } },
        });
        feed.to_string().into_bytes()
    }

    /// The artifacts of the native host of a version as package_macos.sh writes them
    fn tauri_artifacts(dir: &TempDir, version: &str) -> TauriArtifacts {
        let name = format!("DBDC-Studio-{version}-universal");
        dir.write(&format!("{name}.dmg"), b"universal dmg");
        dir.write(&format!("{name}.app.tar.gz"), b"archive");
        dir.write(&format!("{name}.app.tar.gz.sig"), b"c2lnbmF0dXJl\n");
        dir.write(&format!("{name}.zip"), b"zip");
        dir.write("latest.json", &tauri_feed(version));
        TauriArtifacts { dir: dir.path().to_path_buf() }
    }

    /// The release of a version: 1.2.3 (stable) for the iteration 0, 1.2.4-latest.<iteration> otherwise
    fn release_args(dir: &TempDir, iteration: u32) -> ReleaseArgs {
        let git_version =
            GitVersion { description: format!("v1.2.3-{iteration}-gabc1234"), short_hash: "abc1234".to_string() };
        let (version, channel) = if iteration == 0 {
            (Version::new(1, 2, 3), ReleaseChannel::Stable)
        } else {
            (Version::parse(&format!("1.2.4-latest.{iteration}")).unwrap(), ReleaseChannel::Latest)
        };
        let tauri = tauri_artifacts(dir, &version.to_string());
        ReleaseArgs {
            remote_base_url: "https://get.example".to_string(),
            release_version: build_release_version(version, channel),
            git_repo: GitInfo { version: git_version },
            tauri,
        }
    }

    /// The mutable pointers that clients read to find a release
    fn is_channel_pointer(key: &str) -> bool {
        !key.starts_with("releases/")
    }

    #[tokio::test]
    async fn builds_the_paths_of_a_stable_release() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        assert_eq!(release.release_metadata.version, Version::new(1, 2, 3));
        assert_eq!(release.release_metadata_path, "releases/1.2.3/metadata.json");
        assert_eq!(release.release_metadata.update_manifest_url, "https://get.example/releases/1.2.3/update.json");
        assert_eq!(release.release_metadata.git_commit_url, "https://github.com/ankoh/dbdc-studio/tree/abc1234");
        assert_eq!(release.channel_metadata_path, "stable.json");
        assert_eq!(release.channel_update_manifest_path, "stable-update.json");
        assert_eq!(release.latest_badge, None);

        let mut uploads: Vec<&String> = release.file_uploads.keys().collect();
        uploads.sort();
        assert_eq!(
            uploads,
            vec![
                "releases/1.2.3/DBDC-Studio-1.2.3-universal.app.tar.gz",
                "releases/1.2.3/DBDC-Studio-1.2.3-universal.app.tar.gz.sig",
                "releases/1.2.3/DBDC-Studio-1.2.3-universal.dmg",
                "releases/1.2.3/DBDC-Studio-1.2.3-universal.zip",
            ]
        );
        assert_eq!(release.release_metadata.bundles.len(), 1);
        let bundle = &release.release_metadata.bundles[0];
        assert_eq!(bundle.name, "DBDC-Studio-1.2.3-universal.dmg");
        assert_eq!(bundle.url, "https://get.example/releases/1.2.3/DBDC-Studio-1.2.3-universal.dmg");
        assert_eq!(bundle.bundle_type, BundleType::Dmg);
    }

    #[tokio::test]
    async fn the_feed_points_to_its_archive_in_the_release() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let (path, feed) = release.tauri_channel_feed.clone().unwrap();
        assert_eq!(path, "channels/stable/macos/latest.json");
        let feed: serde_json::Value = serde_json::from_slice(&feed).unwrap();
        let entry = &feed["platforms"]["darwin-universal"];
        assert_eq!(entry["url"], "https://get.example/releases/1.2.3/DBDC-Studio-1.2.3-universal.app.tar.gz");
        assert_eq!(entry["signature"], "c2lnbmF0dXJl");
        assert_eq!(feed["version"], "1.2.3");
    }

    #[tokio::test]
    async fn refuses_a_feed_of_another_version_or_signature() {
        let dir = TempDir::new();
        let args = release_args(&dir, 0);
        dir.write("latest.json", &tauri_feed("1.2.2"));
        let error = Release::build(args).await.unwrap_err();
        assert!(error.to_string().contains("the native feed is of version"), "{error}");

        let args = release_args(&dir, 0);
        dir.write("DBDC-Studio-1.2.3-universal.app.tar.gz.sig", b"b3RoZXI=");
        let error = Release::build(args).await.unwrap_err();
        assert!(error.to_string().contains("signature of its archive"), "{error}");

        let args = release_args(&dir, 0);
        std::fs::remove_file(dir.path().join("DBDC-Studio-1.2.3-universal.dmg")).unwrap();
        let error = Release::build(args).await.unwrap_err();
        assert!(error.to_string().contains("missing native artifact"), "{error}");
    }

    #[tokio::test]
    async fn the_zip_is_optional() {
        let dir = TempDir::new();
        let args = release_args(&dir, 0);
        std::fs::remove_file(dir.path().join("DBDC-Studio-1.2.3-universal.zip")).unwrap();
        let release = Release::build(args).await.unwrap();
        assert_eq!(release.file_uploads.len(), 3);
    }

    #[tokio::test]
    async fn publishes_every_file_of_a_release() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        release.publish(&s3.client()).await.unwrap();

        let keys = s3.object_keys();
        for key in release.file_uploads.keys() {
            assert!(keys.contains(key), "{key}: {keys:?}");
        }
        for key in [
            release.release_metadata_path.as_str(),
            release.channel_metadata_path,
            release.channel_update_manifest_path,
            "channels/stable/macos/latest.json",
        ] {
            assert!(keys.iter().any(|k| k == key), "{key}: {keys:?}");
        }
        assert_eq!(s3.object("releases/1.2.3/DBDC-Studio-1.2.3-universal.dmg").unwrap(), b"universal dmg");
        assert_eq!(s3.object("stable.json"), s3.object("releases/1.2.3/metadata.json"));
        assert_eq!(s3.object("stable-update.json"), s3.object("releases/1.2.3/update.json"));
        assert_eq!(s3.object("latest.json"), None);
    }

    #[tokio::test]
    async fn a_prerelease_moves_the_latest_channel_and_its_badge() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 4)).await.unwrap();
        let s3 = FakeS3::start().await;
        release.publish(&s3.client()).await.unwrap();

        let pointers: Vec<String> = s3.object_keys().into_iter().filter(|key| is_channel_pointer(key)).collect();
        assert_eq!(
            pointers,
            vec!["channels/latest/badge.svg", "channels/latest/macos/latest.json", "latest-update.json", "latest.json"]
        );
        let badge = s3.requests().into_iter().find(|request| request.key == "channels/latest/badge.svg").unwrap();
        assert_eq!(badge.headers.get("cache-control").map(String::as_str), Some("no-cache"));
        assert_eq!(badge.headers.get("content-type").map(String::as_str), Some("image/svg+xml"));
    }

    #[tokio::test]
    async fn a_dev_release_moves_only_the_dev_channel() {
        let dir = TempDir::new();
        let version = Version::parse("1.2.4-dev.4.gabc1234").unwrap();
        // The artifacts of dev after those of the base, which writes a feed of its own
        let base = release_args(&dir, 4);
        let args = ReleaseArgs {
            release_version: build_release_version(version, ReleaseChannel::Dev),
            tauri: tauri_artifacts(&dir, "1.2.4-dev.4.gabc1234"),
            ..base
        };
        let release = Release::build(args).await.unwrap();
        assert_eq!(release.latest_badge, None);
        let s3 = FakeS3::start().await;
        release.publish(&s3.client()).await.unwrap();
        let pointers: Vec<String> = s3.object_keys().into_iter().filter(|key| is_channel_pointer(key)).collect();
        assert_eq!(pointers, vec!["channels/dev/macos/latest.json", "dev-update.json", "dev.json"]);
    }

    #[tokio::test]
    async fn moves_the_channel_pointers_only_after_every_immutable_file() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        release.publish(&s3.client()).await.unwrap();

        let requests = s3.requests();
        let first_pointer = requests.iter().position(|request| is_channel_pointer(&request.key)).unwrap();
        assert!(requests[first_pointer..].iter().all(|request| is_channel_pointer(&request.key)));
    }

    #[tokio::test]
    async fn caches_versioned_files_forever_and_revalidates_pointers() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        release.publish(&s3.client()).await.unwrap();

        let header = |key: &str, name: &str| {
            s3.requests()
                .iter()
                .find(|request| {
                    request.key == key && (request.method == "PUT" || request.query.contains_key("uploads"))
                })
                .and_then(|request| request.headers.get(name).cloned())
        };
        for key in ["releases/1.2.3/metadata.json", "releases/1.2.3/DBDC-Studio-1.2.3-universal.dmg"] {
            assert_eq!(header(key, "cache-control").as_deref(), Some(IMMUTABLE), "{key}");
        }
        for key in ["stable.json", "stable-update.json", "channels/stable/macos/latest.json"] {
            assert_eq!(header(key, "cache-control").as_deref(), Some("no-cache"), "{key}");
        }
        assert_eq!(header("stable.json", "content-type").as_deref(), Some("application/json"));
    }

    #[tokio::test]
    async fn a_failed_artifact_upload_leaves_the_channels_alone() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        s3.deny_upload("releases/1.2.3/DBDC-Studio-1.2.3-universal.app.tar.gz");
        assert!(release.publish(&s3.client()).await.is_err());
        assert!(s3.object_keys().iter().all(|key| !is_channel_pointer(key)), "{:?}", s3.object_keys());
        assert_eq!(s3.object("releases/1.2.3/metadata.json"), None);
    }

    #[tokio::test]
    async fn a_failed_metadata_upload_leaves_the_channels_alone() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        s3.deny_upload("releases/1.2.3/update.json");
        assert!(release.publish(&s3.client()).await.is_err());
        assert!(s3.object_keys().iter().all(|key| !is_channel_pointer(key)), "{:?}", s3.object_keys());
    }

    #[tokio::test]
    async fn reports_a_failed_channel_upload_after_trying_the_others() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        s3.deny_upload("stable-update.json");
        assert!(release.publish(&s3.client()).await.is_err());
        assert!(s3.object("stable.json").is_some());
        assert_eq!(s3.object("stable-update.json"), None);
    }

    #[tokio::test]
    async fn the_vacuum_keeps_the_release_that_the_published_channels_point_to() {
        let dir = TempDir::new();
        let release = Release::build(release_args(&dir, 0)).await.unwrap();
        let s3 = FakeS3::start().await;
        release.publish(&s3.client()).await.unwrap();
        let published: Vec<String> =
            s3.object_keys().into_iter().filter(|key| key.starts_with("releases/1.2.3/")).collect();
        // Newer releases that no channel points to, as after a publish of another channel
        s3.put_objects(vec!["releases/2.0.0/metadata.json".into(), "releases/3.0.0/metadata.json".into()]);

        let args = crate::vacuum_command::VacuumArgs::try_parse_from(["vacuum", "--keep-stable", "1"]).unwrap();
        crate::vacuum_command::vacuum_bucket(&s3.client(), &args).await.unwrap();

        let keys = s3.object_keys();
        assert!(published.iter().all(|key| keys.contains(key)));
        assert!(keys.contains(&"releases/3.0.0/metadata.json".to_string()));
        assert!(!keys.contains(&"releases/2.0.0/metadata.json".to_string()));
    }

    #[tokio::test]
    async fn uploads_large_artifacts_in_parts_of_five_megabytes() {
        let s3 = FakeS3::start().await;
        let dir = TempDir::new();
        let content = vec![7u8; 5 * 1024 * 1024 + 1];
        let path = dir.write("large.dmg", &content);
        multipart_upload(&s3.client(), &path, "releases/1.2.3/large.dmg").await.unwrap();

        let parts: Vec<(String, usize)> = s3
            .requests()
            .iter()
            .filter(|request| request.query.contains_key("partNumber"))
            .map(|request| (request.query["partNumber"].clone(), request.body.len()))
            .collect();
        assert_eq!(parts, vec![("1".to_string(), 5 * 1024 * 1024), ("2".to_string(), 1)]);
        assert_eq!(s3.object("releases/1.2.3/large.dmg").unwrap(), content);
    }

    #[tokio::test]
    async fn fails_for_an_artifact_that_vanished() {
        let s3 = FakeS3::start().await;
        let dir = TempDir::new();
        assert!(multipart_upload(&s3.client(), &dir.path().join("gone.dmg"), "releases/gone.dmg").await.is_err());
        assert_eq!(s3.object("releases/gone.dmg"), None);
    }
}

async fn multipart_upload(client: &aws_sdk_s3::Client, source_path: &PathBuf, remote_path: &str) -> anyhow::Result<()> {
    // Create multipart upload
    let create_upload = client
        .create_multipart_upload()
        .bucket("dbdc-studio-get")
        .key(remote_path)
        .content_type("application/octet-stream")
        .cache_control("public, max-age=31536000, immutable")
        .send()
        .await?;
    let upload_id = create_upload.upload_id().unwrap();

    // Read file in chunks
    let file = std::fs::File::open(source_path)?;
    let mut reader = std::io::BufReader::new(file);
    let mut part_number = 1;
    let mut parts = Vec::new();
    let mut buffer = vec![0; 5 * 1024 * 1024]; // 5MB chunks

    loop {
        let bytes_read = reader.read(&mut buffer)?;
        if bytes_read == 0 {
            break;
        }

        let part = client
            .upload_part()
            .bucket("dbdc-studio-get")
            .key(remote_path)
            .upload_id(upload_id)
            .part_number(part_number)
            .body(ByteStream::from(buffer[..bytes_read].to_vec()))
            .send()
            .await?;

        parts.push(
            aws_sdk_s3::types::CompletedPart::builder().part_number(part_number).e_tag(part.e_tag().unwrap()).build(),
        );

        part_number += 1;
    }

    // Complete multipart upload
    client
        .complete_multipart_upload()
        .bucket("dbdc-studio-get")
        .key(remote_path)
        .upload_id(upload_id)
        .multipart_upload(aws_sdk_s3::types::CompletedMultipartUpload::builder().set_parts(Some(parts)).build())
        .send()
        .await?;

    Ok(())
}
