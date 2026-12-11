import type { ActorPF2e } from "@actor";
import type { AbilityItemPF2e } from "@item";
import { createUseActionMessage } from "@module/chat-message/helpers.ts";
import { eventToMessageMode } from "@module/sheet/helpers.ts";
import type { ActorSheetPF2eV2, SheetPermissions } from "../../v2/base.svelte.ts";
import type { AbilityActions } from "./types.ts";

/** Ability operations for a sheet, omitting those the user may not perform */
function createAbilityActions(sheet: ActorSheetPF2eV2<ActorPF2e>, { editable }: SheetPermissions): AbilityActions {
    const actor = sheet.actor;
    const ability = (id: string) => {
        const item = actor.items.get(id);
        return item?.isOfType("action", "feat") ? item : null;
    };
    const actions: AbilityActions = {
        toChat: (id, event) => void ability(id)?.toMessage(event),
    };
    if (!editable) return actions;

    return {
        ...actions,
        use: async (id, event) => {
            const item = ability(id);
            return item ? createUseActionMessage(item, eventToMessageMode(event)) : null;
        },
        updateFrequency: async (id, value) => {
            const item = ability(id);
            if (!item?.system.frequency) return null;
            await item.update({ "system.frequency.value": value });
            return item.system.frequency.value;
        },
        edit: (id) => void ability(id)?.sheet.render(true),
        delete: async (id, event) => {
            const item = ability(id);
            return event.shiftKey ? item?.delete() : item?.deleteDialog();
        },
        create: async (type) => {
            const name = _loc(`PF2E.ActionType${type.capitalize()}`);
            return actor.createEmbeddedDocuments("Item", [
                { type: "action", name, system: { actionType: { value: type } } },
            ]);
        },
        browse: (type) => void game.pf2e.compendiumBrowser.openActionTab({ types: [type] }),
        reorder: async (id, targetId, before) => {
            const abilities = actor.itemTypes.action;
            const item = abilities.find((i) => i.id === id);
            const target = abilities.find((i) => i.id === targetId);
            if (!item || !target || item === target) return;
            const section = (i: AbilityItemPF2e) => i.actionCost?.type ?? "free";
            const siblings = abilities.filter((i) => i !== item && section(i) === section(target));
            try {
                await item.sortRelative({ target, siblings, sortBefore: before });
            } catch (error) {
                sheet.reportError(error);
            }
        },
    };
}

export { createAbilityActions };
