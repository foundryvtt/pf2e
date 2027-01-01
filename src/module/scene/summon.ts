import type { ActorPF2e } from "@actor";
import type { CreatureTrait } from "@actor/creature/types.ts";
import type { ActorUUID, ItemUUID, TokenDocumentUUID } from "@common/documents/_module.d.mts";
import { ItemPF2e, ItemProxyPF2e, type AbilityItemPF2e, type FeatPF2e, type SpellPF2e } from "@item";
import type { EffectContextData } from "@item/abstract-effect/data.ts";
import type { TimeUnit } from "@item/abstract-effect/types.ts";
import { EFFECT_TIME_UNITS } from "@item/abstract-effect/values.ts";
import type { ItemSourcePF2e, TraitChatData } from "@item/base/data/index.ts";
import type { EffectSource } from "@item/effect/data.ts";
import { PickAThingPrompt, type PickableThing } from "@module/apps/pick-a-thing-prompt/app.ts";
import type { ChatMessagePF2e } from "@module/chat-message/index.ts";
import { RARITIES, SIZES } from "@module/data.ts";
import { ErrorPF2e, objectHasKey, tupleHasValue } from "@util";
import * as R from "remeda";
import type { ScenePF2e } from "./document.ts";
import { spawnTokens } from "./spawn.ts";
import type { TokenDocumentPF2e } from "./token-document/document.ts";

/** What an item summons: specific creatures, or any common creature with one of the traits up to a maximum level */
type SummonData = (
    | { uuids: ActorUUID[]; adjustment?: "elite" | "weak"; count: number }
    | {
          traits: CreatureTrait[];
          /** A formula for the highest level, if not the one given by the summon trait */
          maxLevel?: string;
          count: number;
      }
) & {
    /** Items added to each creature once it is placed */
    items?: ItemUUID[];
    /** How long the creatures stay, for items without a duration of their own */
    duration?: SummonDuration;
};

interface SummonDuration {
    value: number;
    unit: TimeUnit;
    sustained: boolean;
}

type SummoningItem = AbilityItemPF2e | FeatPF2e | SpellPF2e;

/** The highest level the summon trait allows, by rank */
const SUMMON_MAX_LEVELS = [-1, 1, 2, 3, 5, 7, 9, 11, 13, 15] as const;

/** Clean up summon source data. Creatures take precedence over traits. */
function prepareSummonData(source: unknown): SummonData | null {
    if (!R.isPlainObject(source)) return null;
    const count = Math.max(Math.trunc(Number(source.count)) || 1, 1);
    const duration = prepareSummonDuration(source.duration);
    const items = filterUUIDs<ItemUUID>(source.items, "Item");
    const common = { count, ...(items.length > 0 ? { items } : {}), ...(duration ? { duration } : {}) };
    const uuids = filterUUIDs<ActorUUID>(source.uuids, "Actor");
    if (uuids.length > 0) {
        const adjustment = tupleHasValue(["elite", "weak"] as const, source.adjustment) ? source.adjustment : null;
        return adjustment ? { uuids, adjustment, ...common } : { uuids, ...common };
    }
    const traits = Array.isArray(source.traits)
        ? source.traits.filter((t): t is CreatureTrait => objectHasKey(CONFIG.PF2E.creatureTraits, t))
        : [];
    if (traits.length === 0) return null;
    const maxLevel = typeof source.maxLevel === "string" ? source.maxLevel.trim() : "";
    return maxLevel ? { traits, maxLevel, ...common } : { traits, ...common };
}

function prepareSummonDuration(source: unknown): SummonDuration | null {
    if (!R.isPlainObject(source) || !tupleHasValue(EFFECT_TIME_UNITS, source.unit)) return null;
    const value = Math.trunc(Number(source.value));
    return value > 0 ? { value, unit: source.unit, sustained: !!source.sustained } : null;
}

/** Read a spell's duration text, such as "1 minute" */
function getSpellDuration(spell: SpellPF2e): SummonDuration | null {
    const { value, sustained } = spell.system.duration;
    const match = /^(\d+)\s+(round|minute|hour|day)s?$/i.exec(value.trim());
    return match ? prepareSummonDuration({ value: match[1], unit: `${match[2].toLowerCase()}s`, sustained }) : null;
}

