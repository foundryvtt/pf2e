import type { ActorPF2e } from "@actor";
import { ActorSizePF2e } from "@actor/data/size.ts";
import { createBulkPerLabel } from "@actor/sheet/helpers.ts";
import type { PhysicalItemPF2e } from "@item";
import type { PhysicalItemType } from "@item/physical/types.ts";
import * as R from "remeda";
import type { InventoryData, InventoryRowData, InventorySectionData } from "./types.ts";

interface BuildInventoryOptions {
    /** Show the value column in every section, not just treasure */
    showValueAlways?: boolean;
    /** Show unit price and bulk instead of totals (merchants) */
    showUnitBulkPrice?: boolean;
}

const SECTIONS: { id: string; label: string; types: PhysicalItemType[] }[] = [
    { id: "weapons", label: "PF2E.Actor.Inventory.Section.WeaponsAndShields", types: ["weapon", "shield"] },
    { id: "armor", label: "TYPES.Item.armor", types: ["armor"] },
    { id: "equipment", label: "TYPES.Item.equipment", types: ["equipment"] },
    { id: "consumables", label: "PF2E.Item.Consumable.Plural", types: ["consumable"] },
    { id: "ammo", label: "TYPES.Item.ammo", types: ["ammo"] },
    { id: "treasure", label: "TYPES.Item.treasure", types: ["treasure"] },
    { id: "containers", label: "PF2E.Item.Container.Plural", types: ["backpack"] },
];

const bySort = (a: PhysicalItemPF2e, b: PhysicalItemPF2e) => (a.sort || 0) - (b.sort || 0);

/** Build the inventory view model: sections of rows, with container contents and subitems nested */
function buildInventory(actor: ActorPF2e, options: BuildInventoryOptions = {}): InventoryData {
    const { showValueAlways = false, showUnitBulkPrice = false } = options;
    const isGM = game.user.isGM;
    const actorSize = new ActorSizePF2e({ value: actor.size });

    const buildRow = (item: PhysicalItemPF2e, parent: PhysicalItemPF2e | null = null): InventoryRowData => {
        const isSubitem = !!parent;
        const itemSize = new ActorSizePF2e({ value: item.size });
        const sizeDifference = itemSize.difference(actorSize, { smallIsMedium: true });
        const isCurrency = item.isOfType("treasure") && item.isCurrency;
        const priceUnit = (isCurrency ? item.unit : null) ?? "primary";
        const showValue = showValueAlways || (item.isOfType("treasure") && !item.container);
        const uses = item.isOfType("consumable", "ammo") ? item.uses : null;
        const showUses = !!uses?.max && (uses.max > 1 || (item.isOfType("consumable") && item.category === "wand"));
        const canInspect = isGM || item.isIdentified;
        const shownValue = showValue && canInspect ? (showUnitBulkPrice ? item.price.value : item.assetValue) : null;
        const contents = item.isOfType("backpack") ? item.contents.contents.sort(bySort) : [];

        return {
            id: item.id,
            uuid: item.uuid,
            name: item.name,
            img: item.img,
            rarity: canInspect ? item.system.traits.rarity : null,
            mystifiedName: isGM && !item.isIdentified ? item.system.identification.identified.name : null,
            // Attachments go with their item, so only loose and contained items show a differing size (as V1)
            size: !isSubitem && sizeDifference !== 0 ? itemSize.toString() : null,
            temporary: item.isTemporary,
            uses: showUses && uses ? { value: uses.value, max: uses.max } : null,
            quantity: item.quantity,
            canEditQuantity:
                !isSubitem &&
                !(item.isOfType("backpack") && item.contents.size > 0) &&
                !(item.isOfType("treasure") && item.system.category === "credstick"),
            value: shownValue
                ? shownValue.toString({ short: true, unit: priceUnit }) +
                  (showUnitBulkPrice && item.price.per > 1 ? ` / ${item.price.per}` : "")
                : null,
            valueGMOnly: !item.isIdentified,
            hasCredits: item.isOfType("treasure") && item.system.category === "credstick",
            credits:
                item.isOfType("treasure") && item.system.category === "credstick"
                    ? item.system.price.value.credits
                    : null,
            bulk: showUnitBulkPrice ? createBulkPerLabel(item) : item.bulk.toString(),
            sortValues: { value: shownValue?.copperValue ?? null, bulk: item.bulk.toLightUnits() },
            identified: item.isIdentified,
            canInspect,
            damaged: item.isDamaged,
            sellable: canInspect && item.isOfType("treasure") && !item.isCurrency,
            isSubitem,
            // Like V1, only creatures attach items
            canAttach:
                actor.isOfType("creature") &&
                !isSubitem &&
                item.isAttachable &&
                item.quantity > 0 &&
                actor.inventory.some((i) => i !== item && i.acceptsSubitem(item)),
            container: item.isOfType("backpack")
                ? {
                      collapsed: item.isCollapsed,
                      capacity: `${item.capacity.value.toString()} / ${item.capacity.max.toString()}`,
                      percentFull: item.percentFull,
                  }
                : null,
            contents: contents.map((i) => buildRow(i)),
            // Usable weapons, then upgrades, then temporary attachables, then ammo
            subitems: R.sortBy(item.subitems.contents, (i) => {
                const isAmmo =
                    i.isOfType("ammo") || (i.isOfType("weapon") && item.isOfType("weapon") && i.isAmmoFor(item));
                return isAmmo ? 3 : i.isOfType("weapon") ? 0 : i.system.usage.type === "installed" ? 1 : 2;
            }).map((i) => buildRow(i, parent ?? item)),
            // Subitem updates are written to the parent, so only its timestamp changes
            updatedAt: (parent ?? item)._stats.modifiedTime ?? undefined,
            dragData: item.toDragData(),
        };
    };

    const sections: InventorySectionData[] = SECTIONS.map((s) => ({
        ...s,
        label: _loc(s.label),
        showValue: showValueAlways || s.types.includes("treasure"),
        rows: [],
    }));
    for (const item of actor.inventory.contents.sort(bySort)) {
        if (item.isInContainer) continue;
        sections.find((s) => s.types.some((t) => t === item.type))?.rows.push(buildRow(item));
    }

    return { sections, bulk: actor.inventory.bulk.value.toString(), showUnitBulkPrice };
}

export { buildInventory };
export type { BuildInventoryOptions };
