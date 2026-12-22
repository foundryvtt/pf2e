import type { RowControl } from "@module/sheet/components/row-controls.ts";
import { deleteRowKeepingFocus } from "@module/sheet/components/row-focus.ts";
import type { InventoryActions, InventoryRowData } from "./types.ts";

/** A row's control buttons. The list sizes its controls column from these, so add new controls here. */
function inventoryRowControls(row: InventoryRowData, actions: InventoryActions): RowControl[] {
    const controls: RowControl[] = [];
    if (row.isSubitem && row.canInspect && actions.detach) {
        const detach = actions.detach;
        controls.push({
            icon: "fa-solid fa-link-slash",
            label: "PF2E.Item.Physical.Attach.Detach.Label",
            onClick: (event) => detach(row.uuid, event),
        });
    }
    if (row.damaged && actions.repair) {
        const repair = actions.repair;
        controls.push({
            icon: "fa-solid fa-hammer",
            label: "PF2E.RepairItemTitle",
            onClick: (event) => repair(row.uuid, event),
        });
    }
    if (actions.toggleIdentified) {
        const toggle = actions.toggleIdentified;
        controls.push({
            icon: row.identified ? "fa-regular fa-circle-question" : "fa-solid fa-circle-question",
            label: row.identified ? "PF2E.identification.Mystify" : "PF2E.identification.Identify",
            onClick: () => toggle(row.uuid),
        });
    }
    if (row.sellable && actions.sell) {
        const sell = actions.sell;
        controls.push({ icon: "fa-solid fa-coins", label: "PF2E.ui.sell", onClick: (event) => sell(row.uuid, event) });
    }
    if (row.canInspect && actions.edit) {
        const edit = actions.edit;
        controls.push({ icon: "fa-solid fa-edit", label: "PF2E.EditItemTitle", onClick: () => edit(row.uuid) });
    }
    if (actions.delete) {
        const remove = actions.delete;
        controls.push({
            icon: "fa-solid fa-trash",
            label: "PF2E.DeleteItemTitle",
            onClick: (event, trigger) => deleteRowKeepingFocus(trigger, row.uuid, async () => remove(row.uuid, event)),
        });
    }
    return controls;
}

export { inventoryRowControls };
