import type { ActorPF2e } from "@actor";
import type { ImageFilePath } from "@common/constants.d.mts";
import type { AbilityItemPF2e } from "@item";
import { ItemPF2e } from "@item";
import type { ActionType } from "@item/base/data/index.ts";
import { getActionIcon } from "@module/sheet/helpers.ts";
import { getActionGlyph } from "@util";
import { actorDragData } from "../drag-data.ts";
import type { AbilityRowData, AbilitySectionData } from "./types.ts";

const SECTIONS: { id: ActionType; label: string }[] = [
    { id: "action", label: "PF2E.ActionsActionsHeader" },
    { id: "reaction", label: "PF2E.ActionsReactionsHeader" },
    { id: "free", label: "PF2E.ActionsFreeActionsHeader" },
];

/** Build the actions tab view model: one section per action type, always present */
function buildAbilities(actor: ActorPF2e): AbilitySectionData[] {
    const dragBase = actorDragData(actor);

    const buildRow = (item: AbilityItemPF2e): AbilityRowData => {
        const frequency = item.frequency;
        return {
            id: item.id,
            uuid: item.uuid,
            name: item.name,
            img: abilityImage(item),
            glyph: getActionGlyph(item.actionCost) || null,
            cost: costLabel(item),
            usable: !!item.system.selfEffect || !!item.system.frequency || !!item.crafting,
            frequency: frequency
                ? {
                      value: frequency.value,
                      max: frequency.max,
                      per: _loc(CONFIG.PF2E.frequencies[frequency.per] ?? frequency.per),
                  }
                : null,
            updatedAt: item._stats.modifiedTime ?? undefined,
            dragData: { ...dragBase, ...item.toDragData() },
        };
    };

    const items = actor.itemTypes.action.toSorted((a, b) => a.sort - b.sort);
    return SECTIONS.map((section) => ({
        id: section.id,
        label: _loc(section.label),
        rows: items.filter((i) => (i.actionCost?.type ?? "free") === section.id).map(buildRow),
    }));
}

function costLabel(item: AbilityItemPF2e): string | null {
    const cost = item.actionCost;
    if (!cost) return null;
    if (cost.type === "reaction") return _loc("PF2E.ActionTypeReaction");
    if (cost.type === "free") return _loc("PF2E.ActionTypeFree");
    return cost.value === 1 ? _loc("PF2E.ActionTypeSingle") : _loc("PF2E.Action.CostActions", { count: cost.value });
}

/** The item's own art, else its self-effect's, else the action cost icon */
function abilityImage(item: AbilityItemPF2e): ImageFilePath {
    const actionIcon = getActionIcon(item.actionCost);
    const defaultIcon = ItemPF2e.getDefaultArtwork(item._source).img;
    if (![actionIcon, defaultIcon].includes(item.img)) return item.img;
    const selfEffect = item.system.selfEffect;
    const selfEffectImg = selfEffect ? (selfEffect.img ?? fromUuidSync<ItemPF2e>(selfEffect.uuid)?.img) : null;
    return selfEffectImg ?? actionIcon;
}

export { buildAbilities };
