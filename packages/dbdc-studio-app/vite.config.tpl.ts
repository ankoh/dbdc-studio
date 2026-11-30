// The config of Vite for the builds and the dev server of DBDC Studio. The genrule :vite_config of BUILD.bazel fills in
// the version of the build and writes vite.config.generated.mts. Modelled on packages/dashql-app/vite.config.tpl.ts of
// DashQL, without the source aliases of the DashQL packages: they come from npm.
import react from '@vitejs/plugin-react';
import { checker } from 'vite-plugin-checker';
import * as vite from 'vite';
import * as path from 'node:path';
import { readFileSync } from 'node:fs';
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';

const DBDC_STUDIO_VERSION = '@@DBDC_STUDIO_VERSION@@';
const DBDC_STUDIO_COMMIT = '@@DBDC_STUDIO_COMMIT@@';
const HYPERDB_WASM_VERSION = '@@HYPERDB_WASM_VERSION@@';

// Does a chunk or a chunk it imports, statically or dynamically, reference a Wasm asset? The HyperDB module ships
// precompressed, its asset is hyperdb-wasm.wasm.[hash].br.
function loadsWasm(entry: vite.Rollup.OutputChunk, bundle: vite.Rollup.OutputBundle): boolean {
    const pending = [entry.fileName];
    const visited = new Set<string>();
    for (let fileName = pending.pop(); fileName !== undefined; fileName = pending.pop()) {
        const chunk = bundle[fileName];
        if (visited.has(fileName) || chunk?.type !== 'chunk') continue;
        visited.add(fileName);
        for (const asset of chunk.viteMetadata?.importedAssets ?? []) {
            if (/\.wasm(\.|$)/.test(path.basename(asset))) return true;
        }
        pending.push(...chunk.imports, ...chunk.dynamicImports);
    }
    return false;
}