/** Drop duplicates and anything that isn't a UUID for the type of document */
function filterUUIDs<T extends string>(uuids: unknown, type: "Actor" | "Item"): T[] {
    if (!Array.isArray(uuids)) return [];
    const isValid = (uuid: unknown): uuid is T => {
        try {
            return typeof uuid === "string" && fu.parseUuid(uuid)?.type === type;
        } catch {
            return false;
        }
    };
    return R.unique(uuids.filter(isValid));
}

function getSummonMaxLevel(item: SummoningItem, formula?: string): number {
    if (formula) {
        try {
            const level = Roll.safeEval(Roll.replaceFormulaData(formula, { ...item.getRollData() }, { missing: "0" }));
            if (Number.isFinite(level)) return Math.trunc(level);
        } catch {
            console.error(ErrorPF2e(`Invalid maximum summon level on ${item.name} (${item.uuid}): ${formula}`));
        }
    }
    // Anything other than a spell has a rank of half its user's level, rounded up
    const rank = item.isOfType("spell") ? item.rank : Math.ceil((item.actor?.level ?? 1) / 2);
    return SUMMON_MAX_LEVELS[Math.clamp(rank, 1, 10) - 1];
}

/** Localize creature traits as alternatives: "A, B, or C" */
function formatTraits(traits: string[]): string {
    const labels = traits.map((t) =>
        objectHasKey(CONFIG.PF2E.creatureTraits, t) ? _loc(CONFIG.PF2E.creatureTraits[t]) : t,
    );
    return game.i18n.getListFormatter({ style: "long", type: "disjunction" }).format(labels);
}

function withCount(name: string, count: number): string {
    return count > 1 ? _loc("PF2E.Summon.DetailMultiple", { name, count }) : name;
}

/** The effect on a summoned creature, linking it to its summoner and tracking its duration */
function createSummonedEffect(
    summoner: ActorPF2e,
    token: TokenDocumentUUID | null,
    item: ItemPF2e | null,
): ItemSourcePF2e {
    const source: PreCreate<EffectSource> = {
        type: "effect",
        name: _loc("PF2E.Summon.Effect.Name"),
        img: "icons/magic/movement/portal-vortex-orange.webp",
        system: {
            slug: "summoned",
            description: {
                value: _loc("PF2E.Summon.Effect.Description", {
                    summoner: `@UUID[${summoner.uuid}]{${summoner.name}}`,
                }),
            },
            duration: getEffectDuration(item),
            // The effect's `_preCreate` normally sets this, but it doesn't run for items in a token's delta
            start: { value: game.time.worldTime, initiative: game.combat?.combatant?.initiative ?? null },
            fromSpell: !!item?.isOfType("spell"),
            context: createEffectContext(summoner, token, item),
        },
    };
    return { ...new ItemProxyPF2e(source).toObject(), _id: fu.randomID() };
}

/** The duration of a summon's effects, unlimited if the item has none */
function getEffectDuration(item: ItemPF2e | null): EffectSource["system"]["duration"] {
    const summon = item?.isOfType("action", "feat", "spell") ? item.system.summon : null;
    const duration = summon?.duration ?? (item?.isOfType("spell") ? getSpellDuration(item) : null);
    return duration
        ? { ...duration, expiry: "turn-start" }
        : { value: -1, unit: "unlimited", sustained: false, expiry: null };
}

function createEffectContext(
    summoner: ActorPF2e,
    token: TokenDocumentUUID | null,
    item: ItemPF2e | null,
): EffectContextData {
    return {
        origin: {
            actor: summoner.uuid,
            token,
            item: item?.uuid ?? null,
            spellcasting: null,
            rollOptions: item?.getOriginData().rollOptions ?? [],
        },
        target: null,
        roll: null,
    };
}

