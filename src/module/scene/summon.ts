import type { ActorPF2e } from "@actor";
import type { CreatureTrait } from "@actor/creature/types.ts";
import type { ActorUUID, TokenDocumentUUID } from "@common/documents/_module.d.mts";
import { ItemProxyPF2e, type ItemPF2e } from "@item";
import type { ItemSourcePF2e, TraitChatData } from "@item/base/data/index.ts";
import type { EffectSource } from "@item/effect/data.ts";
import { PickAThingPrompt, type PickableThing } from "@module/apps/pick-a-thing-prompt/app.ts";
import { RARITIES, SIZES } from "@module/data.ts";
import { objectHasKey, tupleHasValue } from "@util";
import * as R from "remeda";

/**
 * What an item summons: specific creatures (one is placed as is, several are a choice), or else any common creature
 * with one of the traits, of a level limited by the summoner
 */
type SummonData = { uuids: ActorUUID[]; count: number } | { traits: CreatureTrait[]; count: number };

/** The highest level of creature a summon spell can call, by spell rank */
const SUMMON_MAX_LEVELS = [-1, 1, 2, 3, 5, 7, 9, 11, 13, 15] as const;

/** Clean up summon source data. Creatures take precedence over traits, as a heightened level can leave both. */
function prepareSummonData(source: unknown): SummonData | null {
    if (!R.isPlainObject(source)) return null;
    const count = Math.max(Math.trunc(Number(source.count)) || 1, 1);
    const uuids = Array.isArray(source.uuids)
        ? R.unique(source.uuids.filter((u): u is ActorUUID => typeof u === "string" && isActorUUID(u)))
        : [];
    if (uuids.length > 0) return { uuids, count };
    const traits = Array.isArray(source.traits)
        ? source.traits.filter((t): t is CreatureTrait => objectHasKey(CONFIG.PF2E.creatureTraits, t))
        : [];
    return traits.length > 0 ? { traits, count } : null;
}

function isActorUUID(uuid: string): uuid is ActorUUID {
    try {
        return fu.parseUuid(uuid)?.type === "Actor";
    } catch {
        return false;
    }
}

function getSummonMaxLevel(rank: number): number | null {
    return SUMMON_MAX_LEVELS.at(Math.trunc(rank) - 1) ?? null;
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

/** The effect a summoned creature carries, linking it to its summoner and lasting as long as the spell */
function createSummonedEffect(
    summoner: ActorPF2e,
    token: TokenDocumentUUID | null,
    item: ItemPF2e | null,
): ItemSourcePF2e {
    const spell = item?.isOfType("spell") ? item : null;
    const match = /^(\d+)\s+(round|minute|hour|day)s?$/i.exec(spell?.system.duration.value.trim() ?? "");
    const duration = match
        ? {
              value: Number(match[1]),
              unit: `${match[2].toLowerCase()}s` as "rounds" | "minutes" | "hours" | "days",
              sustained: !!spell?.system.duration.sustained,
              expiry: "turn-start" as const,
          }
        : { value: -1, unit: "unlimited" as const, sustained: false, expiry: null };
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
            duration,
            // Items stored in a token's delta skip the effect's own creation step, which stamps this
            start: { value: game.time.worldTime, initiative: game.combat?.combatant?.initiative ?? null },
            fromSpell: !!spell,
            context: {
                origin: {
                    actor: summoner.uuid,
                    token,
                    item: item?.uuid ?? null,
                    spellcasting: null,
                    rollOptions: item?.getOriginData().rollOptions ?? [],
                },
                target: null,
                roll: null,
            },
        },
    };
    return { ...new ItemProxyPF2e(source).toObject(), _id: fu.randomID() };
}

/** Text for the summon button's second line: the named creatures, or else the traits and level limit */
function describeSummon(summon: SummonData, rank: number): string {
    if ("uuids" in summon) {
        // An unresolved UUID is shown as written so the button stays and the mistake is visible
        const names = summon.uuids.map((u) => fromUuidSync(u)?.name ?? u);
        const detail =
            names.length > 3
                ? _loc("PF2E.Summon.DetailChoice", { count: names.length })
                : game.i18n.getListFormatter({ type: "disjunction" }).format(names);
        return withCount(detail, summon.count);
    }
    const detail = _loc("PF2E.Summon.Detail", {
        traits: formatTraits(summon.traits),
        level: getSummonMaxLevel(rank),
    });
    return withCount(detail, summon.count);
}

/** A row in the creature prompt, from a compendium index entry or a world actor */
function toChoice(c: SummonCandidate): PickableThing<ActorUUID> {
    const level = c.system?.details?.level?.value;
    const size = c.system?.traits?.size?.value;
    const rarity = c.system?.traits?.rarity;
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
        ...(Number.isInteger(level) ? { group: _loc("PF2E.Actor.NPC.LevelN", { level }) } : {}),
        ...(tupleHasValue(SIZES, size) ? { size } : {}),
        ...(traits.length > 0 ? { traits } : {}),
        ...(tupleHasValue(RARITIES, rarity) ? { rarity } : {}),
    };
}

/** Prompt the user to pick among specific creatures. One alone needs no prompt. */
async function pickNamedSummon(uuids: ActorUUID[], item: ItemPF2e | null = null): Promise<ActorUUID | null> {
    // An index entry for a compendium creature, the actor itself for a world one
    const creatures = uuids.map((u) => fromUuidSync(u) as unknown as SummonCandidate | null).filter(R.isNonNull);
    if (creatures.length === 0) {
        ui.notifications.warn("PF2E.Summon.NoneFound", { localize: true });
        return null;
    }
    const selection = await new PickAThingPrompt<ActorUUID>({
        title: item?.name ?? _loc("PF2E.Item.Spell.Summon.Label"),
        prompt: _loc("PF2E.Summon.PromptChoice"),
        item,
        choices: creatures.map(toChoice),
        layout: "list",
    }).resolveSelection();
    return selection?.value ?? null;
}

/**
 * Prompt the user to pick a common creature with any of the given traits, up to the given level, from the compendiums
 * enabled in the compendium browser.
 */
async function pickSummon({ traits, maxLevel, item = null }: PickSummonParams): Promise<ActorUUID | null> {
    const packs = game.pf2e.compendiumBrowser.loadedPacks("bestiary").flatMap((id) => game.packs.get(id) ?? []);
    const indexes = await Promise.all(
        packs.map((p) => p.getIndex({ fields: ["system.details.level.value", "system.traits"] })),
    );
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
        details?: { level?: { value?: number } };
        traits?: { size?: { value?: string }; value?: string[]; rarity?: string };
    };
}

interface PickSummonParams {
    /** The creature must have at least one of these traits */
    traits: string[];
    maxLevel: number;
    /** The spell or other item doing the summoning */
    item?: ItemPF2e | null;
}

export { createSummonedEffect, describeSummon, getSummonMaxLevel, pickNamedSummon, pickSummon, prepareSummonData };
export type { SummonData };
