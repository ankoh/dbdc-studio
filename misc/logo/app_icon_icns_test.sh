#!/usr/bin/env bash
# macOS reads the generated .icns: iconutil unpacks the sizes of the regular and the Retina displays.
set -euo pipefail

for icon in "$@"; do
    ICONSET="${TEST_TMPDIR}/$(basename "${icon}" .icns).iconset"
    /usr/bin/iconutil --convert iconset "${icon}" --output "${ICONSET}"
    for size in 16 32 128 256 512; do
        for scale in 1 2; do
            suffix=""
            if [[ "${scale}" == 2 ]]; then suffix="@2x"; fi
            dimensions="$(/usr/bin/sips -g pixelWidth -g pixelHeight "${ICONSET}/icon_${size}x${size}${suffix}.png")"
            [[ "${dimensions}" == *"pixelWidth: $((size * scale))"* ]]
            [[ "${dimensions}" == *"pixelHeight: $((size * scale))"* ]]
        done
    done
done