export default vite.defineConfig(({ mode }) => {
    // The renderer of the native host
    const isNativeBuild = mode === 'native';
    // Unminified and with source maps, for the coverage of the browser tests
    const isCoverageBuild = mode === 'coverage';
    const base = isNativeBuild ? './' : '/';
    const rootDir = process.cwd();
    // The html entry pages live in entrypoints/, the root of Vite. They reach the sources with ../src.
    const entrypointsDir = path.join(rootDir, 'entrypoints');
    const nodeModules = path.resolve(rootDir, '../../node_modules');

    // The pages deployment ships WebAssembly pre-compressed with Brotli, like hyperdb-wasm does. Each `x.HASH.wasm` is
    // replaced by `x.HASH.wasm.br` and the references in the JS are rewritten. `_headers` serves them with
    // `Content-Encoding: br`, so fetch() and WebAssembly.instantiateStreaming() see plain WebAssembly.
    const precompressWasm = {
        name: 'dbdc-studio-precompress-wasm',
        enforce: 'post' as const,
        generateBundle(this: vite.Rollup.PluginContext, _options: unknown, bundle: vite.Rollup.OutputBundle): void {
            const renamed = new Map<string, string>();
            for (const [fileName, item] of Object.entries(bundle)) {
                if (item.type !== 'asset' || !fileName.endsWith('.wasm')) continue;
                const source = Buffer.from(item.source);
                const compressed = brotliCompressSync(source, {
                    params: {
                        [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY,
                        // 16 MiB, the largest window that every decoder has to support
                        [zlibConstants.BROTLI_PARAM_LGWIN]: 24,
                        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: source.length,
                    },
                });
                this.emitFile({ type: 'asset', fileName: `${fileName}.br`, source: compressed });
                delete bundle[fileName];
                renamed.set(path.posix.basename(fileName), path.posix.basename(`${fileName}.br`));
                console.info(`brotli ${fileName}: ${source.length} -> ${compressed.length} bytes`);
            }
            if (renamed.size === 0) {
                throw new Error('dbdc-studio-precompress-wasm found no WebAssembly to compress');
            }
            const unreferenced = new Set(renamed.keys());
            for (const [fileName, item] of Object.entries(bundle)) {
                let code: string | undefined;
                if (item.type === 'chunk') code = item.code;
                else if (/\.(m?js|html|css)$/.test(fileName)) code = Buffer.from(item.source).toString('utf8');
                if (code === undefined) continue;
                let rewritten = code;
                for (const [from, to] of renamed) {
                    if (!rewritten.includes(from)) continue;
                    rewritten = rewritten.split(from).join(to);
                    unreferenced.delete(from);
                }
                if (rewritten === code) continue;
                if (item.type === 'chunk') item.code = rewritten;
                else item.source = rewritten;
            }
            if (unreferenced.size > 0) {
                throw new Error(`dbdc-studio-precompress-wasm: nothing refers to ${[...unreferenced].join(', ')}`);
            }
        },
    };

    // The Content-Security-Policy of the html entry pages forbids inline scripts. A build fails on an inline script,
    // the browser would only block it at runtime. The dev server injects one, the React Refresh preamble.
    const inlineScripts = {
        name: 'dbdc-studio-inline-scripts',
        transformIndexHtml: {
            order: 'pre' as const,
            handler(html: string, ctx: vite.IndexHtmlTransformContext): string {
                if (ctx.server != null) {
                    return html.replace(/\bscript-src /g, "script-src 'unsafe-inline' ");
                }
                if (/\bscript-src [^;"]*'unsafe-inline'/.test(html)) {
                    throw new Error(`${ctx.path}: script-src allows 'unsafe-inline'`);
                }
                for (const [, attributes, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
                    if (!/\bsrc\s*=/.test(attributes) && body.trim() !== '') {
                        throw new Error(`${ctx.path}: inline script, the Content-Security-Policy blocks it`);
                    }
                }
                return html;
            },
        },
    };

    // 'wasm-unsafe-eval' lets a page compile WebAssembly. Only script-src carries it, and only on pages whose bundle
    // loads a Wasm module.
    const wasmCompilation = {
        name: 'dbdc-studio-wasm-compilation',
        transformIndexHtml: {
            order: 'post' as const,
            handler(html: string, ctx: vite.IndexHtmlTransformContext): string {
                if (/\bdefault-src [^;"]*'wasm-unsafe-eval'/.test(html)) {
                    throw new Error(`${ctx.path}: default-src allows 'wasm-unsafe-eval', only script-src needs it`);
                }
                if (ctx.bundle == null || ctx.chunk == null || !html.includes('Content-Security-Policy')) {
                    return html;
                }
                const allowed = /\bscript-src [^;"]*'wasm-unsafe-eval'/.test(html);
                const loaded = loadsWasm(ctx.chunk, ctx.bundle);
                if (allowed && !loaded) {
                    throw new Error(`${ctx.path}: script-src allows 'wasm-unsafe-eval', the page loads no Wasm module`);
                }
                if (!allowed && loaded) {
                    throw new Error(`${ctx.path}: the page loads a Wasm module, script-src lacks 'wasm-unsafe-eval'`);
                }
                return html;
            },
        },
    };

    // The app reads the config of the deployment at /static/config.json (src/config/app_config.tsx), the bundles copy it
    // there. The dev server has no public folder, it serves the file of the sources.
    const devConfig = {
        name: 'dbdc-studio-dev-config',
        apply: 'serve' as const,
        configureServer(server: vite.ViteDevServer): void {
            server.middlewares.use('/static/config.json', (_request, response) => {
                response.setHeader('Content-Type', 'application/json');
                response.end(readFileSync(path.join(rootDir, 'static/config.json')));
            });
        },
    };

    // The dev server reads files outside of its root under /@fs, a build resolves ../src against the file of the page
    const entrypointFiles = {
        name: 'dbdc-studio-entrypoint-files',
        apply: 'serve' as const,
        transformIndexHtml: {
            order: 'pre' as const,
            handler(html: string): string {
                return html.replace(/(\s(?:src|href|content)=")\.\.\/(src|static)\//g, `$1/@fs${rootDir}/$2/`);
            },
        },
    };

    return {
        plugins: [
            react(),
            devConfig,
            entrypointFiles,
            inlineScripts,
            wasmCompilation,
            ...(mode === 'pages' ? [precompressWasm] : []),
            // In the Bazel sandbox, HTML entry files are symlinks to the execroot. Rolldown follows them during input
            // resolution and computes a ../../execroot/... output name, which it rejects. Keep the sandbox path.
            {
                name: 'bazel-preserve-html-entry-symlinks',
                enforce: 'pre' as const,
                resolveId(id: string): string | undefined {
                    if (id.endsWith('.html') && path.isAbsolute(id)) {
                        return id;
                    }
                },
            },
            checker({
                enableBuild: false,
                typescript: { root: rootDir, tsconfigPath: 'tsconfig.bazel.json' },
            }),
        ],
        root: entrypointsDir,
        publicDir: false,
        base,
        build: {
            emptyOutDir: true,
            target: 'es2022',
            cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'],
            rolldownOptions: {
                input: {
                    app: path.join(entrypointsDir, 'index.html'),
                    oauth: path.join(entrypointsDir, 'oauth.html'),
                    // The query of a link in the side panel of Slack, see docs/design/slack_app.md
                    embed: path.join(entrypointsDir, 'embed.html'),
                },
                output: {
                    entryFileNames: 'static/js/[name].[hash].js',
                    chunkFileNames: 'static/js/[name].[hash].js',
                    assetFileNames: (assetInfo) => {
                        const name = (assetInfo?.names.length > 0 ? assetInfo.names[0] : '');
                        const ext = (assetInfo as { extname?: string }).extname ?? '';
                        if (/\.(css)$/.test(name) || ext === '.css') return 'static/css/[name].[hash][extname]';
                        if (/\.(wasm|wasm\.map)$/.test(name) || ext === '.wasm') return 'static/wasm/[name].[hash][extname]';
                        if (/\.(js|mjs)$/i.test(name) || ext === '.js' || ext === '.mjs') return 'static/js/[name].[hash][extname]';
                        return 'static/assets/[name].[hash][extname]';
                    },
                },
            },
            minify: mode !== 'development' && !isCoverageBuild ? 'oxc' : false,
            sourcemap: isCoverageBuild,
            cssCodeSplit: true,
            modulePreload: { polyfill: false },
        },
        define: {
            __DBDC_STUDIO_VERSION__: JSON.stringify(DBDC_STUDIO_VERSION),
            __DBDC_STUDIO_GIT_COMMIT__: JSON.stringify(DBDC_STUDIO_COMMIT),
            __HYPERDB_WASM_VERSION__: JSON.stringify(HYPERDB_WASM_VERSION),
            __DBDC_STUDIO_NATIVE__: JSON.stringify(isNativeBuild),
        },
        resolve: {
            // The editor of the console and the prompt of the shell share one instance of the state and the view
            dedupe: ['@codemirror/state', '@codemirror/view'],
            alias: [
                // The symbol atlas of @akohn/dashql-react, the code copied from DashQL imports it by this name
                {
                    find: /^@akohn\/dashql-svg-symbols$/,
                    replacement: path.join(nodeModules, '@akohn/dashql-react/dist/symbols.svg'),
                },
                {
                    find: /^@dbdc-studio\/hyperdb-wasm-worker\?url$/,
                    replacement: path.join(nodeModules, 'hyperdb-wasm/dist/browser_worker.js') + '?url',
                }, {
                    find: /^@dbdc-studio\/hyperdb-wasm-js\?url$/,
                    replacement: path.join(nodeModules, 'hyperdb-wasm/dist/hyperdb-wasm.js') + '?url',
                }, {
                    find: /^@dbdc-studio\/hyperdb-wasm\?url$/,
                    replacement: path.join(nodeModules, 'hyperdb-wasm/dist/hyperdb-wasm.wasm.br') + '?url',
                },
            ],
        },
        css: {
            modules: {
                localsConvention: 'camelCase',
                generateScopedName: mode === 'development' ? '[local]_[hash:base64:5]' : '[hash:base64]',
            },
        },
        server: {
            // Not 9002 or 9003 of DashQL (the app and dashql.org), so that both dev servers run side by side
            port: 9103,
            strictPort: true,
            hmr: true,
            cors: true,
            // Cross-origin isolation for SharedArrayBuffer, the same headers as _headers
            headers: {
                'Cross-Origin-Opener-Policy': 'same-origin',
                'Cross-Origin-Embedder-Policy': 'require-corp',
                'Document-Isolation-Policy': 'isolate-and-require-corp',
            },
            fs: { allow: [rootDir, nodeModules] },
        },
        optimizeDeps: {
            include: ['react', 'react-dom', 'react-router-dom'],
            exclude: [
                '@akohn/dashql',
                '@akohn/dashql-react',
                '@dbdc-studio/hyperdb-wasm?url',
                '@dbdc-studio/hyperdb-wasm-js?url',
                '@dbdc-studio/hyperdb-wasm-worker?url',
            ],
        },
        worker: {
            format: 'es',
            rolldownOptions: {
                output: {
                    entryFileNames: 'static/js/[name].[hash].js',
                    chunkFileNames: 'static/js/[name].[hash].js',
                    assetFileNames: 'static/assets/[name].[hash][extname]',
                },
            },
        },
    };
});
