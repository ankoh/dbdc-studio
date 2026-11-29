# Bazel remote cache

dbdc-studio uses the remote cache of DashQL, `grpcs://bazel-cache.dashql.app:9092`, with mTLS. The server and its setup
live in DashQL: `../dashql/infra/bazel-cache/` and `../dashql/docs/misc/build_bazel_cache.md`.

The trusted workflows set it up in `.github/actions/setup-bazel`. They need the client certificate of the cache as
three repository secrets, the same values as in the DashQL repository:

- `BAZEL_CACHE_MTLS_CA`: the CA certificate (PEM), base64-encoded
- `BAZEL_CACHE_MTLS_CLIENT_CERT`: the client certificate (PEM), base64-encoded
- `BAZEL_CACHE_MTLS_CLIENT_KEY`: the client key (PEM), base64-encoded

The scripts of `../dashql/infra/bazel-cache/` print these values. Pull requests (`build_untrusted.yml`) get no secrets
and build without the remote cache.

Both repositories share the cache safely: Bazel keys the action cache by the inputs of an action, and the outputs of
dbdc-studio and DashQL have different inputs. A separate client certificate for dbdc-studio would allow revoking it on
its own; issue one with the scripts of the cache if that matters.
