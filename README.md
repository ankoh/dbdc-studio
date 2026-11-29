# DBDC Studio

The unofficial client for Database.com (dbdc). DBDC Studio is derived from [DashQL](https://github.com/ankoh/dashql)
and builds on its packages `@akohn/dashql` and `@akohn/dashql-react`, with the embedded Hyper of `hyperdb-wasm`.

- Web: [dbdc.studio](https://dbdc.studio) (main), [stable.dbdc.studio](https://stable.dbdc.studio) (releases),
  [dev.dbdc.studio](https://dev.dbdc.studio) (the pointer `dev`)
- macOS: [get.dbdc.studio](https://get.dbdc.studio)

## Development

Everything builds with Bazel, see [docs/agents/build_bazel_targets.md](docs/agents/build_bazel_targets.md):

```bash
pnpm install                                  # after changing package.json
pnpm dev                                      # http://localhost:9103
bazel test //...                              # all tests, the browser tests included
bazel run //packages/dbdc-studio-native:run   # the macOS app
```

## Layout

- `packages/dbdc-studio-app`: the web app, also the renderer of the macOS app
- `packages/dbdc-studio-native`: the macOS app (Tauri)
- `tools/pack`: publishes the macOS releases to get.dbdc.studio
- `.github/workflows`: CI/CD, see [docs/misc/bootstrap_setup.md](docs/misc/bootstrap_setup.md)

## License

MPL-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
