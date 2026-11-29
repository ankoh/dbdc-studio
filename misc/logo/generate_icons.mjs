/* global Image, document */
// The icons of DBDC Studio from the artwork of this folder, see README.md. The pinned Chromium of the browser tests
// rasterizes and resamples, so no installed SVG renderer, sips or iconutil is needed and every OS builds the same bytes.
//
//   generate_icons.mjs icns <out .icns> <png of the iconset>...
//   generate_icons.mjs ios <svg> <out .xcassets>
//   generate_icons.mjs favicons <favicon svg> <ios svg> <out folder>
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

// The files of an .iconset that iconutil puts in an .icns, with their OSType and their size in pixels. The 64px
// images of the design export are not part of an .icns.
const ICNS_TYPES = {
    'icon_16x16.png': ['icp4', 16],
    'icon_16x16@2x.png': ['ic11', 32],
    'icon_32x32.png': ['icp5', 32],
    'icon_32x32@2x.png': ['ic12', 64],
    'icon_128x128.png': ['ic07', 128],
    'icon_128x128@2x.png': ['ic13', 256],
    'icon_256x256.png': ['ic08', 256],
    'icon_256x256@2x.png': ['ic14', 512],
    'icon_512x512.png': ['ic09', 512],
    'icon_512x512@2x.png': ['ic10', 1024],
};

// The sizes in favicon.ico
const FAVICON_ICO_SIZES = [16, 32, 48];
// The size of apple-touch-icon.png, the icon of a page on the home screen of iOS
const APPLE_TOUCH_ICON_SIZE = 180;

function pngSize(png) {
    if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
}

/// Render an image (PNG or SVG) to a PNG of size x size. RGBA, or RGB if `opaque`, which fails on any transparency.
async function render(page, image, mime, size, opaque) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<body style="margin:0"><canvas width="${size}" height="${size}"></canvas></body>`);
    const dataUrl = await page.evaluate(
        async ({ data, mime, size, opaque }) => {
            const image = new Image();
            image.src = `data:${mime};base64,${data}`;
            await image.decode();
            const ctx = document.querySelector('canvas').getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(image, 0, 0, size, size);
            if (!opaque) return ctx.canvas.toDataURL('image/png');
            const pixels = ctx.getImageData(0, 0, size, size).data;
            for (let i = 3; i < pixels.length; i += 4) {
                if (pixels[i] !== 255) throw new Error('the image must be fully opaque');
            }
            return null;
        },
        { data: image.toString('base64'), mime, size, opaque },
    );
    // The screenshot of an opaque canvas is an RGB PNG, toDataURL always gives RGBA
    if (opaque) return await page.locator('canvas').screenshot({ type: 'png', omitBackground: false });
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
}

/// The .icns of the macOS bundle from the PNGs of an .iconset. PNGs of the right size are taken as they are, the
/// design export rounds some sizes a pixel outward (17x16), those are resampled to their size.
async function icns(page, output, pngs) {
    const entries = [];
    for (const file of pngs) {
        const name = path.basename(file);
        if (!(name in ICNS_TYPES)) continue;
        const [type, size] = ICNS_TYPES[name];
        let png = await fs.readFile(file);
        const [width, height] = pngSize(png);
        if (width !== size || height !== size) png = await render(page, png, 'image/png', size, false);
        entries.push([type, png]);
    }
    const missing = Object.values(ICNS_TYPES).filter(([type]) => !entries.some(([t]) => t === type));
    if (missing.length > 0) throw new Error(`missing icns images: ${missing.map(([t]) => t).join(', ')}`);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const chunks = entries.map(([type, png]) => {
        const header = Buffer.alloc(8);
        header.write(type, 0, 'latin1');
        header.writeUInt32BE(png.length + 8, 4);
        return Buffer.concat([header, png]);
    });
    const header = Buffer.alloc(8);
    header.write('icns', 0, 'latin1');
    header.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
    await fs.writeFile(output, Buffer.concat([header, ...chunks]));
}

/// The asset catalog of iOS: one opaque 1024px RGB PNG, actool makes the sizes of iPhone and iPad. TestFlight takes the
/// same PNG.
async function ios(page, source, output) {
    const png = await render(page, await fs.readFile(source), 'image/svg+xml', 1024, true);
    const iconset = path.join(output, 'AppIcon.appiconset');
    await fs.mkdir(iconset, { recursive: true });
    const info = { version: 1, author: 'dbdc-studio' };
    const images = [{ filename: 'icon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }];
    await fs.writeFile(path.join(output, 'Contents.json'), JSON.stringify({ info }, null, 2) + '\n');
    await fs.writeFile(path.join(iconset, 'Contents.json'), JSON.stringify({ images, info }, null, 2) + '\n');
    await fs.writeFile(path.join(iconset, 'icon-1024.png'), png);
}

/// The favicons of the app: favicon.svg for the browsers that take SVG, favicon.ico with PNGs of 16, 32 and 48 pixels
/// for the others, and apple-touch-icon.png from the full-bleed artwork of iOS, which masks it like an app.
async function favicons(page, faviconSource, iosSource, output) {
    await fs.mkdir(output, { recursive: true });
    const svg = await fs.readFile(faviconSource);
    await fs.writeFile(path.join(output, 'favicon.svg'), svg);

    const pngs = [];
    for (const size of FAVICON_ICO_SIZES) pngs.push(await render(page, svg, 'image/svg+xml', size, false));
    const directory = Buffer.alloc(6 + 16 * pngs.length);
    directory.writeUInt16LE(1, 2);
    directory.writeUInt16LE(pngs.length, 4);
    let offset = directory.length;
    pngs.forEach((png, i) => {
        const entry = 6 + 16 * i;
        directory.writeUInt8(FAVICON_ICO_SIZES[i], entry);
        directory.writeUInt8(FAVICON_ICO_SIZES[i], entry + 1);
        directory.writeUInt16LE(1, entry + 4);
        directory.writeUInt16LE(32, entry + 6);
        directory.writeUInt32LE(png.length, entry + 8);
        directory.writeUInt32LE(offset, entry + 12);
        offset += png.length;
    });
    await fs.writeFile(path.join(output, 'favicon.ico'), Buffer.concat([directory, ...pngs]));

    const touch = await render(page, await fs.readFile(iosSource), 'image/svg+xml', APPLE_TOUCH_ICON_SIZE, true);
    await fs.writeFile(path.join(output, 'apple-touch-icon.png'), touch);
}

async function main() {
    const [command, ...args] = process.argv.slice(2);
    // js_run_binary runs in the output tree, the browser is in the runfiles of the tool
    const browser = await chromium.launch({
        executablePath: path.resolve(process.env.JS_BINARY__RUNFILES, '_main', process.env.DBDC_STUDIO_BROWSER_EXECUTABLE),
    });
    try {
        const page = await browser.newPage({ deviceScaleFactor: 1 });
        switch (command) {
            case 'icns':
                await icns(page, args[0], args.slice(1));
                break;
            case 'ios':
                await ios(page, args[0], args[1]);
                break;
            case 'favicons':
                await favicons(page, args[0], args[1], args[2]);
                break;
            default:
                throw new Error(`unknown command: ${command}`);
        }
    } finally {
        await browser.close();
    }
}

await main();