/** Add a summon's items to its placed creatures. Choice sets wouldn't prompt if these were in the token data. */
async function addSummonItems(
    tokens: TokenDocumentPF2e<ScenePF2e>[],
    origin: TokenDocumentPF2e<ScenePF2e>,
    item: SummoningItem,
): Promise<void> {
    const uuids = item.system.summon?.items ?? [];
    const sources = (await Promise.all(uuids.map((u) => fromUuid(u)))).flatMap((document, index) => {
        if (!(document instanceof ItemPF2e)) {
            console.error(ErrorPF2e(`Unable to find an item added by ${item.name} (${item.uuid}): ${uuids[index]}`));
            return [];
        }
        const source: ItemSourcePF2e = document.toObject();
        if (source.type === "effect") {
            source.system.duration = getEffectDuration(item);
            if (origin.actor) source.system.context = createEffectContext(origin.actor, origin.uuid, item);
            if (item.isOfType("spell")) source.system.level.value = item.rank;
        }
        return [source];
    });
    if (sources.length === 0) return;
    for (const token of tokens) {
        await token.actor?.createEmbeddedDocuments("Item", fu.deepClone(sources));
    }
}

/** Text for the summon button's second line */
function describeSummon(item: SummoningItem): string | null {
    const summon = item.system.summon;
    if (!summon) return null;
    if ("uuids" in summon) {
        // Show an unresolved UUID as is, so the mistake is visible
        const format = { elite: "PF2E.NPC.Adjustment.EliteNameFormat", weak: "PF2E.NPC.Adjustment.WeakNameFormat" };
        const names = summon.uuids.map((u) => {
            const name = fromUuidSync(u)?.name ?? u;
            return summon.adjustment ? _loc(format[summon.adjustment], { name }) : name;
        });
        const detail =
            names.length > 3
                ? _loc("PF2E.Summon.DetailChoice", { count: names.length })
                : game.i18n.getListFormatter({ type: "disjunction" }).format(names);
        return withCount(detail, summon.count);
    }
    const detail = _loc("PF2E.Summon.Detail", {
        traits: formatTraits(summon.traits),
        level: getSummonMaxLevel(item, summon.maxLevel),
    });
    return withCount(detail, summon.count);
}

/** Have the user pick a creature unless exactly one is named, then place it on the canvas */
async function placeSummon(item: SummoningItem, message?: ChatMessagePF2e): Promise<TokenDocumentPF2e<ScenePF2e>[]> {
    const summon = item.system.summon;
    if (!summon) throw ErrorPF2e("Attempted to summon with a non-summoning item");
    const origin = canvas.ready
        ? ((message?.token?.parent === canvas.scene ? message.token : null) ??
          item.actor?.getActiveTokens(true, true).at(0) ??
          null)
        : null;
    if (!origin) {
        ui.notifications.warn("PF2E.Summon.NoOrigin", { localize: true });
        return [];
    }
    const uuid =
        "uuids" in summon
            ? await pickNamedSummon(summon.uuids, item)
            : await pickSummon({ traits: summon.traits, maxLevel: getSummonMaxLevel(item, summon.maxLevel), item });
    if (!uuid) return [];
    const tokens = await spawnTokens({ actor: uuid, origin, count: summon.count, summoned: true, item, message });
    await addSummonItems(tokens, origin, item);
    return tokens;
}

function toChoice(c: SummonCandidate): PickableThing<ActorUUID> {
    const level = c.system?.details?.level?.value;
    const size = c.system?.traits?.size?.value;
    const rarity = c.system?.traits?.rarity;
    const source = c.system?.details?.publication?.title?.trim();
    const descriptions: Record<string, string | undefined> = CONFIG.PF2E.traitsDescriptions;
    // Skip legacy traits, which have no label
    const traits = (c.system?.traits?.value ?? [])
        .filter((t): t is CreatureTrait => objectHasKey(CONFIG.PF2E.creatureTraits, t))
        .map((t): TraitChatData => {
            const description = descriptions[t];
            return { value: t, label: _loc(CONFIG.PF2E.creatureTraits[t]), ...(description ? { description } : {}) };
        });
    return {
        value: c.uuid as ActorUUID,
        label: c.name ?? "",
        ...(c.originalName ? { originalName: c.originalName } : {}),
        img: c.img ?? CONST.DEFAULT_TOKEN,
        ...(source ? { detail: source } : {}),
        ...(Number.isInteger(level) ? { group: _loc("PF2E.Actor.NPC.LevelN", { level }) } : {}),
        ...(tupleHasValue(SIZES, size) ? { size } : {}),
        ...(traits.length > 0 ? { traits } : {}),
        ...(tupleHasValue(RARITIES, rarity) ? { rarity } : {}),
    };
}

