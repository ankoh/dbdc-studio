/* global Image, document */
// The generated icons, see BUILD.bazel: the .icns of both editions, the iOS catalogs and the TestFlight PNGs, and the
// favicons of the web app.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [icns, icnsDev, catalog, catalogDev, testflight, testflightDev, favicons, macSvg, macDevSvg, iosSvg, iosDevSvg, faviconSvg] =
    process.argv.slice(2);

// The colors of the artwork: the tile, the sides and the top of the cylinder, the letters of the DEV badge
const TILE = [33, 80, 89, 255];
const SIDE = [63, 214, 192, 255];
const TOP = [34, 160, 141, 255];
const WHITE = [255, 255, 255, 255];

const pngSize = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const pngColorType = (png) => png[25];
const paths = (svg) => [...svg.matchAll(/<path[^>]* d="([^"]+)"/g)].map((m) => m[1]);

// The .icns holds the images of the regular and Retina sizes, as PNGs of their size
const ICNS_SIZES = { icp4: 16, ic11: 32, icp5: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };
for (const file of [icns, icnsDev]) {
    const data = await fs.readFile(file);
    assert.equal(data.toString('latin1', 0, 4), 'icns');
    assert.equal(data.readUInt32BE(4), data.length);
    const types = {};
    for (let offset = 8; offset < data.length; ) {
        const type = data.toString('latin1', offset, offset + 4);
        const length = data.readUInt32BE(offset + 4);
        const png = data.subarray(offset + 8, offset + length);
        assert.equal(png.toString('latin1', 1, 4), 'PNG', `${type} is a PNG`);
        types[type] = pngSize(png);
        offset += length;
    }
    assert.deepEqual(
        types,
        Object.fromEntries(Object.entries(ICNS_SIZES).map(([type, size]) => [type, [size, size]])),
        `the images of ${path.basename(file)}`,
    );
}

// The derived artwork keeps the geometry of the macOS artwork and needs nothing but paths to render
const macPaths = new Set([...paths(await fs.readFile(macSvg, 'utf8')), ...paths(await fs.readFile(macDevSvg, 'utf8'))]);
for (const [file, count] of [
    [iosSvg, 4],
    [iosDevSvg, 8],
    [faviconSvg, 5],
]) {
    const svg = await fs.readFile(file, 'utf8');
    const derived = paths(svg);
    assert.equal(derived.length, count, `the paths of ${path.basename(file)}`);
    for (const d of derived) assert.ok(macPaths.has(d), `${path.basename(file)} keeps the paths of the macOS artwork`);
    assert.doesNotMatch(svg, /<(?:image|use|text|filter)\b|font-family/);
}

const browser = await chromium.launch({ executablePath: path.resolve(process.env.DBDC_STUDIO_BROWSER_EXECUTABLE) });
try {
    const page = await browser.newPage();
    const pixels = (png, points) =>
        page.evaluate(
            async ({ png, points }) => {
                const image = new Image();
                image.src = `data:image/png;base64,${png}`;
                await image.decode();
                const canvas = document.createElement('canvas');
                canvas.width = image.width;
                canvas.height = image.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(image, 0, 0);
                return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
            },
            { png: png.toString('base64'), points },
        );

    // iOS: an opaque, full-bleed 1024px RGB PNG, the same bytes for TestFlight. The DEV badge covers the cylinder.
    for (const [dir, device, isDev] of [
        [catalog, testflight, false],
        [catalogDev, testflightDev, true],
    ]) {
        const contents = JSON.parse(await fs.readFile(path.join(dir, 'AppIcon.appiconset/Contents.json'), 'utf8'));
        assert.deepEqual(contents.images, [{ filename: 'icon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }]);
        const png = await fs.readFile(path.join(dir, 'AppIcon.appiconset/icon-1024.png'));
        assert.ok(png.equals(await fs.readFile(device)), 'TestFlight and the catalog have the same PNG');
        assert.deepEqual(pngSize(png), [1024, 1024]);
        assert.equal(pngColorType(png), 2, 'an RGB PNG without an alpha channel');
        const [corner1, corner2, corner3, corner4, top, side, badge, letter] = await pixels(png, [
            [0, 0], [1023, 0], [0, 1023], [1023, 1023], [512, 305], [400, 560], [700, 560], [565, 560],
        ]);
        for (const corner of [corner1, corner2, corner3, corner4]) assert.deepEqual(corner, TILE, 'the tile is full bleed');
        assert.deepEqual(top, TOP);
        assert.deepEqual(side, SIDE);
        assert.deepEqual(badge, isDev ? TILE : SIDE);
        assert.deepEqual(letter, isDev ? WHITE : SIDE);
    }

    // The favicons: the SVG as it is, an .ico of PNGs and an opaque apple-touch-icon.png
    assert.ok((await fs.readFile(path.join(favicons, 'favicon.svg'))).equals(await fs.readFile(faviconSvg)));
    const ico = await fs.readFile(path.join(favicons, 'favicon.ico'));
    assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3]);
    for (const [i, size] of [16, 32, 48].entries()) {
        const entry = 6 + 16 * i;
        assert.deepEqual([ico[entry], ico[entry + 1], ico.readUInt16LE(entry + 6)], [size, size, 32]);
        const png = ico.subarray(ico.readUInt32LE(entry + 12), ico.readUInt32LE(entry + 12) + ico.readUInt32LE(entry + 8));
        assert.deepEqual(pngSize(png), [size, size]);
        const [corner, edge] = await pixels(png, [[0, 0], [1, size / 2]]);
        assert.equal(corner[3], 0, 'the rounded corners are transparent');
        assert.deepEqual(edge, TILE, 'the tile fills the favicon');
    }
    const touch = await fs.readFile(path.join(favicons, 'apple-touch-icon.png'));
    assert.deepEqual(pngSize(touch), [180, 180]);
    assert.equal(pngColorType(touch), 2, 'an RGB PNG without an alpha channel');
    assert.deepEqual((await pixels(touch, [[0, 0]]))[0], TILE);
} finally {
    await browser.close();
}
