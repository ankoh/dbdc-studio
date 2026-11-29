use crate::{
    git_info::collect_git_info,
    release::{Release, ReleaseArgs, TauriArtifacts},
    release_version::{build_release_version, channel_of, ReleaseChannel},
    remote_access::RemoteAccess,
};

use anyhow::{anyhow, Result};
use clap::Parser;
use semver::Version;
use std::path::PathBuf;

/// The public URL of the release bucket
pub const REMOTE_BASE_URL: &str = "https://get.dbdc.studio";

/// Publish the macOS package of the native host of a release to R2
#[derive(Parser, Debug)]
pub struct PublishArgs {
    /// Build the release without uploading anything to R2
    #[arg(long, required = false, default_value = "false")]
    dry_run: bool,
    /// The release channel to move to this release
    #[arg(long, value_enum, required = true)]
    channel: ReleaseChannel,
    /// The git repository of the released commit
    #[arg(long, required = true)]
    source_dir: PathBuf,
    /// The folder of the package of the native host (packages/dbdc-studio-native/scripts/package_macos.sh):
    /// `DBDC-Studio-<version>-universal.{dmg,zip,app.tar.gz,app.tar.gz.sig}` and the feed `latest.json`
    #[arg(long, required = true)]
    tauri_package_dir: PathBuf,
}

pub async fn publish(args: PublishArgs) -> Result<()> {
    if args.dry_run {
        log::info!("DRY RUN, no persistent changes will be made");
    }

    // The artifacts know their version, a tag that was pushed after the build must not change it
    let artifact_version = read_tauri_feed_version(&args.tauri_package_dir.join("latest.json"))?;
    // The channel of a build is part of its version (bazel/versioning.bzl), a run publishes only to it
    if channel_of(&artifact_version) != args.channel {
        return Err(anyhow!(
            "refusing to publish {} of the channel {} to the channel {}",
            artifact_version,
            channel_of(&artifact_version),
            args.channel
        ));
    }

    // Resolve the git version
    let git_repo = collect_git_info(&args.source_dir)?;
    log::info!("git description: {}", &git_repo.version.description);

    let version = build_release_version(artifact_version, args.channel);
    log::info!("release version: {}", &version.version);
    log::info!("release id: {}", &version.id);
    log::info!("release channel: {}", &version.channel);

    let rel = Release::build(ReleaseArgs {
        remote_base_url: REMOTE_BASE_URL.to_string(),
        git_repo,
        release_version: version,
        tauri: TauriArtifacts { dir: args.tauri_package_dir },
    })
    .await?;

    // Check R2 credentials
    let remote_access = RemoteAccess::from_env()?;
    log::info!("r2 bucket: **** (from environment)");
    log::info!("r2 access key id: **** (from environment)");
    log::info!("r2 secret access key: **** (from environment)");

    if !args.dry_run {
        rel.publish(&remote_access.r2_client()).await?;
    }
    Ok(())
}

