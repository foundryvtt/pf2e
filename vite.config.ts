import type { CompendiumUUID } from "@client/utils/helpers.d.mts";
import type { ConditionSource } from "@item/base/data/index.ts";
import { svelte as sveltePlugin, vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { execFile } from "child_process";
import fs from "fs-extra";
import { globSync } from "glob";
import { minify } from "oxc-minify";
import path from "path";
import Peggy from "peggy";
import { promisify } from "util";
import * as Vite from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import duplicates from "./build/duplicates.json" with { type: "json" };
import { typecheckPlugin } from "./build/lib/typecheck-plugin.ts";
import { sluggify } from "./src/util/misc.ts";
import pf2eManifest from "./system.pf2e.json" with { type: "json" };
import sf2eManifest from "./system.sf2e.json" with { type: "json" };

const ROOT_DIR = import.meta.dirname;
const execFileAsync = promisify(execFile);
const [SYSTEM_ID, systemJSON] =
    process.env.SYSTEM_ID === "sf2e" ? (["sf2e", sf2eManifest] as const) : (["pf2e", pf2eManifest] as const);
// Started here and awaited at the end of the config, so the rest of the config loads while the conditions build
const CONDITION_SOURCES_PROMISE = (async (): Promise<ConditionSource[]> => {
    // A separate process per system: the condition build imports src through tsconfig path aliases, which the config
    // loader can't resolve, and CompendiumPack keeps state that would mix two systems in one process
    const build = async (systemId: "pf2e" | "sf2e"): Promise<ConditionSource[]> => {
        const { stdout, stderr } = await execFileAsync(
            process.execPath,
            ["--import", "tsx", "build/conditions.ts", `--system=${systemId}`],
            { cwd: ROOT_DIR, encoding: "utf-8", maxBuffer: 32 * 1024 * 1024 },
        );
        if (stderr) process.stderr.write(stderr);
        return JSON.parse(stdout);
    };
    if (SYSTEM_ID === "sf2e") return build("sf2e");
    const [sources, sf2eSources] = await Promise.all([build("pf2e"), build("sf2e")]);
    // SF2e-only conditions can reach pf2e worlds through sf2e-anachronism
    const slugs = new Set(sources.map((s) => s.system.slug));
    return [...sources, ...sf2eSources.filter((s) => !slugs.has(s.system.slug))];
})();
const EN_JSON = JSON.parse(fs.readFileSync("./static/lang/en.json", { encoding: "utf-8" }));

/** Get UUID redirects from JSON file, converting names to IDs. */
function getUuidRedirects({ systemId }: { systemId: SystemId }): Record<CompendiumUUID, CompendiumUUID> {
    const redirectJSON = JSON.parse(
        fs.readFileSync(path.resolve(ROOT_DIR, "build", "uuid-redirects", `${systemId}.json`), "utf-8"),
    );
    // Documents in pack subfolders are found through one listing per pack instead of a glob per redirect
    const subfolderFiles = new Map<string, Map<string, string>>();
    const findInSubfolders = (dirPath: string, filename: string): string | undefined => {
        let files = subfolderFiles.get(dirPath);
        if (!files) {
            files = new Map();
            for (const filePath of globSync(path.resolve(dirPath, "**/*.json"), { windowsPathsNoEscape: true })) {
                const basename = path.basename(filePath);
                if (!files.has(basename)) files.set(basename, filePath);
            }
            subfolderFiles.set(dirPath, files);
        }
        return files.get(filename);
    };
    for (const [from, to] of Object.entries<string>(redirectJSON)) {
        const [, , pack, documentType, name] = to.split(".", 5);
        const packDir = systemJSON.packs
            .find((p) => p.type === documentType && p.name === pack)
            ?.path.replace(/^packs/, `packs/${systemId}`);
        if (!packDir) throw new Error(`No ${documentType} pack named ${pack} for UUID redirect ${from}`);
        const dirPath = path.resolve(ROOT_DIR, packDir);
        const filename = `${sluggify(name)}.json`;
        const jsonPath = fs.existsSync(path.resolve(dirPath, filename))
            ? path.resolve(dirPath, filename)
            : findInSubfolders(dirPath, filename);
        if (!jsonPath) throw new Error(`Failure looking up pack JSON for ${to}`);
        const docJSON = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
        const id = docJSON._id;
        if (!id) throw new Error(`No UUID redirect match found for ${documentType} ${name} in ${pack}`);
        redirectJSON[from] = `Compendium.${systemId}.${pack}.${documentType}.${id}`;
    }

    return redirectJSON;
}

/** Map PF2e pack names to their SF2e counterpart and the IDs of the documents in it, including PF2e duplicates */
function getSF2ePacks(): Record<string, { name: string; ids: Set<string> } | undefined> {
    const readIds = (paths: string[]) => paths.map((p): string => JSON.parse(fs.readFileSync(p, "utf-8"))._id);
    const globJSON = (dirPath: string) =>
        globSync(path.resolve(dirPath, "**/*.json"), { windowsPathsNoEscape: true, ignore: "**/_folders.json" });

    return Object.fromEntries(
        pf2eManifest.packs.flatMap((pf2ePack) => {
            const sf2ePack = sf2eManifest.packs.find((p) => p.path === pf2ePack.path);
            if (!sf2ePack) return [];
            const dirName = path.basename(sf2ePack.path);
            const ids = readIds(globJSON(path.resolve(ROOT_DIR, "packs/sf2e", dirName)));
            const duplicateSlugs = new Set(
                duplicates
                    .flatMap((g) => (g.entries as Record<string, string[] | undefined>)[dirName] ?? [])
                    .map((n) => sluggify(n)),
            );
            if (duplicateSlugs.size > 0) {
                const pf2ePaths = globJSON(path.resolve(ROOT_DIR, "packs/pf2e", dirName));
                ids.push(...readIds(pf2ePaths.filter((p) => duplicateSlugs.has(path.basename(p, ".json")))));
            }
            return [[pf2ePack.name, { name: sf2ePack.name, ids: new Set(ids) }]];
        }),
    );
}

const config = Vite.defineConfig(async ({ command, mode }): Promise<Vite.UserConfig> => {
    const buildMode = mode === "production" ? "production" : "development";
    const outDir = `dist/${SYSTEM_ID}`;
    const rollGrammar = fs.readFileSync("roll-grammar.peggy", { encoding: "utf-8" });
    const ROLL_PARSER = Peggy.generate(rollGrammar, { output: "source" }).replace(
        'return {\n    StartRules: ["Expression"],\n    SyntaxError: peg$SyntaxError,\n    parse: peg$parse,\n  };',
        'AbstractDamageRoll.parser = { StartRules: ["Expression"], SyntaxError: peg$SyntaxError, parse: peg$parse };',
    );

    const { foundryPort, serverPort } =
        command === "serve"
            ? (() => {
                  // Load foundry config if available to potentially use a different port
                  const FOUNDRY_CONFIG = fs.existsSync("./foundryconfig.json")
                      ? JSON.parse(fs.readFileSync("./foundryconfig.json", { encoding: "utf-8" }))
                      : null;
                  const foundryPort = Number(FOUNDRY_CONFIG?.foundryPort) || 30000;
                  const serverPort = Number(FOUNDRY_CONFIG?.port) || 30001;
                  console.log(`Connecting to foundry hosted at http://localhost:${foundryPort}/`);
                  return { foundryPort, serverPort };
              })()
            : { foundryPort: 30000, serverPort: 30001 };

    // sf2e styling is appended to the main stylesheet only. Svelte components are system-agnostic and theme
    // themselves through CSS custom properties.
    const stylesDir = path.resolve(ROOT_DIR, "src/styles").split(path.sep).join("/");
    const staticDir = path.resolve(ROOT_DIR, "static").split(path.sep).join("/");
    const sf2eStyles: Vite.Plugin = {
        name: "sf2e-styles",
        enforce: "pre",
        transform: (code, id) => {
            if (SYSTEM_ID !== "sf2e") return;
            if (id === `${stylesDir}/main.css`) {
                return `${code}\n@import "./sf2e/tokens.css" layer(tokens);\n@import "./sf2e/index.css" layer(base);`;
            }
            if (id === `${stylesDir}/vite-hmr.css`) {
                const tokens = `@import "./sf2e/tokens.css" layer(system.tokens);`;
                return `${code}\n${tokens}\n@import "./sf2e/index.css" layer(system.base);`;
            }
            return;
        },
    };

    // Sub-layers of `system` are declared in styles/layers.css. Foundry imports the built stylesheet into `system`;
    // the dev server serves styles itself, so they name `system` explicitly there.
    const systemLayer = command === "serve" ? "system." : "";
    const componentLayer = {
        name: "svelte-component-layer",
        // Third-party components are layered with the other vendor CSS
        style: ({ content, filename }: { content: string; filename?: string }) =>
            filename?.includes("node_modules") ? undefined : { code: `@layer ${systemLayer}components { ${content} }` },
    };
    // Third-party CSS gets its own layer. It can end up ahead of layers.css in the bundle, so it repeats the layer
    // order to keep its own layer from being declared first.
    const layerOrder = fs
        .readFileSync(path.resolve(ROOT_DIR, "src/styles/layers.css"), "utf-8")
        .match(/@layer [^;]+;/)?.[0];
    const vendorLayer: Vite.Plugin = {
        name: "vendor-layer",
        transform: (code, id) => {
            if (!/node_modules\/.+\.css$/.test(id)) return;
            const layered = `${layerOrder}\n@layer vendor { ${code} }`;
            return command === "serve" ? `@layer system { ${layered} }` : layered;
        },
    };

    const plugins = [
        sf2eStyles,
        vendorLayer,
        // CI type-checks in its own job with svelte-check, which also covers .ts files
        typecheckPlugin({ root: ROOT_DIR, build: !process.env.CI }),
        sveltePlugin({
            configFile: false,
            preprocess: [vitePreprocess(), componentLayer],
        }),
    ];
    const packUUIDPattern = /Compendium\.pf2e\.[^\]]+/g;
    const sf2ePacks = SYSTEM_ID === "sf2e" ? getSF2ePacks() : {};
    // UUIDs of PF2e-only content are left alone for PF2e Anachronism to redirect
    const adjustUUIDForSF2e = (s: string): string =>
        s.replace(packUUIDPattern, (uuid) => {
            const [, , pf2ePackName, , id] = uuid.split(".");
            const sf2ePack = sf2ePacks[pf2ePackName];
            return sf2ePack?.ids.has(id)
                ? uuid.replace(`Compendium.pf2e.${pf2ePackName}.`, `Compendium.sf2e.${sf2ePack.name}.`)
                : uuid;
        });
    if (buildMode === "production") {
        plugins.push(
            // Handle minification after build to allow for tree-shaking and whitespace minification
            // "Note the build.minify option does not minify whitespaces when using the 'es' format in lib mode, as it
            // removes pure annotations and breaks tree-shaking."
            {
                name: "minify",
                renderChunk: {
                    order: "post",
                    handler: async (code, chunk) => {
                        console.log(chunk.fileName);
                        return chunk.fileName.endsWith(".mjs")
                            ? minify(chunk.fileName, code, {
                                  module: true,
                                  compress: { keepNames: { class: true, function: true } },
                                  mangle: { keepNames: true },
                              })
                            : code;
                    },
                },
            },
            // Replace pf2e UUIDs with sf2e ones
            {
                name: "transformLangFile",
                renderStart: {
                    order: "post",
                    handler: async (outputOptions) => {
                        if (SYSTEM_ID === "pf2e") return;
                        const langDir = path.join(outputOptions.dir ?? "", "lang");
                        const langFilenames = fs.readdirSync(langDir);
                        for (const filename of langFilenames) {
                            const filePath = path.join(langDir, filename);
                            const content = fs.readFileSync(filePath, { encoding: "utf-8" });
                            fs.writeFileSync(filePath, adjustUUIDForSF2e(content));
                        }
                    },
                },
            },
            // Move system banners into place and delete other system's
            {
                name: "moveSystemBanners",
                renderStart: {
                    handler: async (outputOptions) => {
                        const outDir = outputOptions.dir ?? "";
                        const otherSystemId = SYSTEM_ID === "pf2e" ? "sf2e" : "pf2e";
                        const bannersDir = path.join(outDir, "assets", "system-banners");
                        await fs.promises.rm(path.join(bannersDir, otherSystemId), { recursive: true, force: true });
                        for (const filename of await fs.promises.readdir(path.join(bannersDir, SYSTEM_ID))) {
                            const prebuildPath = path.join(bannersDir, SYSTEM_ID, filename);
                            await fs.promises.rename(prebuildPath, path.join(bannersDir, filename));
                        }
                        await fs.promises.rm(path.join(bannersDir, SYSTEM_ID), { recursive: true, force: true });
                    },
                },
            },
            ...viteStaticCopy({
                targets: [
                    { src: `system.${SYSTEM_ID}.json`, dest: ".", rename: "system.json" },
                    { src: "CHANGELOG.md", dest: "." },
                    { src: "README.md", dest: "." },
                    { src: "CONTRIBUTING.md", dest: "." },
                ],
            }),
        );
    } else {
        plugins.push(
            // Foundry expects all esm files listed in system.json to exist: create empty vendor module when in dev mode
            {
                name: "touch-vendor-mjs",
                apply: "build",
                writeBundle: {
                    async handler() {
                        fs.closeSync(fs.openSync(path.resolve(outDir, "vendor.mjs"), "w"));
                    },
                },
            },
            // Vite HMR is only preconfigured for css files: add handler for HBS templates and localization JSON
            {
                name: "hmr-handler",
                apply: "serve",
                handleHotUpdate(context) {
                    // Only static/ holds the system's lang files and templates
                    if (!context.file.startsWith(`${staticDir}/`)) return;
                    if (context.file.endsWith("en.json")) {
                        const basePath = context.file.slice(context.file.indexOf("lang/"));
                        console.debug(`Updating lang file at ${basePath}`);
                        const content = fs.readFileSync(context.file, { encoding: "utf-8" });
                        const adjusted = SYSTEM_ID === "sf2e" ? adjustUUIDForSF2e(content) : content;
                        fs.writeFileSync(path.join(outDir, basePath), adjusted);
                        context.server.ws.send({
                            type: "custom",
                            event: "lang-update",
                            data: { path: `systems/${SYSTEM_ID}/${basePath}` },
                        });
                    } else if (context.file.endsWith(".hbs")) {
                        const basePath = context.file.slice(context.file.indexOf("templates/"));
                        console.debug(`Updating template file at ${basePath}`);
                        void fs.promises.copyFile(context.file, `${outDir}/${basePath}`).then(() => {
                            context.server.ws.send({
                                type: "custom",
                                event: "template-update",
                                data: { path: `systems/${SYSTEM_ID}/${basePath}` },
                            });
                        });
                    }
                },
            },
        );

        // Add system CSS layer for HMR
        const mainCss = path.resolve(ROOT_DIR, "src/pf2e.ts").split(path.sep).join("/");
        plugins.push({
            name: "hmr-layers",
            apply: "serve",
            transform: (code, id) => {
                if (id === mainCss) {
                    return code.replace("styles/main.css", "styles/vite-hmr.css");
                } else if (id === `${stylesDir}/layers.css`) {
                    return `@layer system { ${code} }`;
                }
                return;
            },
        });
    }

    // Create dummy files for vite dev server
    if (command === "serve") {
        const message = "This file is for a running vite dev server and is not copied to a build.";
        fs.writeFileSync("./index.html", `<h1>${message}</h1>\n`);
        if (!fs.existsSync("./styles")) fs.mkdirSync("./styles");
        fs.writeFileSync(`./styles/${SYSTEM_ID}.css`, `/** ${message} */\n`);
        fs.writeFileSync(`./${SYSTEM_ID}.mjs`, `/** ${message} */\n\nimport "./src/pf2e.ts";\n`);
        fs.writeFileSync("./vendor.mjs", `/** ${message} */\n`);
    }

    const codeSplitting: Vite.Rolldown.CodeSplittingOptions =
        buildMode === "production"
            ? {
                  groups: [
                      {
                          name: "vendor",
                          test: /node_modules/,
                      },
                  ],
              }
            : {};

    const uuidRedirects = getUuidRedirects({ systemId: SYSTEM_ID });
    const CONDITION_SOURCES = await CONDITION_SOURCES_PROMISE;

    return {
        base: command === "build" ? "./" : `/systems/${SYSTEM_ID}/`,
        publicDir: "static",
        define: {
            SYSTEM_ID: JSON.stringify(SYSTEM_ID),
            SYSTEM_NAME: JSON.stringify(SYSTEM_ID === "pf2e" ? "PF2e" : "SF2e"),
            BUILD_MODE: JSON.stringify(buildMode),
            CONDITION_SOURCES: JSON.stringify(CONDITION_SOURCES),
            EN_JSON: JSON.stringify(EN_JSON),
            ROLL_PARSER: JSON.stringify(ROLL_PARSER),
            UUID_REDIRECTS: JSON.stringify(uuidRedirects),
            fa: "foundry.applications",
            fav1: "foundry.appv1",
            fc: "foundry.canvas",
            fd: "foundry.documents",
            fh: "foundry.helpers",
            fu: "foundry.utils",
        },
        resolve: { tsconfigPaths: true },
        // Pre-bundle dependencies before the first hot request since we don't have HTML for vite to scan
        optimizeDeps: {
            entries: ["src/pf2e.ts"],
            // Prebundling compiles a Svelte library's styles into an unlayered <style>, outranking all system CSS
            exclude: ["svelecte"],
        },
        build: {
            outDir,
            emptyOutDir: false, // Fails if world is running due to compendium locks: handled with `npm run clean`
            minify: false,
            sourcemap: buildMode === "development",
            lib: {
                name: SYSTEM_ID,
                entry: "src/pf2e.ts",
                formats: ["es"],
                fileName: SYSTEM_ID,
            },
            rolldownOptions: {
                external: /(?:\.\.\/icons\/[a-z]+\/[-a-z/]+\.webp|ui\/parchment\.jpg)$/,
                output: {
                    assetFileNames: `styles/${SYSTEM_ID}.css`,
                    chunkFileNames: "[name].mjs",
                    entryFileNames: `${SYSTEM_ID}.mjs`,
                    codeSplitting,
                },
                watch: { buildDelay: 100 },
            },
            target: "es2024",
        },
        server: {
            port: serverPort,
            open: "/game",
            proxy: {
                [`^(?!/systems/${SYSTEM_ID}/)`]: `http://localhost:${foundryPort}/`,
                [`^/systems/${SYSTEM_ID}/(?:assets|lang)`]: `http://localhost:${foundryPort}/`,
                "/socket.io": {
                    target: `ws://localhost:${foundryPort}`,
                    ws: true,
                },
            },
            watch: { ignored: ["dist", "packs", "packs-temp", "tests"].map((d) => path.resolve(ROOT_DIR, d, "**")) },
        },
        plugins,
        dev: { sourcemap: { js: true, css: buildMode === "development" } },
    };
});

export default config;
