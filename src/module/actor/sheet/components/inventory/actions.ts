import type { ActorPF2e } from "@actor";
import { iterateAllItems } from "@actor/helpers.ts";
import type { ItemUUID } from "@common/documents/_module.mjs";
import type { PhysicalItemPF2e } from "@item";
import { ItemPF2e } from "@item";
import { isContainerCycle } from "@item/container/helpers.ts";
import type { PhysicalItemType } from "@item/physical/types.ts";
import { ItemAttacher } from "@module/apps/item-attacher.ts";
import { TextEditorPF2e } from "@system/text-editor.ts";
import { objectHasKey } from "@util";
import * as R from "remeda";
import { IdentifyItemPopup } from "../../popups/identify-popup.ts";
import type { ActorSheetPF2eV2, SheetPermissions } from "../../v2/base.svelte.ts";
import type { InventoryActions, InventoryDropTarget } from "./types.ts";

type Sheet = ActorSheetPF2eV2<ActorPF2e>;

/** Inventory operations for a sheet, omitting those the user may not perform */
function createInventoryActions(sheet: Sheet, { editable, lootable }: SheetPermissions): InventoryActions {
    const actor = sheet.actor;
    const item = (uuid: ItemUUID) => findPhysicalItem(actor, uuid);
    const update = async (uuid: ItemUUID, run: (i: PhysicalItemPF2e) => Promise<unknown>) => {
        const found = item(uuid);
        return found ? run(found) : undefined;
    };

    const actions: InventoryActions = {
        toChat: (uuid, event) => void item(uuid)?.toMessage(event),
        // Core binds the root drop only for these users, so the inventory's own zones match it
        handleDrop:
            editable || lootable
                ? async (event, target) => {
                      try {
                          await onInventoryDrop(sheet, event, target);
                      } catch (error) {
                          sheet.reportError(error);
                      }
                  }
                : undefined,
    };
    if (!editable) return actions;

    return {
        ...actions,
        edit: (uuid) => void item(uuid)?.sheet.render(true),
        delete: (uuid, event) => update(uuid, (i) => (event.shiftKey ? i.delete() : i.deleteDialog())),
        adjustQuantity: (uuid, delta) =>
            update(uuid, async (i) => {
                const quantity = Math.max(0, i.quantity + delta);
                if (quantity !== i.quantity) await i.update({ "system.quantity": quantity });
            }),
        adjustCredits: (uuid, delta) =>
            update(uuid, async (i) => {
                const credits = Math.max(0, i.system.price.value.credits + delta);
                if (credits !== i.system.price.value.credits) {
                    await i.update({ "system.price.value": _replace({ sp: credits }) });
                }
            }),
        toggleContainer: (uuid) =>
            update(uuid, async (i) => {
                if (i.isOfType("backpack")) await i.update({ "system.collapsed": !i.system.collapsed });
            }),
        moveToContainer: (uuid, containerId) =>
            update(uuid, async (i) => {
                const container = actor.itemTypes.backpack.find((c) => c.id === containerId) ?? null;
                if (i.parentItem || (container && isContainerCycle(i, container))) return;
                if (container !== i.container) await i.move({ toContainer: container });
            }),
        detach: (uuid, event) => update(uuid, (i) => i.detach({ skipConfirm: event.shiftKey })),
        attach: (uuid) => update(uuid, (i) => new ItemAttacher({ item: i }).render({ force: true })),
        repair: (uuid, event) => update(uuid, async (i) => game.pf2e.actions.repair({ event, item: i })),
        toggleIdentified: game.user.isGM
            ? (uuid) =>
                  update(uuid, async (i) => {
                      if (i.isIdentified) await i.setIdentificationStatus("unidentified");
                      else new IdentifyItemPopup(i).render(true);
                  })
            : undefined,
        sell: (uuid, event) => update(uuid, (i) => sellTreasure(actor, i, event)),
        create: (types) => createInventoryItem(actor, types),
        browse: (types) => browseEquipment(types),
    };
}

