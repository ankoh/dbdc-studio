"""Repository rule that writes the version of DBDC Studio from git describe into version.env."""

# The output of `git describe --tags --long` that CI determines once per workflow run and gives every job, so that all
# jobs of a run build the same version, even when a tag arrives while it runs (see .github/workflows/build_trusted.yml)
DESCRIBE_ENV = "DBDC_STUDIO_GIT_DESCRIBE"

# The channel that the run publishes to (latest, dev or stable), which CI gives every job of a publishing run. main,
# dev and a tag can build the same commit, and their builds must not share a version: the desktop releases of a
# version share the folder releases/<version>/ of get.dbdc.studio.
CHANNEL_ENV = "DBDC_STUDIO_CHANNEL"

def _dbdc_studio_version_repository_impl(repository_ctx):
    repo_root = str(repository_ctx.path(Label("//:MODULE.bazel")).dirname)

    # Watch git state so Bazel re-evaluates this rule when HEAD or tags change.
    git_dir = repository_ctx.path(repo_root + "/.git")
    repository_ctx.watch(git_dir.get_child("HEAD"))
    packed_refs = git_dir.get_child("packed-refs")
    if packed_refs.exists:
        repository_ctx.watch(packed_refs)

    # getenv makes the repository rule run again when the variable changes
    describe = (repository_ctx.getenv(DESCRIBE_ENV) or "").strip()
    if describe == "":
        describe_result = repository_ctx.execute(
            ["git", "describe", "--tags", "--long"],
            working_directory = repo_root,
            timeout = 5,
        )
        if describe_result.return_code == 0:
            describe = describe_result.stdout.strip()

    # <tag>-<commits since the tag>-g<commit>, the tag is v<major>.<minor>.<patch>
    major, minor, patch = 0, 0, 0
    dev = 0
    commit = "unknown"
    if describe != "":
        parts = describe.rsplit("-", 2)
        digits = parts[0].lstrip("v").split(".")
        if len(digits) >= 3:
            major = int(digits[0])
            minor = int(digits[1])
            patch = int(digits[2])
        if len(parts) >= 2:
            dev = int(parts[1])
        if len(parts) >= 3:
            commit = parts[2].lstrip("g")

    # The one version of a build, of the packages and of the desktop app. A release (channel stable) and a
    # build of a tagged commit without a channel are the version of the tag. Any other build is a prerelease of the
    # next patch named after its channel, with the commit, since the same number of commits since the tag can belong to
    # another commit on the pointer dev: 0.0.20-latest.125.ged768a7d4 (main), 0.0.20-dev.125.ged768a7d4 (dev, and a
    # build that isn't published). The channel of a version is its first prerelease identifier, none is stable
    # (tools/pack/src/release_version.rs).
    channel = (repository_ctx.getenv(CHANNEL_ENV) or "").strip()
    if commit == "unknown":
        version = "0.0.1"
    elif channel == "stable" or (channel == "" and dev == 0):
        version = "{}.{}.{}".format(major, minor, patch)
    else:
        version = "{}.{}.{}-{}.{}.g{}".format(major, minor, patch + 1, channel or "dev", dev, commit)

    # KEY=VALUE pairs that the genrules and the package scripts read with awk
    repository_ctx.file("version.env", """DBDC_STUDIO_VERSION_COMMIT={commit}
DBDC_STUDIO_VERSION_TEXT={version}
""".format(commit = commit, version = version))

    repository_ctx.file("BUILD.bazel", """
package(default_visibility = ["//visibility:public"])
exports_files(["version.env"])
""")

dbdc_studio_version_repository = repository_rule(
    implementation = _dbdc_studio_version_repository_impl,
    doc = "Generates version.env (KEY=VALUE) from git describe for the genrules of the packages.",
    local = True,
)