/** Let the summoner see everything but private notes, even with only limited permission */
function createCreatureLoader(): (uuid: string) => Promise<ActorPF2e | null> {
    const copies = new Map<string, ActorPF2e>();
    return async (uuid) => {
        const actor = await fromUuid<ActorPF2e>(uuid);
        if (!actor || actor.testUserPermission(game.user, "OBSERVER")) return actor;
        // Pack permissions override the actor's own, so show a copy that isn't in the pack
        const copy =
            copies.get(uuid) ??
            actor.clone(
                {
                    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
                    system: { details: { privateNotes: "" } },
                },
                { keepId: true, pack: null },
            );
        copies.set(uuid, copy);
        return copy;
    };
}

/** Prompt the user to pick among specific creatures. One alone needs no prompt. */
async function pickNamedSummon(uuids: ActorUUID[], item: ItemPF2e | null = null): Promise<ActorUUID | null> {
    const creatures = uuids.map((u) => fromUuidSync(u) as unknown as SummonCandidate | null).filter(R.isNonNull);
    if (creatures.length === 0) {
        ui.notifications.warn("PF2E.Summon.NoneFound", { localize: true });
        return null;
    }
    const selection = await new PickAThingPrompt<ActorUUID>({
        title: item?.name ?? _loc("PF2E.Summon.Label"),
        prompt: _loc("PF2E.Summon.PromptChoice"),
        item,
        choices: creatures.map(toChoice),
        layout: "list",
        loadDocument: createCreatureLoader(),
    }).resolveSelection();
    return selection?.value ?? null;
}

/** Prompt for a common creature from the packs enabled in the compendium browser */
async function pickSummon({ traits, maxLevel, item = null }: PickSummonParams): Promise<ActorUUID | null> {
    const packs = game.pf2e.compendiumBrowser
        .loadedPacks("bestiary")
        .flatMap((id) => game.packs.get(id) ?? [])
        .filter((p) => p.metadata.packageType !== "system" || p.metadata.flags[SYSTEM_ID]?.rulebook);
    const fields = ["system.details.level.value", "system.details.publication.title", "system.traits"];
    const indexes = await Promise.all(packs.map((p) => p.getIndex({ fields })));
    const creatures = indexes
        .flatMap((index) => index.contents)
        .filter(
            (c) =>
                c.type === "npc" &&
                c.system?.traits?.rarity === "common" &&
                c.system.traits.value?.some((t: string) => traits.includes(t)) &&
                Number.isInteger(c.system.details?.level?.value) &&
                c.system.details.level.value <= maxLevel,
        );
    const traitLabel = formatTraits(traits);
    if (creatures.length === 0) {
        ui.notifications.warn(_loc("PF2E.Summon.NoneAvailable", { trait: traitLabel, level: maxLevel }));
        return null;
    }
    const choices = R.sortBy(creatures, [(c) => c.system.details.level.value, "desc"], [(c) => c.name, "asc"]).map(
        toChoice,
    );
    const selection = await new PickAThingPrompt<ActorUUID>({
        title: _loc("PF2E.Summon.Title", { trait: traitLabel }),
        prompt: _loc("PF2E.Summon.Prompt", { level: maxLevel }),
        item,
        choices,
        layout: "list",
        loadDocument: createCreatureLoader(),
    }).resolveSelection();
    return selection?.value ?? null;
}

/** A creature to list in the picker, as a compendium index entry or an actor */
interface SummonCandidate {
    uuid: string;
    name?: string | null;
    /** Added by Babele to translated entries */
    originalName?: string;
    img?: string | null;
    system?: {
        details?: { level?: { value?: number }; publication?: { title?: string } };
        traits?: { size?: { value?: string }; value?: string[]; rarity?: string };
    };
}

interface PickSummonParams {
    /** The creature must have at least one of these traits */
    traits: string[];
    maxLevel: number;
    item?: ItemPF2e | null;
}

export { createSummonedEffect, describeSummon, placeSummon, prepareSummonData };
export type { SummonData, SummonDuration, SummoningItem };
