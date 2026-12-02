import type { ActorPF2e } from "@actor";
import type { ActorSheetPF2eV2, SheetPermissions } from "../../v2/base.svelte.ts";
import type { RollOptionToggleActions } from "./types.ts";

/** Roll-option toggle operations for a sheet, if the user may change them */
function createRollOptionToggleActions(
    sheet: ActorSheetPF2eV2<ActorPF2e>,
    { editable }: SheetPermissions,
): RollOptionToggleActions | undefined {
    if (!editable) return undefined;
    const actor = sheet.actor;
    return {
        toggle: async (toggle, checked, suboption) => {
            try {
                await actor.toggleRollOption(toggle.domain, toggle.option, toggle.itemId, checked, suboption);
            } catch (error) {
                sheet.reportError(error);
            }
            const current = actor.synthetics.toggles[toggle.domain]?.[toggle.option];
            return {
                checked: !!current?.checked,
                suboption: current?.suboptions.find((s) => s.selected)?.value ?? null,
            };
        },
    };
}

export { createRollOptionToggleActions };
