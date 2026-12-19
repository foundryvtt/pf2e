import { parentPort, workerData } from "worker_threads";
import { CompendiumPack, type NamesToIdsExport } from "./compendium-pack.ts";

interface PackWorkerData {
    dirNames: string[];
    systemId: SystemId;
    json: boolean;
}

if (!parentPort) throw Error("pack-worker.ts must be run in a worker thread");
const port = parentPort;
const { dirNames, systemId, json } = workerData as PackWorkerData;

// Every worker needs every pack's names to resolve links, report them before saving
const packs = dirNames.map((dirName) => CompendiumPack.loadJSON(dirName, { systemId }));
port.postMessage(CompendiumPack.exportNamesToIds());

port.once("message", async (allNames: NamesToIdsExport[]) => {
    for (const names of allNames) {
        CompendiumPack.importNamesToIds(names);
    }
    const counts = await Promise.all(packs.map((p) => p.save({ jsonArtifacts: json })));
    port.postMessage(counts.reduce((total, c) => total + c, 0));
    port.close();
});

export type { PackWorkerData };
