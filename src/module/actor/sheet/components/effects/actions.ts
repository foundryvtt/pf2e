import type { ActorPF2e } from "@actor";
import type { AbstractEffectPF2e } from "@item";
import type { ActorSheetPF2eV2, SheetPermissions } from "../../v2/base.svelte.ts";
import type { EffectActions } from "./types.ts";

/** Effect operations for a sheet, omitting those the user may not perform */
function createEffectActions(sheet: ActorSheetPF2eV2<ActorPF2e>, { editable }: SheetPermissions): EffectActions {
    const actor = sheet.actor;
    const effect = (id: string): AbstractEffectPF2e<ActorPF2e> | null => {
        const item = actor.items.get(id) ?? actor.conditions.get(id);
        return item?.isOfType("affliction", "condition", "effect") ? item : null;
    };
    const actions: EffectActions = {
        toChat: (id, event) => void effect(id)?.toMessage(event),
        resolve: effect,
    };
    if (!editable) return actions;

    return {
        ...actions,
        increase: async (id) => effect(id)?.increase(),
        decrease: async (id) => effect(id)?.decrease(),
        toggleIdentified: game.user.isGM
            ? async (id) => {
                  const item = effect(id);
                  if (item?.isOfType("effect")) {
                      await item.update({ "system.unidentified": !item.system.unidentified });
                  }
              }
            : undefined,
        edit: (id) => void effect(id)?.sheet.render(true),
        delete: async (id, event) => {
            const item = effect(id);
            return event.shiftKey ? item?.delete() : item?.deleteDialog();
        },
    };
}

export { createEffectActions };
