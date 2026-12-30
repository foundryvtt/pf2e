import type { ActorPF2e } from "@actor";
import type { TimeUnit } from "@item/abstract-effect/types.ts";
import type { SummonDuration, SummoningItem } from "@scene/summon.ts";
import type { HTMLTagifyTagsElement } from "@system/html-elements/tagify-tags.ts";
import { htmlClosest, htmlQuery, htmlQueryAll } from "@util";
import { tagify } from "@util/tags.ts";
import * as R from "remeda";

interface SummonCreatureSheetData {
    uuid: string;
    name: string;
    img: string;
}

/** The creatures named in an item's summon data, for the summon section of its sheet */
function createSummonSheetData(item: SummoningItem): SummonCreatureSheetData[] {
    return getUuids(item).map((uuid) => {
        const actor = fromUuidSync<ActorPF2e>(uuid);
        return { uuid, name: actor?.name ?? uuid, img: actor?.img ?? CONST.DEFAULT_TOKEN };
    });
}

function activateSummonListeners(item: SummoningItem, html: HTMLElement): void {
    tagify(htmlQuery<HTMLTagifyTagsElement>(html, 'tagify-tags[name="system.summon.traits"]'), {
        whitelist: CONFIG.PF2E.creatureTraits,
    });
    for (const anchor of htmlQueryAll(html, "a[data-action=delete-summon-creature]")) {
        anchor.addEventListener("click", () => {
            const uuids = getUuids(item).filter((u) => u !== anchor.dataset.uuid);
            void item.update({ "system.summon": createSource(item, { uuids }) });
        });
    }
}

/** Add a creature dropped on the summon section. Returns true if the drop was on it */
async function handleSummonDrop(item: SummoningItem, event: DragEvent): Promise<boolean> {
    if (!htmlClosest(event.target, "[data-drop-zone=summon-creature]")) return false;
    const { type, uuid } = fa.ux.TextEditor.implementation.getDragEventData(event);
    if (type === "Actor" && typeof uuid === "string") {
        const uuids = R.unique([...getUuids(item), uuid]);
        await item.update({ "system.summon": createSource(item, { uuids }) });
    }
    return true;
}

/** Replace the summon inputs in a sheet's form data with complete summon data */
function processSummonFormData(item: SummoningItem, formData: Record<string, unknown>): void {
    if (!("system.summon.count" in formData)) return;
    const keys = ["traits", "maxLevel", "count", "duration.value", "duration.unit", "duration.sustained"] as const;
    const { traits, maxLevel, count, ...rest } = R.mapToObj(keys, (key) => {
        const value = formData[`system.summon.${key}`];
        delete formData[`system.summon.${key}`];
        return [key, value];
    });
    const duration = {
        value: Math.ceil(Number(rest["duration.value"])),
        unit: rest["duration.unit"] as TimeUnit,
        sustained: !!rest["duration.sustained"],
    };
    const summon = createSource(item, {
        uuids: getUuids(item),
        traits: Array.isArray(traits) ? traits : [],
        maxLevel: String(maxLevel ?? "").trim(),
        count: Math.max(Math.trunc(Number(count)) || 1, 1),
        duration: Number(rest["duration.value"]) > 0 ? duration : null,
    });
    if (summon || item._source.system.summon) formData["system.summon"] = summon;
}

function getUuids(item: SummoningItem): string[] {
    const summon = item._source.system.summon;
    return (summon && "uuids" in summon ? summon.uuids : null) ?? [];
}

function createSource(item: SummoningItem, data: SummonFormData): object | null {
    const summon = item._source.system.summon;
    const { uuids, traits = [], maxLevel = "", count = summon?.count ?? 1, duration = summon?.duration } = data;
    const common = duration ? { count, duration } : { count };

    // Replace the whole object, as a merge would keep a stale creatures or traits key
    if (uuids.length > 0) return _replace({ uuids, ...common });
    // Keep the other inputs even when there is nothing to summon yet
    if (traits.length === 0 && !maxLevel && count === 1 && !duration) return null;
    return _replace(maxLevel ? { traits, maxLevel, ...common } : { traits, ...common });
}

interface SummonFormData {
    uuids: string[];
    traits?: string[];
    maxLevel?: string;
    count?: number;
    duration?: SummonDuration | null;
}

export { activateSummonListeners, createSummonSheetData, handleSummonDrop, processSummonFormData };
export type { SummonCreatureSheetData };
