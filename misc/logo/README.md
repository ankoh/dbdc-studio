# Icons

The artwork is `app_icons_mac.afdesign` and `app_icons_mac_dev.afdesign` (Affinity). Their exports are the sources of
all icons:

| Source | Made from it |
|---|---|
| `app_icons_mac{,_dev}.iconset/` | `:app_icon_icns{,_dev}`, the `.icns` of DBDC Studio and DBDC Studio Dev |
| `app_icons_mac.iconset/icon_512x512.png` | `:icon_png_source`, the window and Dock icon of `bazel run` (`bundle.icon` of the Tauri config) |
| `app_icons_mac{,_dev}.svg` | the macOS artwork at 1024px, the reference of the derived SVGs below |
| `app_icons_ios{,_dev}.svg` | `:app_icon_ios_catalog{,_dev}`, `:app_icon_testflight{,_dev}`, `:app_icon_ios_sim{,_dev}` |
| `favicon.svg`, `app_icons_ios.svg` | `:favicons`, linked by `packages/dbdc-studio-app/entrypoints/index.html` |

`generate_icons.mjs` makes all of them with the pinned Chromium of the browser tests, so every OS builds the same bytes
and no installed SVG renderer, `sips` or `iconutil` is needed. The `.icns` holds the PNGs of the iconset as they are, a
PNG that the export rounded a pixel outward (`icon_16x16.png` is 17x16) is resampled to its size.

## Derived artwork

`app_icons_ios.svg`, `app_icons_ios_dev.svg` and `favicon.svg` copy the paths of the macOS SVGs unchanged and only
add transforms. Update them when the macOS artwork changes:

- iOS: an opaque, full-bleed 1024px square in the color of the tile, iOS applies its own mask and has no shadow. The
  tile of the macOS artwork (96 to 928) becomes the square, so the glyph and the DEV badge scale with it by 1024/832
  around the center (512, 512) and keep their proportions to the tile.
- Favicon: the squircle tile of macOS fills the square, without margin and shadow, and the glyph is 1.55 times its
  macOS size so that it stays legible at 16px. The favicons have no DEV edition.

## Targets

```sh
bazel build //misc/logo:app_icon_icns //misc/logo:app_icon_icns_dev        # bazel-bin/misc/logo/app_icons_mac{,_dev}.icns
bazel build //misc/logo:app_icon_testflight //misc/logo:app_icon_testflight_dev  # testflight_icon{,_dev}.png
bazel build //misc/logo:app_icon_ios_catalog //misc/logo:app_icon_ios_catalog_dev  # ios{,_dev}.xcassets
bazel build //misc/logo:app_icon_ios_sim //misc/logo:app_icon_ios_sim_dev  # macOS: actool output for the simulator
bazel build //misc/logo:favicons                                           # favicon.svg, .ico, apple-touch-icon.png
bazel test //misc/logo:all
```

`//packages/dbdc-studio-native:mac_package` puts the `.icns` of the channel of the version into the bundle: DEV for
the channel dev, beside the app name and the bundle id of DBDC Studio Dev (`scripts/package_macos.sh`).

The iOS targets prepare an iOS host like the one of DashQL (`../dashql/packages/dashql-tauri`): its device packager
puts `testflight_icon{,_dev}.png` into an asset catalog and compiles it with `actool`, its simulator launcher extracts
`app_icon_ios_sim{,_dev}.tar` into the app and merges `icons.plist` into its Info.plist. Both pick the edition by the
channel of the version, like the macOS packager.

## Tests

- `:app_icons_test` (every OS): the images and types of both `.icns`, the paths of the derived SVGs against the macOS
  artwork, opaque full-bleed RGB PNGs for iOS with the DEV badge only in DEV, TestFlight PNGs byte for byte equal to
  the catalogs, and the favicons.
- `:app_icon_icns_test` (macOS): `iconutil` unpacks every size of both `.icns`.
- `:app_icon_ios_sim_test` (macOS): `actool` compiled both catalogs for iPhone and iPad, and the keys merge into an
  Info.plist.
