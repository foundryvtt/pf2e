import type { ActorPF2e } from "@actor";
import { ActorSheetPF2e } from "./base.ts";
import { ActorSheetPF2eV2 } from "./v2/base.svelte.ts";

type AnyActorSheet = ActorSheetPF2e<ActorPF2e> | ActorSheetPF2eV2<ActorPF2e>;

/** Every open actor sheet, AppV1 and AppV2 */
function openActorSheets(): AnyActorSheet[] {
    const apps: unknown[] = [...Object.values(ui.windows), ...foundry.applications.instances.values()];
    return apps.filter((a): a is AnyActorSheet => a instanceof ActorSheetPF2e || a instanceof ActorSheetPF2eV2);
}

export { openActorSheets };
