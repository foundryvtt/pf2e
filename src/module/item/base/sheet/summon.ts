import type { ActorPF2e } from "@actor";
import { ItemPF2e } from "@item";
import type { TimeUnit } from "@item/abstract-effect/types.ts";
import type { SummonData, SummonDuration, SummoningItem } from "@scene/summon.ts";
import type { HTMLTagifyTagsElement } from "@system/html-elements/tagify-tags.ts";
import { htmlClosest, htmlQuery, htmlQueryAll } from "@util";
import { tagify } from "@util/tags.ts";
import * as R from "remeda";

interface SummonLinkSheetData {
    uuid: string;
    name: string;
    img: string;
}

/** Data for a summon section. Spells can have one for each heightened rank as well. */
function createSummonSheetData(item: SummoningItem, path = "system.summon"): SummonSheetData {
    const toLink = (uuid: string): SummonLinkSheetData => {
        const document = fromUuidSync<ActorPF2e | ItemPF2e>(uuid);
        return { uuid, name: document?.name ?? uuid, img: document?.img ?? CONST.DEFAULT_TOKEN };
    };
    const source = getSource(item, path);
    return { path, source, creatures: getUuids(source).map(toLink), items: getItemUuids(source).map(toLink) };
}

function activateSummonListeners(item: SummoningItem, html: HTMLElement): void {
    for (const section of htmlQueryAll(html, "[data-summon-path]")) {
        const path = section.dataset.summonPath ?? "";
        tagify(htmlQuery<HTMLTagifyTagsElement>(section, "tagify-tags"), { whitelist: CONFIG.PF2E.creatureTraits });
        for (const anchor of htmlQueryAll(section, "a[data-action=delete-summon-creature]")) {
            anchor.addEventListener("click", () => {
                const uuids = getUuids(getSource(item, path)).filter((u) => u !== anchor.dataset.uuid);
                void updateSummon(item, path, { uuids });
            });
        }
        for (const anchor of htmlQueryAll(section, "a[data-action=delete-summon-item]")) {
            anchor.addEventListener("click", () => {
                const items = getItemUuids(getSource(item, path)).filter((u) => u !== anchor.dataset.uuid);
                void updateSummon(item, path, { items });
            });
        }
    }
}

/** Add a creature or item dropped on a summon section. Returns true if it landed on a drop zone */
async function handleSummonDrop(item: SummoningItem, event: DragEvent): Promise<boolean> {
    const zone = htmlClosest(event.target, "[data-drop-zone^=summon-]")?.dataset.dropZone;
    const path = htmlClosest(event.target, "[data-summon-path]")?.dataset.summonPath;
    if (!zone || !path) return false;
    const source = getSource(item, path);
    const { type, uuid } = fa.ux.TextEditor.implementation.getDragEventData(event);
    if (typeof uuid !== "string") return true;
    if (zone === "summon-creature" && type === "Actor") {
        const uuids = R.unique([...getUuids(source), uuid]);
        await updateSummon(item, path, { uuids });
    } else if (zone === "summon-item" && type === "Item") {
        const dropped = await fromUuid(uuid);
        if (dropped instanceof ItemPF2e && dropped.isOfType("action", "effect")) {
            const items = R.unique([...getItemUuids(source), uuid]);
            await updateSummon(item, path, { items });
        }
    }
    return true;
}

/** Replace the summon inputs in a sheet's form data with complete summon data */
function processSummonFormData(item: SummoningItem, formData: Record<string, unknown>): void {
    for (const key of Object.keys(formData)) {
        const path = /^(system\..*\bsummon)\.count$/.exec(key)?.[1];
        if (path) processSection(item, path, formData);
    }
}

function processSection(item: SummoningItem, path: string, formData: Record<string, unknown>): void {
    const durationKeys = ["duration.value", "duration.unit", "duration.sustained"] as const;
    const keys = ["traits", "maxLevel", "adjustment", "count", ...durationKeys] as const;
    const { traits, maxLevel, adjustment, count, ...rest } = R.mapToObj(keys, (key) => {
        const value = formData[`${path}.${key}`];
        delete formData[`${path}.${key}`];
        return [key, value];
    });
    const duration = {
        value: Math.ceil(Number(rest["duration.value"])),
        unit: rest["duration.unit"] as TimeUnit,
        sustained: !!rest["duration.sustained"],
    };
    const source = getSource(item, path);
    const summon = createSource(source, {
        traits: Array.isArray(traits) ? traits : [],
        maxLevel: String(maxLevel ?? "").trim(),
        adjustment: adjustment ? String(adjustment) : null,
        count: Math.max(Math.trunc(Number(count)) || 1, 1),
        duration: Number(rest["duration.value"]) > 0 ? duration : null,
    });
    // An unchanged section would be written back after its rank is moved
    if (!R.isDeepEqual<unknown>(summon, source ?? null)) formData[path] = replaceWith(summon);
}

async function updateSummon(item: SummoningItem, path: string, data: SummonFormData): Promise<void> {
    await item.update({ [path]: replaceWith(createSource(getSource(item, path), data)) });
}

/** Replace the whole object, as a merge would keep removed keys */
function replaceWith(summon: object | null): object | null {
    return summon ? _replace(summon) : null;
}

function getSource(item: SummoningItem, path: string): SummonSource {
    return fu.getProperty(item._source, path) as SummonSource;
}

function getUuids(summon: SummonSource): string[] {
    return (summon && "uuids" in summon ? summon.uuids : null) ?? [];
}

function getItemUuids(summon: SummonSource): string[] {
    return summon?.items ?? [];
}

function createSource(summon: SummonSource, data: SummonFormData): object | null {
    const named = summon && "uuids" in summon ? summon : null;
    const byTrait = summon && "traits" in summon ? summon : null;
    const {
        uuids = getUuids(summon),
        traits = byTrait?.traits ?? [],
        maxLevel = byTrait?.maxLevel ?? "",
        adjustment = named?.adjustment,
        items = getItemUuids(summon),
        count = summon?.count ?? 1,
        duration = summon?.duration,
    } = data;
    const common = { count, ...(items.length > 0 ? { items } : {}), ...(duration ? { duration } : {}) };

    if (uuids.length > 0) return adjustment ? { uuids, adjustment, ...common } : { uuids, ...common };
    // Keep the other inputs even when there is nothing to summon yet
    if (traits.length === 0 && !maxLevel && count === 1 && items.length === 0 && !duration) return null;
    return maxLevel ? { traits, maxLevel, ...common } : { traits, ...common };
}

type SummonSource = Maybe<SummonData>;

interface SummonSheetData {
    /** Where the summon data is on the item */
    path: string;
    source: SummonSource;
    creatures: SummonLinkSheetData[];
    items: SummonLinkSheetData[];
}

/** Changes to summon data. Anything left out keeps its current value. */
interface SummonFormData {
    uuids?: string[];
    traits?: string[];
    maxLevel?: string;
    adjustment?: string | null;
    items?: string[];
    count?: number;
    duration?: SummonDuration | null;
}

export { activateSummonListeners, createSummonSheetData, handleSummonDrop, processSummonFormData };
export type { SummonSheetData };
