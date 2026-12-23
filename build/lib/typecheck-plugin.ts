import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import type * as Vite from "vite";

const TSC_PATH = path.join(
    path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
    "bin",
    "tsc",
);
const ERROR_PATTERN = /^(.+)\((\d+),(\d+)\): error (TS\d+: .*)$/;

interface TypecheckError {
    /** Absolute path, absent for config errors and crashes */
    file?: string;
    line?: number;
    column?: number;
    message: string;
}

interface TypecheckResult {
    errors: TypecheckError[];
    seconds: number;
}

/**
 * Type-check with a short-lived `tsc` process instead of a resident language service.
 * One-off builds fail on type errors, while the dev server and watch builds report them without blocking.
 */
function typecheckPlugin({ root, build = true }: { root: string; build?: boolean }): Vite.Plugin {
    let child: ChildProcess | null = null;
    let config: Vite.ResolvedConfig;
    let pending: Promise<TypecheckResult | null> | null = null;

    /** Resolves to `null` when a newer check supersedes this one */
    const run = (): Promise<TypecheckResult | null> => {
        child?.kill();
        const started = performance.now();
        const tsBuildInfoFile = path.resolve(root, "node_modules/.cache/typecheck.tsbuildinfo");
        // Content mappers (Svelte) only run with --runExternalCode
        const args = [
            TSC_PATH,
            "--noEmit",
            "--runExternalCode",
            "--pretty",
            "false",
            "--incremental",
            "--tsBuildInfoFile",
            tsBuildInfoFile,
        ];
        // Same Svelte config as `svelte-check --config`, read by the content mapper from svelte-check's env variable
        const env = { ...process.env, SVELTE_TS_CONTENT_MAPPER_CONFIG: path.resolve(root, "svelte.config.js") };
        const proc = spawn(process.execPath, args, { cwd: root, env });
        child = proc;
        let output = "";
        proc.stdout.on("data", (chunk) => (output += chunk));
        proc.stderr.on("data", (chunk) => (output += chunk));

        return new Promise((resolve) => {
            proc.on("close", (code) => {
                if (child !== proc) return resolve(null);
                child = null;
                const errors: TypecheckError[] = [];
                for (const line of output.split(/\r?\n/)) {
                    const match = ERROR_PATTERN.exec(line);
                    if (match) {
                        const [, file, line, column, message] = match;
                        errors.push({
                            file: path.resolve(root, file),
                            line: Number(line),
                            column: Number(column),
                            message,
                        });
                    } else if (line.startsWith(" ") && errors.length > 0) {
                        errors[errors.length - 1].message += `\n${line}`;
                    }
                }
                if (code !== 0 && errors.length === 0) {
                    errors.push({ message: output.trim() || `tsc exited with code ${code}` });
                }
                resolve({ errors, seconds: (performance.now() - started) / 1000 });
            });
        });
    };

    const report = (result: TypecheckResult): void => {
        const { logger } = config;
        const time = `(${result.seconds.toFixed(1)}s)`;
        if (result.errors.length === 0) {
            logger.info(`Type check passed ${time}`, { timestamp: true });
        } else {
            const count = result.errors.length === 1 ? "1 type error" : `${result.errors.length} type errors`;
            const lines = result.errors.map((e) =>
                e.file ? `${path.relative(root, e.file)}(${e.line},${e.column}): error ${e.message}` : e.message,
            );
            logger.error([...lines, `Type check found ${count} ${time}`].join("\n"), { timestamp: true });
        }
    };

    return {
        name: "typecheck",
        configResolved(resolved) {
            config = resolved;
        },
        configureServer(server) {
            let latest: TypecheckResult | null = null;
            let timeout: NodeJS.Timeout | undefined;
            const check = async (): Promise<void> => {
                const result = await run();
                if (!result) return;
                latest = result;
                report(result);
                server.ws.send("typecheck-result", { errors: result.errors });
            };
            // TS changes reload the page, so a freshly loaded client asks for the latest result
            server.ws.on("typecheck-request", (_data, client) => {
                if (latest) client.send("typecheck-result", { errors: latest.errors });
            });
            server.watcher.on("all", (_event, file) => {
                if (!/\.(?:m?ts|svelte)$/.test(file)) return;
                clearTimeout(timeout);
                timeout = setTimeout(check, 200);
            });
            void check();
        },
        buildStart() {
            if (config.command !== "build" || !build) return;
            if (this.meta.watchMode) {
                void run().then((result) => result && report(result));
            } else {
                pending = run();
            }
        },
        buildEnd(error) {
            // A failed build never reaches generateBundle
            if (error) child?.kill();
        },
        // Awaited as late as possible so rendering and the static copy run during the check
        async generateBundle() {
            if (!pending) return;
            const result = await pending;
            pending = null;
            if (!result?.errors.length) return;
            report(result);
            this.error(`Type check failed with ${result.errors.length} error(s)`);
        },
    };
}

export { typecheckPlugin };
