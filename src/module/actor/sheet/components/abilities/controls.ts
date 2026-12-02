import type { ActionType } from "@item/base/data/index.ts";
import type { RowControl } from "@module/sheet/components/row-controls.ts";
import { deleteRowKeepingFocus } from "@module/sheet/components/row-focus.ts";
import type { AbilityActions, AbilityRowData } from "./types.ts";

/** A row's control buttons. Add new controls here, not in the row. */
function abilityRowControls(row: AbilityRowData, actions: AbilityActions): RowControl[] {
    const controls: RowControl[] = [];
    const { edit, delete: remove } = actions;
    if (edit) {
        controls.push({ icon: "fa-solid fa-edit", label: "PF2E.EditItemTitle", onClick: () => edit(row.id) });
    }
    if (remove) {
        controls.push({
            icon: "fa-solid fa-trash",
            label: "PF2E.DeleteItemTitle",
            onClick: (event, trigger) => deleteRowKeepingFocus(trigger, row.uuid, async () => remove(row.id, event)),
        });
    }
    return controls;
}

/** A section header's create and browse buttons */
function abilitySectionControls(type: ActionType, actions: AbilityActions): RowControl[] {
    const controls: RowControl[] = [];
    const { create, browse } = actions;
    if (create) {
        controls.push({ icon: "fa-solid fa-plus", label: "PF2E.CreateActionTitle", onClick: () => create(type) });
    }
    if (browse) {
        controls.push({ icon: "fa-solid fa-search", label: "PF2E.BrowseLabel", onClick: () => browse(type) });
    }
    return controls;
}

export { abilityRowControls, abilitySectionControls };