/** Find an owned physical item, subitems included */
function findPhysicalItem(actor: ActorPF2e, uuid: ItemUUID): PhysicalItemPF2e | null {
    const item = [...iterateAllItems(actor)].find((i) => i.uuid === uuid);
    return item?.isOfType("physical") ? item : null;
}

async function sellTreasure(actor: ActorPF2e, item: PhysicalItemPF2e, event: MouseEvent): Promise<void> {
    if (!item.isOfType("treasure") || item.isCoinage) return;
    if (!event.shiftKey) {
        const content = document.createElement("p");
        content.textContent = _loc("PF2E.SellItemQuestion", { item: item.name });
        const confirmed = await fa.api.DialogV2.confirm({
            id: "sell-item-confirm-{id}",
            window: { title: "PF2E.SellItemConfirmHeader" },
            content: content.outerHTML,
            yes: { default: true },
            no: { default: false },
        });
        if (!confirmed) return;
    }
    await item.delete();
    await actor.inventory.addCoins(item.assetValue);
}

async function createInventoryItem(actor: ActorPF2e, types: PhysicalItemType[]): Promise<void> {
    const type = types.find((t) => t !== "shield");
    if (!type) return;
    const name = _loc(`PF2E.NewPlaceholders.${type.capitalize()}`);
    await actor.createEmbeddedDocuments("Item", [{ name, type }]);
}

async function browseEquipment(types: PhysicalItemType[]): Promise<void> {
    const tab = game.pf2e.compendiumBrowser.tabs.equipment;
    const filter = await tab.getFilterData();
    const checkbox = filter.checkboxes.itemTypes;
    for (const type of types) {
        if (!objectHasKey(checkbox.options, type)) continue;
        checkbox.options[type].selected = true;
        checkbox.selected.push(type);
        checkbox.isExpanded = true;
    }
    await tab.open({ filter });
}

/** A drop on the inventory: reorder, stack or move into a container when it's this actor's item */
async function onInventoryDrop(sheet: Sheet, event: DragEvent, target: InventoryDropTarget | null): Promise<void> {
    if (!sheet.isEditable && !sheet.isLootSheet) return;
    const actor = sheet.actor;
    const data = TextEditorPF2e.getDragEventData(event);
    const dropData = R.isPlainObject(data) ? data : {};
    const targetItem = target?.uuid ? findPhysicalItem(actor, target.uuid) : null;
    const containerId =
        target?.position === "into" ? (targetItem?.id ?? target.containerId) : (target?.containerId ?? null);

    const dropped = dropData.type === "Item" ? await ItemPF2e.fromDropData(dropData) : null;
    if (dropped?.isOfType("physical") && dropped.actor?.uuid === actor.uuid) {
        // The sheet's own drop handling calls this hook for everything else
        if (Hooks.call("dropActorSheetData", actor, sheet, dropData) === false) return;
        const item = findPhysicalItem(actor, dropped.uuid);
        if (item && sheet.isEditable) await moveInInventory(actor, item, targetItem, target, containerId);
        return;
    }

    await sheet.handleDrop(dropData, event, { inventory: true, containerId });
}

async function moveInInventory(
    actor: ActorPF2e,
    item: PhysicalItemPF2e,
    targetItem: PhysicalItemPF2e | null,
    target: InventoryDropTarget | null,
    containerId: string | null,
): Promise<void> {
    if (item.parentItem || targetItem === item) return;
    const container = actor.itemTypes.backpack.find((c) => c.id === containerId) ?? null;
    if (container && isContainerCycle(item, container)) return;

    if (target?.position === "into" || !targetItem) {
        if (container !== item.container) await item.move({ toContainer: container });
    } else if (target?.position === "stack") {
        if (targetItem.isStackableWith(item)) await item.move({ toStack: targetItem });
    } else {
        await item.move({ relativeTo: targetItem, sortBefore: target?.position === "before" });
    }
}

export { createInventoryActions };
