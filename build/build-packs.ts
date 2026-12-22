import fs from "fs";
import os from "os";
import path from "path";
import url from "url";
import { Worker } from "worker_threads";
import yargs, { Argv } from "yargs";
import { PackError, type NamesToIdsExport } from "./lib/compendium-pack.ts";
import type { PackWorkerData } from "./lib/pack-worker.ts";

const argv = yargs(process.argv.slice(2)) as Argv<{ system: SystemId; json: boolean }>;
const args = argv
    .command("$0 [system] [json]", "Build compendium packs into LevelDB databases or JSON assets", () => {
        argv.option("system", {
            describe: "The FVTT system for which to build packs",
            type: "string",
            choices: ["pf2e", "sf2e"],
            default: "pf2e",
        }).option("json", {
            describe: "Create JSON assets for translator distribution",
            type: "boolean",
            default: false,
        });
    })
    .help(false)
    .version(false)
    .parseSync();

const __dirname = url.fileURLToPath(new URL(".", import.meta.url));
const inDir = path.resolve(__dirname, "..", "packs", args.system);
const outDir = path.resolve(__dirname, "..", "dist", args.system, "packs");
if (!args.json) {
    await fs.promises.rm(outDir, { recursive: true, force: true });
    await fs.promises.mkdir(outDir, { recursive: true });
}

const dirNames = fs.readdirSync(inDir);
if (dirNames.length === 0) throw PackError("No data available to build packs.");

// Spread packs across worker threads, balanced by file count
const fileCounts = new Map(dirNames.map((d) => [d, fs.readdirSync(path.join(inDir, d), { recursive: true }).length]));
const groups = Array.from({ length: Math.min(os.availableParallelism(), dirNames.length) }, () => ({
    dirNames: [] as string[],
    fileCount: 0,
}));
for (const dirName of [...dirNames].sort((a, b) => (fileCounts.get(b) ?? 0) - (fileCounts.get(a) ?? 0))) {
    const group = groups.reduce((smallest, g) => (g.fileCount < smallest.fileCount ? g : smallest));
    group.dirNames.push(dirName);
    group.fileCount += fileCounts.get(dirName) ?? 0;
}

const workers = groups.map(({ dirNames }) => {
    const workerData: PackWorkerData = { dirNames, systemId: args.system, json: args.json };
    const worker = new Worker(new URL("./lib/pack-worker.ts", import.meta.url), { workerData });
    worker.once("error", (error) => {
        console.error(error);
        process.exit(1);
    });
    worker.once("exit", (code) => {
        if (code !== 0) process.exit(1);
    });
    return worker;
});
const nextMessage = <T>(worker: Worker): Promise<T> => new Promise((resolve) => worker.once("message", resolve));

const allNames = await Promise.all(workers.map((w) => nextMessage<NamesToIdsExport>(w)));
const documentCounts = workers.map((w) => nextMessage<number>(w));
for (const worker of workers) {
    worker.postMessage(allNames);
}
const total = (await Promise.all(documentCounts)).reduce((total, c) => total + c, 0);

console.log(`Created ${dirNames.length} packs with ${total} documents.`);