/// The version of the feed of the native host, `latest.json` of packages/dbdc-studio-native/scripts/package_macos.sh
fn read_tauri_feed_version(feed: &std::path::Path) -> Result<Version> {
    let text =
        std::fs::read_to_string(feed).map_err(|e| anyhow!("failed to read the native feed {:?}: {}", feed, e))?;
    let feed: serde_json::Value = serde_json::from_str(&text)?;
    let version = feed.get("version").and_then(|version| version.as_str()).unwrap_or_default();
    Version::parse(version).map_err(|e| anyhow!("invalid version in the native feed: {}: {}", version, e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_s3::{git_repository, FakeS3, TempDir, ENV_LOCK};

    /// The package of the native host of a version
    fn write_package(artifacts: &TempDir, version: &str) {
        let name = format!("DBDC-Studio-{version}-universal");
        let feed = serde_json::json!({
            "version": version,
            "platforms": { "darwin-universal": { "url": format!("{name}.app.tar.gz"), "signature": "c2ln" } },
        });
        artifacts.write(&format!("{name}.dmg"), b"dmg");
        artifacts.write(&format!("{name}.zip"), b"zip");
        artifacts.write(&format!("{name}.app.tar.gz"), b"tgz");
        artifacts.write(&format!("{name}.app.tar.gz.sig"), b"c2ln");
        artifacts.write("latest.json", feed.to_string().as_bytes());
    }

    /// The arguments of the publish workflow for a repository and its package
    fn args(source: &TempDir, artifacts: &TempDir, version: &str, channel: &str, extra: &[&str]) -> PublishArgs {
        write_package(artifacts, version);
        let mut argv: Vec<String> = vec![
            "publish".into(),
            "--channel".into(),
            channel.into(),
            "--source-dir".into(),
            source.path().display().to_string(),
            "--tauri-package-dir".into(),
            artifacts.path().display().to_string(),
        ];
        argv.extend(extra.iter().map(|value| value.to_string()));
        PublishArgs::try_parse_from(argv).unwrap()
    }

    fn point_to(s3: &FakeS3) {
        std::env::set_var("DBDC_STUDIO_GET_R2_ENDPOINT", s3.endpoint());
        std::env::set_var("DBDC_STUDIO_GET_R2_ACCESS_KEY_ID", "key");
        std::env::set_var("DBDC_STUDIO_GET_R2_SECRET_ACCESS_KEY", "secret");
    }

    #[tokio::test]
    async fn publishes_a_stable_release_to_the_stable_channel_only() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 0);
        let s3 = FakeS3::start().await;
        point_to(&s3);
        publish(args(&source, &artifacts, "1.2.3", "stable", &[])).await.unwrap();
        let pointer: serde_json::Value = serde_json::from_slice(&s3.object("stable.json").unwrap()).unwrap();
        assert_eq!(pointer["version"], "1.2.3");
        let feed: serde_json::Value =
            serde_json::from_slice(&s3.object("channels/stable/macos/latest.json").unwrap()).unwrap();
        assert_eq!(
            feed["platforms"]["darwin-universal"]["url"],
            "https://get.dbdc.studio/releases/1.2.3/DBDC-Studio-1.2.3-universal.app.tar.gz"
        );
        assert_eq!(s3.object("latest.json"), None);
    }

    #[tokio::test]
    async fn publishes_a_prerelease_to_the_latest_channel_only() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 2);
        let s3 = FakeS3::start().await;
        point_to(&s3);
        publish(args(&source, &artifacts, "1.2.4-latest.2.gabc", "latest", &[])).await.unwrap();
        let pointer: serde_json::Value = serde_json::from_slice(&s3.object("latest.json").unwrap()).unwrap();
        assert_eq!(pointer["version"], "1.2.4-latest.2.gabc");
        assert_eq!(s3.object("stable.json"), None);
    }

    #[tokio::test]
    async fn publishes_a_dev_release_to_the_dev_channel_only() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 2);
        let s3 = FakeS3::start().await;
        point_to(&s3);
        publish(args(&source, &artifacts, "1.2.4-dev.2.gabc", "dev", &[])).await.unwrap();
        let feed: serde_json::Value =
            serde_json::from_slice(&s3.object("channels/dev/macos/latest.json").unwrap()).unwrap();
        assert_eq!(feed["version"], "1.2.4-dev.2.gabc");
        assert!(s3.object("dev.json").is_some());
        assert_eq!(s3.object("latest.json"), None);
        assert_eq!(s3.object("stable.json"), None);
    }

    #[tokio::test]
    async fn a_tag_pushed_after_the_build_does_not_change_the_release() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 0);
        let s3 = FakeS3::start().await;
        point_to(&s3);
        publish(args(&source, &artifacts, "1.2.3-latest.7.gabc", "latest", &[])).await.unwrap();
        let pointer: serde_json::Value = serde_json::from_slice(&s3.object("latest.json").unwrap()).unwrap();
        assert_eq!(pointer["version"], "1.2.3-latest.7.gabc");
        assert_eq!(s3.object("releases/1.2.3/metadata.json"), None);
    }

    #[tokio::test]
    async fn refuses_a_version_of_another_channel() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 2);
        let s3 = FakeS3::start().await;
        point_to(&s3);
        for (version, channel) in [
            ("1.2.4-latest.2.gabc", "stable"),
            ("1.2.4-dev.2.gabc", "latest"),
            ("1.2.3", "latest"),
            ("1.2.4-latest.2.gabc", "dev"),
        ] {
            let error = publish(args(&source, &artifacts, version, channel, &[])).await.unwrap_err();
            assert!(error.to_string().contains("refusing to publish"), "{version} to {channel}: {error}");
        }
        assert!(s3.requests().is_empty());
    }

    #[test]
    fn needs_the_package() {
        let argv = ["publish", "--channel", "stable", "--source-dir", "."];
        assert!(PublishArgs::try_parse_from(argv).is_err());
    }

    #[tokio::test]
    async fn a_dry_run_uploads_nothing() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 0);
        let s3 = FakeS3::start().await;
        point_to(&s3);
        publish(args(&source, &artifacts, "1.2.3", "stable", &["--dry-run"])).await.unwrap();
        assert!(s3.requests().is_empty());
    }

    #[tokio::test]
    async fn stops_before_uploading_without_a_repository() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        let s3 = FakeS3::start().await;
        point_to(&s3);
        assert!(publish(args(&source, &artifacts, "1.2.3", "stable", &[])).await.is_err());
        assert!(s3.requests().is_empty());
    }

    #[tokio::test]
    async fn needs_credentials() {
        let _guard = ENV_LOCK.lock().await;
        let (source, artifacts) = (TempDir::new(), TempDir::new());
        git_repository(source.path(), "v1.2.3", 0);
        std::env::remove_var("DBDC_STUDIO_GET_R2_SECRET_ACCESS_KEY");
        std::env::set_var("DBDC_STUDIO_GET_R2_ENDPOINT", "http://127.0.0.1:1");
        std::env::set_var("DBDC_STUDIO_GET_R2_ACCESS_KEY_ID", "key");
        let error = publish(args(&source, &artifacts, "1.2.3", "stable", &[])).await.unwrap_err();
        assert!(error.to_string().contains("DBDC_STUDIO_GET_R2_SECRET_ACCESS_KEY"), "{error}");
    }
}
