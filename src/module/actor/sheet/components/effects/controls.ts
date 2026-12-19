import type { RowControl } from "@module/sheet/components/row-controls.ts";
import { deleteRowKeepingFocus } from "@module/sheet/components/row-focus.ts";
import type { EffectActions, EffectRowData } from "./types.ts";

/** A row's control buttons. The list sizes its controls column from these, so add new controls here. */
function effectRowControls(row: EffectRowData, actions: EffectActions): RowControl[] {
    if (row.readonly) return [];
    const controls: RowControl[] = [];
    const { decrease, increase, toggleIdentified, edit, delete: remove } = actions;
    if (row.counter && decrease) {
        controls.push({
            icon: "fa-solid fa-minus",
            label: "PF2E.DecrementEffectTitle",
            onClick: () => decrease(row.id),
        });
    }
    if (row.counter && increase) {
        controls.push({
            icon: "fa-solid fa-plus",
            label: "PF2E.IncrementEffectTitle",
            onClick: () => increase(row.id),
        });
    }
    if (row.type === "effect" && toggleIdentified) {
        controls.push({
            icon: row.identified ? "fa-solid fa-eye" : "fa-solid fa-eye-slash",
            label: "PF2E.ToggleEffectUnidentified",
            pressed: !row.identified,
            onClick: () => toggleIdentified(row.id),
        });
    }
    if (row.type !== "condition" && edit) {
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

export { effectRowControls };
