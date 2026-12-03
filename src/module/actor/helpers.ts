import { ActorProxyPF2e, type ActorPF2e } from "@actor";
import type { Rolled } from "@client/dice/_module.d.mts";
import type { DatabaseWriteOperation } from "@common/abstract/_module.mjs";
import type { HexColorString } from "@common/constants.d.mts";
import type { ItemPF2e, MeleePF2e, PhysicalItemPF2e, WeaponPF2e } from "@item";
import type { AbilityTrait } from "@item/ability/types.ts";
import { ActionCost } from "@item/base/data/system.ts";
import { createEffectAreaLabel } from "@item/helpers.ts";
import { NPC_ATTACK_ACTIONS } from "@item/melee/values.ts";
import {
    getPropertyRuneAttackNotes,
    getPropertyRuneDegreeAdjustments,
    getPropertyRuneStrikeAdjustments,
} from "@item/physical/runes.ts";
import { EffectAreaShape } from "@item/types.ts";
import type { AreaAttackContextFlag } from "@module/chat-message/data.ts";
import { ChatMessagePF2e } from "@module/chat-message/document.ts";
import type { ZeroToFour, ZeroToTwo } from "@module/data.ts";
import { MigrationList, MigrationRunner } from "@module/migration/index.ts";
import { MigrationRunnerBase } from "@module/migration/runner/base.ts";
import {
    extractModifierAdjustments,
    extractModifiers,
    extractNotes,
    extractRollSubstitutions,
    extractRollTwice,
} from "@module/rules/helpers.ts";
import { eventToRollParams } from "@module/sheet/helpers.ts";
import type { RegionDocumentPF2e, ScenePF2e } from "@scene";
import type { EnvironmentRegionBehavior } from "@scene/region-behavior/types.ts";
import { Check, CheckCheckContext, CheckRoll } from "@system/check/index.ts";
import { DamageDamageContext, DamagePF2e } from "@system/damage/index.ts";
import { DamageRoll } from "@system/damage/roll.ts";
import { WeaponDamagePF2e } from "@system/damage/weapon.ts";
import { extractDegreeOfSuccessAdjustments } from "@system/degree-of-success.ts";
import type { AttackRollParams, DamageRollParams } from "@system/rolls.ts";
import { Statistic } from "@system/statistic/statistic.ts";
import { TextEditorPF2e } from "@system/text-editor.ts";
import { createHTMLElement } from "@util";
import { ErrorPF2e, getActionGlyph, signedInteger, sluggify } from "@util/misc.ts";
import { traitSlugToObject } from "@util/tags.ts";
import * as R from "remeda";
import { AttackTraitHelpers } from "./creature/helpers.ts";
import type { DamageRollFunction } from "./data/base.ts";
import type { ActorSourcePF2e } from "./data/index.ts";
import { CheckModifier, Modifier, StatisticModifier, createAttributeModifier } from "./modifiers.ts";
import type { NPCAreaAttack, NPCAttackAction, NPCStrike } from "./npc/data.ts";
import { CheckContext } from "./roll-context/check.ts";
import { DamageContext } from "./roll-context/damage.ts";
import type { ActorGroupUpdate, AttributeString, AuraEffectData, SaveType } from "./types.ts";

/**
 * Reset and rerender a provided list of actors. Omit argument to reset all world and synthetic actors
 * @param actors A list of actors to refresh: if none are provided, all world and synthetic actors are retrieved
 * @param options Render options for actor sheets and tokens
 * @param options.sheets Render actor sheets
 * @param options.tokens Redraw tokens
 */
async function resetActors(actors?: Iterable<ActorPF2e>, options: ResetActorsRenderOptions = {}): Promise<void> {
    actors ??= [
        game.actors.contents,
        game.scenes.contents.flatMap((s) => s.tokens.contents).flatMap((t) => t.actor ?? []),
    ].flat();
    actors = R.unique(Array.from(actors));
    options.sheets ??= true;

    for (const actor of actors) {
        actor.reset();
        if (options.sheets) actor.render();
    }
    game.pf2e.effectPanel.refresh();

    if (options.tokens) {
        for (const token of R.unique(Array.from(actors).flatMap((a) => a.getActiveTokens(true, true)))) {
            token.checkAuras();
        }
    }
}

interface ResetActorsRenderOptions {
    sheets?: boolean;
    tokens?: boolean;
}

/** Get the user color most appropriate for a provided actor */
function userColorForActor(actor: ActorPF2e): HexColorString {
    const user =
        game.users.find((u) => u.character === actor) ??
        game.users.players.find((u) => actor.testUserPermission(u, "OWNER")) ??
        actor.primaryUpdater;
    return user?.color.toString() ?? "#43dfdf";
}

async function migrateActorSource(source: PreCreate<ActorSourcePF2e>): Promise<ActorSourcePF2e> {
    source.effects = []; // Never

    if (!["flags", "items", "system"].some((k) => k in source)) {
        // The actor has no migratable data: set schema version and return early
        source.system = { _migration: { version: MigrationRunnerBase.LATEST_SCHEMA_VERSION } };
    }

    const lowestSchemaVersion = Math.min(
        source.system?._migration?.version ?? MigrationRunnerBase.LATEST_SCHEMA_VERSION,
        ...(source.items ?? []).map((i) => i?.system?._migration?.version ?? MigrationRunnerBase.LATEST_SCHEMA_VERSION),
    );

    const actor = new ActorProxyPF2e(fu.deepClone(source));
    await MigrationRunner.ensureSchemaVersion(actor, MigrationList.constructFromVersion(lowestSchemaVersion));

    return fu.deepClone(actor._source);
}

/** Review `removeOnExit` aura effects and remove any that no longer apply */
async function checkAreaEffects(this: ActorPF2e): Promise<void> {
    if (!canvas.ready || game.user !== this.primaryUpdater || this.isOfType("party")) {
        return;
    }

    const thisTokens = this.getActiveTokens(true, true);
    const toDelete: string[] = [];
    const toKeep: string[] = [];

    for (const effect of this.itemTypes.effect) {
        const auraData = effect.flags[SYSTEM_ID].aura;
        if (!auraData?.removeOnExit) continue;

        const auraActor = (await fromUuid(auraData.origin)) as ActorPF2e | null;
        const auraToken = auraActor?.getActiveTokens(true, true).shift() ?? null;
        const aura = auraToken?.auras.get(auraData.slug);

        // Make sure this isn't an identically-slugged aura with different effects
        const auraEffectData = auraActor?.auras
            .get(auraData.slug)
            ?.effects.find((e) => e.uuid === effect.sourceId && auraAffectsActor(e, auraActor, this));

        for (const token of thisTokens) {
            if (auraEffectData && aura?.containsToken(token)) {
                toKeep.push(effect.id);
            } else {
                toDelete.push(effect.id);
            }
        }

        // If no tokens for this actor remain in the scene, always remove the effect
        if (thisTokens.length === 0) {
            toDelete.push(effect.id);
        }
    }

    // In case there are multiple tokens for this actor, avoid deleting aura effects if at least one token is
    // exposed to the aura
    const finalToDelete = toDelete.filter((id) => !toKeep.includes(id));
    if (finalToDelete.length > 0) {
        await this.deleteEmbeddedDocuments("Item", finalToDelete);
    }
}

function auraAffectsActor(data: AuraEffectData, origin: ActorPF2e, actor: ActorPF2e): boolean {
    return (
        (data.includesSelf && origin === actor) ||
        (data.affects === "allies" && actor.isAllyOf(origin)) ||
        (data.affects === "enemies" && actor.isEnemyOf(origin)) ||
        (data.affects === "all" && actor !== origin)
    );
}

/**  Set roll options for HP remaining, percentage remaining, and temporary HP */
function setHitPointsRollOptions(actor: ActorPF2e): void {
    const hp = actor.hitPoints;
    if (!hp) return;
    const rollOptions = actor.flags[SYSTEM_ID].rollOptions.all;
    rollOptions[`hp-remaining:${hp.value}`] = true;
    const percentRemaining = Math.floor((hp.value / hp.max) * 100);
    rollOptions[`hp-percent:${percentRemaining}`] = true;
    rollOptions[`hp-temp:${hp.temp}`] = true;
    // Only trust a recorded source while temp HP remain and the granting item is still present
    const sourceId = actor.isOfType("creature") ? getTempHPSourceId(actor._source.system.attributes.hp) : null;
    const source = hp.temp > 0 && sourceId ? actor.items.get(sourceId) : null;
    if (source) rollOptions[`hp-temp:source:${source.slug ?? sluggify(source.name)}`] = true;
}

/**
 * Get the id of the item that granted the current temporary HP
 * @todo remove the lowercase fallback in v15
 */
function getTempHPSourceId(hp: { tempSource?: string }): string | null {
    const id = hp.tempSource ?? (hp as { tempsource?: unknown }).tempsource;
    return typeof id === "string" ? id : null;
}

/** Find the lowest multiple attack penalty for an attack with a given item */
function calculateMAPs(
    item: ItemPF2e,
    { domains, options }: { domains: string[]; options: Set<string> | string[] },
): MultipleAttackPenaltyData {
    const slugAndLabel = { slug: "multiple-attack-penalty", label: "PF2E.MultipleAttackPenalty" } as const;
    if (item.isOfType("melee") && !item.system.subjectToMAP) {
        return Object.assign(slugAndLabel, { map1: 0, map2: 0 });
    }
    const baseMap =
        item.isOfType("action", "melee", "weapon") && item.traits.has("agile")
            ? { ...slugAndLabel, map1: -4, map2: -8 }
            : { ...slugAndLabel, map1: -5, map2: -10 };

    const optionSet = Array.isArray(options) ? new Set(options) : options;
    const maps = item.actor?.synthetics.multipleAttackPenalties ?? {};
    const fromSynthetics = domains
        .flatMap((d) => maps[d] ?? [])
        .filter((p) => p.predicate.test(optionSet))
        .map((p): MultipleAttackPenaltyData => ({
            slug: baseMap.slug,
            label: p.label,
            map1: p.penalty,
            map2: p.penalty * 2,
        }));

    // Find lowest multiple attack penalty: penalties are negative, so actually looking for the highest value
    return [baseMap, ...fromSynthetics].reduce((lowest, p) => (p.map1 > lowest.map1 ? p : lowest));
}

interface MultipleAttackPenaltyData {
    slug: "multiple-attack-penalty";
    label: string;
    map1: number;
    map2: number;
}

/** Create roll options pertaining to the active encounter and the actor's participant */
function createEncounterRollOptions(actor: ActorPF2e): Record<string, boolean> {
    const encounter = game.ready ? game.combat : null;
    if (!encounter?.started) return {};

    const participants = encounter.combatants.contents
        .filter((c) => typeof c.initiative === "number")
        .sort((a, b) => b.initiative! - a.initiative!); // Sort descending by initiative roll result
    const participant = actor.combatant;
    if (typeof participant?.initiative !== "number" || !participants.includes(participant)) {
        return {};
    }

    const initiativeRoll = Math.trunc(participant.initiative);
    const initiativeRank = participants.indexOf(participant) + 1;
    const initiativeStatistic = participant.flags[SYSTEM_ID].initiativeStatistic;
    const threat = encounter.metrics?.threat;
    const numericThreat = { trivial: 0, low: 1, moderate: 2, severe: 3, extreme: 4 }[threat ?? "trivial"];

    const entries = (
        [
            ["encounter", true],
            [`encounter:threat:${numericThreat}`, !!threat],
            [`encounter:threat:${threat}`, !!threat],
            [`encounter:round:${encounter.round}`, true],
            [`encounter:turn:${Number(encounter.turn) + 1}`, true],
            ["self:participant:own-turn", encounter.combatant === participant],
            [`self:participant:initiative:roll:${initiativeRoll}`, true],
            [`self:participant:initiative:rank:${initiativeRank}`, true],
            [`self:participant:initiative:stat:${initiativeStatistic}`, !!initiativeStatistic],
        ] as const
    ).filter(([, value]) => !!value);

    return Object.fromEntries(entries);
}

/** Create roll options pertaining to the terrain the actor is currently in */
function createEnvironmentRollOptions(actor: ActorPF2e): Record<string, boolean> {
    const toAdd = new Set<string>();
    // Always add the scene terrain types
    for (const terrain of canvas.scene?.flags[SYSTEM_ID].environmentTypes ?? []) {
        toAdd.add(terrain);
    }
    const token = actor.getActiveTokens(false, true).at(0);
    const terrains = ((): Set<string> => {
        // No token on the scene means no terrain roll options
        if (!token) return new Set();
        const toRemove = new Set<string>();
        for (const region of token.regions ?? []) {
            // An elevation value of null translates to Infinity
            const bottom = region.elevation.bottom ?? -Infinity;
            const top = region.elevation.top ?? Infinity;
            if (token.elevation < bottom || token.elevation > top) continue;

            const environmentBehaviors = region.behaviors.filter(
                (b): b is EnvironmentRegionBehavior<RegionDocumentPF2e<ScenePF2e>> =>
                    !b.disabled && b.type === "environment",
            );
            for (const behavior of environmentBehaviors) {
                const system = behavior.system;
                switch (system.mode) {
                    case "add": {
                        for (const terrain of system.environmentTypes) {
                            toAdd.add(terrain);
                        }
                        break;
                    }
                    case "remove": {
                        for (const terrain of system.environmentTypes) {
                            toRemove.add(terrain);
                        }
                        break;
                    }
                    case "override": {
                        // Only clear out the exisiting values in case there is another
                        // behavior after the override
                        toAdd.clear();
                        toRemove.clear();
                        for (const terrain of system.environmentTypes) {
                            toAdd.add(terrain);
                        }
                        break;
                    }
                }
            }
        }
        for (const terrain of toRemove) {
            toAdd.delete(terrain);
        }
        return toAdd;
    })();

    return Object.fromEntries(terrains.map((t) => [`terrain:${t}`, true]));
}

/** Whether flanking puts this actor off-guard */
function isOffGuardFromFlanking(target: ActorPF2e, origin: ActorPF2e): boolean {
    if (!target.isOfType("creature") || !target.attributes.flanking.flankable) {
        return false;
    }
    const flanking = target.attributes.flanking;
    const rollOptions = ["item:type:condition", "item:slug:off-guard", ...origin.getSelfRollOptions("origin")];
    return (
        (typeof flanking.offGuardable === "number" ? origin.level > flanking.offGuardable : flanking.offGuardable) &&
        !target.attributes.immunities.some((i) => i.test(rollOptions))
    );
}

function getStrikeAttackDomains(
    weapon: WeaponPF2e<ActorPF2e> | MeleePF2e<ActorPF2e>,
    proficiencyRank: ZeroToFour | null,
    baseRollOptions: string[] | Set<string>,
): string[] {
    const unarmedOrWeapon = weapon.category === "unarmed" ? "unarmed" : "weapon";
    const meleeOrRanged = weapon.isMelee ? "melee" : "ranged";
    const weaponSlug = weapon.slug ?? sluggify(weapon.name);

    const domains = [
        weapon.baseType ? `${weapon.baseType}-base-attack-roll` : [],
        weapon.group ? `${weapon.group}-group-attack-roll` : [],
        weapon.system.traits.otherTags.map((t) => `${t}-tag-attack-roll`),
        `${weapon.id}-attack`,
        `${weaponSlug}-attack`,
        `${weaponSlug}-attack-roll`,
        `${unarmedOrWeapon}-attack-roll`,
        `${meleeOrRanged}-attack-roll`,
        `${meleeOrRanged}-strike-attack-roll`,
        "strike-attack-roll",
        "attack-roll",
        "attack",
        "check",
        "all",
    ].flat();

    if (typeof proficiencyRank === "number") {
        const proficiencies = ["untrained", "trained", "expert", "master", "legendary"] as const;
        domains.push(`${proficiencies[proficiencyRank]}-attack`);
    }

    const actor = weapon.actor;
    if (actor.isOfType("character", "npc")) {
        const defaultAttributeModifier = createAttributeModifier({
            actor,
            attribute: weapon.defaultAttribute,
            domains,
        });
        const rollOptions = [...baseRollOptions, actor.getRollOptions(domains), weapon.getRollOptions("item")].flat();
        const weaponTraits = weapon.traits;

        // For finesse and brutal weapons used by PCs, compare alternative modifiers with the default ones
        const alternativeAttributeModifier = actor.isOfType("character")
            ? weaponTraits.has("finesse")
                ? createAttributeModifier({ actor, attribute: "dex", domains })
                : weaponTraits.has("brutal")
                  ? createAttributeModifier({ actor, attribute: "str", domains })
                  : null
            : null;

        const attributeModifier = [
            defaultAttributeModifier,
            alternativeAttributeModifier,
            ...extractModifiers(weapon.actor.synthetics, domains, { resolvables: { weapon }, test: rollOptions }),
        ]
            .filter((m): m is Modifier & { ability: AttributeString } => m?.type === "ability" && m.enabled)
            .reduce((best, candidate) => (candidate.modifier > best.modifier ? candidate : best));
        domains.push(`${attributeModifier.ability}-attack`, `${attributeModifier.ability}-based`);
    }

    return R.unique(domains);
}

function getAttackDamageDomains(
    weapon: WeaponPF2e<ActorPF2e> | MeleePF2e<ActorPF2e>,
    proficiencyRank: ZeroToFour | null,
    action?: "strike" | "auto-fire" | "area-fire",
): string[] {
    action ??= !weapon.isOfType("melee") ? "strike" : weapon.system.action;
    const meleeOrRanged = weapon.isMelee ? "melee" : "ranged";
    const slug = weapon.slug ?? sluggify(weapon.name);
    const { actor, group } = weapon;
    const traits = weapon.system.traits.value;
    const equivalentWeapons: Record<string, string | undefined> = CONFIG.PF2E.equivalentWeapons;
    const baseType = equivalentWeapons[weapon.baseType ?? ""] ?? weapon.baseType;
    const unarmedOrWeapon = traits.includes("unarmed") ? "unarmed" : "weapon";
    const domains = [
        `${weapon.id}-damage`,
        `${weapon.id}-${meleeOrRanged}-damage`,
        `${slug}-damage`,
        `${meleeOrRanged}-${action}-damage`,
        `${meleeOrRanged}-damage`,
        `${unarmedOrWeapon}-damage`,
        group ? `${group}-weapon-group-damage` : null,
        baseType ? `${baseType}-base-damage` : null,
        "attack-damage",
        `${action}-damage`,
        "damage",
    ].filter(R.isTruthy);

    if (weapon.baseType) {
        domains.push(`${weapon.baseType}-base-type-damage`);
    }

    if (typeof proficiencyRank === "number") {
        const proficiencies = ["untrained", "trained", "expert", "master", "legendary"] as const;
        domains.push(`${proficiencies[proficiencyRank]}-damage`);
    }

    // Include selectors for "equivalent weapons": longbow for composite longbow, etc.
    if (baseType && !domains.includes(`${baseType}-damage`)) {
        domains.push(`${baseType}-damage`);
    }

    if (actor.isOfType("character", "npc")) {
        const strengthBasedDamage =
            weapon.isMelee ||
            traits.includes("propulsive") ||
            (weapon.isThrown && !traits.includes("splash") && !["alchemical-bomb", "grenade"].includes(baseType ?? ""));

        const attributeModifier = [
            strengthBasedDamage ? createAttributeModifier({ actor, attribute: "str", domains }) : null,
            ...extractModifiers(actor.synthetics, domains, {
                resolvables: { weapon },
                test: [...actor.getRollOptions(domains), ...weapon.getRollOptions("item")],
            }).filter((m) => !m.ignored && m.type === "ability"),
        ].reduce((best, candidate) =>
            candidate && best ? (candidate.value > best.value ? candidate : best) : (candidate ?? best),
        );

        if (attributeModifier) {
            domains.push(`${attributeModifier.ability}-damage`);
        }
    }

    return R.unique(domains);
}

/** Create a strike or area/auto fire statistic from a melee item: for use by NPCs and Hazards */
function attackFromMeleeItem(item: MeleePF2e<ActorPF2e>): NPCAttackAction {
    if (!["hazard", "npc"].includes(item.actor.type)) {
        throw ErrorPF2e("Attempted to create melee-item strike statistic for non-NPC/hazard");
    }

    return item.system.action === "strike" ? strikeFromMeleeItem(item) : areaFireFromMeleeItem(item);
}

/** Create a strike statistic from a melee item: for use by NPCs and Hazards */
function strikeFromMeleeItem(item: MeleePF2e<ActorPF2e>): NPCStrike {
    const actor = item.actor;
    const meleeOrRanged = item.isMelee ? "melee" : "ranged";
    const baseOptions = [`self:action:slug:strike`, meleeOrRanged, ...item.system.traits.value];
    const domains = getStrikeAttackDomains(item, actor.isOfType("npc") ? 1 : null, baseOptions);

    const synthetics = actor.synthetics;
    const modifiers = [
        new Modifier({
            slug: "base",
            label: "PF2E.ModifierTitle",
            modifier: item.attackModifier,
            adjustments: extractModifierAdjustments(synthetics.modifierAdjustments, domains, "base"),
        }),
    ];

    modifiers.push(...extractModifiers(synthetics, domains));
    modifiers.push(...AttackTraitHelpers.createAttackModifiers({ item, domains }));

    const attackEffects: Record<string, string | undefined> = CONFIG.PF2E.attackEffects;
    const additionalEffects = item.attackEffects.map((tag) => {
        const items = actor.items.contents;
        const label = attackEffects[tag] ?? items.find((i) => (i.slug ?? sluggify(i.name)) === tag)?.name ?? tag;
        return { tag, label };
    });

    // Apply strike adjustments affecting the attack
    for (const adjustment of synthetics.strikeAdjustments) {
        adjustment.adjustWeapon?.(item);
    }

    // Get the initial roll options, now that adjustments have been applied
    const initialRollOptions = new Set([
        ...baseOptions,
        ...actor.getRollOptions(domains),
        ...item.getRollOptions("item"),
    ]);

    const attackSlug = item.slug ?? sluggify(item.name);
    const statistic = new StatisticModifier(attackSlug, modifiers, initialRollOptions);

    const actionTraits: AbilityTrait[] = ["attack"];
    const strikeAdjustments = [
        actor.synthetics.strikeAdjustments,
        getPropertyRuneStrikeAdjustments(item.system.runes.property),
    ].flat();
    for (const adjustment of strikeAdjustments) {
        adjustment.adjustTraits?.(item, actionTraits);
    }

    const strike: NPCStrike = fu.mergeObject(statistic, {
        label: item.name,
        type: "strike" as const,
        glyph: getActionGlyph({ type: "action", value: 1 }),
        description: item.description,
        sourceId: item.id,
        attackRollType: item.isRanged ? "PF2E.NPCAttackRanged" : "PF2E.NPCAttackMelee",
        additionalEffects,
        item,
        weapon: item,
        canAttack: true,
        options: Array.from(baseOptions),
        traits: [
            actionTraits.map((t) => traitSlugToObject(t, CONFIG.PF2E.actionTraits)),
            item.system.traits.value.map((t) => traitSlugToObject(t, CONFIG.PF2E.npcAttackTraits)),
        ].flat(),
        variants: [],
        ready: true,
        success: "",
        criticalSuccess: "",
    });

    strike.breakdown = strike.modifiers
        .filter((m) => m.enabled)
        .map((m) => `${m.label} ${m.signedValue}`)
        .join(", ");

    // Multiple attack penalty
    const maps = calculateMAPs(item, { domains, options: initialRollOptions });
    const createMAPenalty = (prop: "map1" | "map2") => {
        return new Modifier({
            slug: maps.slug,
            label: maps.label,
            modifier: maps[prop],
            adjustments: extractModifierAdjustments(synthetics.modifierAdjustments, domains, maps.slug),
        });
    };

    const labels = [{ penalty: 0, label: `${_loc("PF2E.WeaponStrikeLabel")} ${signedInteger(strike.totalModifier)}` }];
    if (item.system.subjectToMAP) {
        labels.push(
            ...(["map1", "map2"] as const).map((prop) => {
                const penalty = createMAPenalty(prop);
                penalty.applyAdjustments({ rollOptions: baseOptions });
                const penaltyValue = penalty.ignored ? 0 : penalty.value;
                const label = _loc("PF2E.MAPAbbreviationValueLabel", {
                    value: signedInteger(strike.totalModifier + penaltyValue),
                    penalty: penaltyValue,
                });
                return { penalty: penaltyValue, label };
            }),
        );
    }
    const penalties = item.system.subjectToMAP ? [null, ...(["map1", "map2"] as const).map(createMAPenalty)] : [null];
    strike.variants = penalties.map((map, mapIncreases) => ({
        ...labels[mapIncreases],
        roll: async (params: AttackRollParams = {}): Promise<Rolled<CheckRoll> | null> => {
            params.options ??= [];
            // Always add all weapon traits as options
            const context = await new CheckContext({
                viewOnly: params.getFormula ?? false,
                origin: { actor, statistic: strike, item },
                target: { token: (params.target ?? game.user.targets.first())?.document ?? null },
                against: "armor",
                domains,
                options: new Set([...baseOptions, ...params.options]),
                traits: actionTraits,
            }).resolve();
            if (!context.origin) return null;

            // Check whether target is out of maximum range; abort early if so
            if (context.origin.item?.isRanged && typeof context.target?.distance === "number") {
                const maxRange = item.range?.max ?? 10;
                if (context.target.distance > maxRange) {
                    ui.notifications.warn("PF2E.Action.Strike.OutOfRange", { localize: true });
                    return null;
                }
            }

            const title = _loc(item.isMelee ? "PF2E.Action.Strike.MeleeLabel" : "PF2E.Action.Strike.RangedLabel", {
                weapon: item.name,
            });

            const attackEffects = actor.isOfType("npc") ? await actor.getAttackEffects(item) : [];
            const notes = [
                attackEffects,
                getPropertyRuneAttackNotes(item),
                extractNotes(context.origin.actor.synthetics.rollNotes, domains),
            ].flat();
            const rollTwice =
                params.rollTwice ||
                extractRollTwice(context.origin.actor.synthetics.rollTwice, domains, context.options);
            const substitutions = extractRollSubstitutions(
                context.origin.actor.synthetics.rollSubstitutions,
                domains,
                context.options,
            );
            const dosAdjustments = [
                getPropertyRuneDegreeAdjustments(item),
                extractDegreeOfSuccessAdjustments({
                    self: context.origin.actor,
                    selfRole: "origin",
                    opposer: context.target?.actor,
                    domains,
                    options: context.options,
                }),
            ].flat();

            const allModifiers = [map, params.modifiers, context.origin.modifiers].flat().filter(R.isTruthy);
            const check = new CheckModifier("strike", context.origin.statistic ?? strike, allModifiers);
            const checkContext: CheckCheckContext = {
                type: "attack-roll",
                identifier: `${item.id}.${attackSlug}.${meleeOrRanged}`,
                action: "strike",
                title,
                actor: context.origin.actor,
                token: context.origin.token,
                item: context.origin.item,
                origin: context.origin,
                target: context.target,
                damaging: context.origin.item.dealsDamage,
                domains,
                options: context.options,
                traits: context.traits,
                notes,
                dc: params.dc ?? context.dc,
                mapIncreases: mapIncreases as ZeroToTwo,
                rollTwice,
                substitutions,
                dosAdjustments,
                createMessage: params.createMessage ?? true,
            };
            const roll = await Check.roll(check, checkContext, params.event);

            if (roll) {
                for (const rule of context.origin.actor.rules.filter((r) => !r.ignored)) {
                    await rule.afterRoll?.({
                        roll,
                        check,
                        context: checkContext,
                        domains,
                        rollOptions: context.options,
                    });
                }
            }

            return roll;
        },
    }));
    strike.roll = strike.attack = strike.variants[0].roll;

    const damageRoll = createDamageRollFunctions(item, {
        action: "strike",
        statistic: strike,
        baseOptions,
        actionTraits,
        proficiencyRank: 1,
    });
    strike.damage = damageRoll.damage;
    strike.critical = damageRoll.critical;

    return strike;
}

function areaFireFromMeleeItem(item: MeleePF2e<ActorPF2e>): NPCAreaAttack {
    if (item.system.action === "strike") throw ErrorPF2e("Unexpected action type");
    const action = item.system.action;

    const actor = item.actor;
    const attackSlug = item.slug ?? sluggify(item.name);
    const meleeOrRanged = item.isMelee ? "melee" : "ranged";
    const domains = ["all", `${action}-dc`];
    const baseOptions = [
        `self:action:slug:${action}`,
        meleeOrRanged,
        ...item.system.traits.value,
        "area-damage",
        "area-effect",
    ];

    const synthetics = actor.synthetics;
    const modifiers = [
        new Modifier({
            slug: "base",
            label: "PF2E.ModifierTitle",
            modifier: item.attackModifier,
            adjustments: extractModifierAdjustments(synthetics.modifierAdjustments, domains, "base"),
        }),
        ...extractModifiers(synthetics, domains),
    ];

    const attackEffects: Record<string, string | undefined> = CONFIG.PF2E.attackEffects;
    const additionalEffects = item.attackEffects.map((tag) => {
        const items = actor.items.contents;
        const label = attackEffects[tag] ?? items.find((i) => (i.slug ?? sluggify(i.name)) === tag)?.name ?? tag;
        return { tag, label };
    });

    const actionCost: ActionCost = { type: "action", value: item.system.traits.value.includes("consumable") ? 1 : 2 };
    const identifier = `${item.id}.${attackSlug}.${action}`;
    const statistic = new Statistic(actor, {
        domains,
        slug: attackSlug,
        label: item.name,
        modifiers,
    });

    return {
        slug: attackSlug,
        type: action,
        attackRollType: NPC_ATTACK_ACTIONS[action],
        label: item.name,
        glyph: getActionGlyph(actionCost),
        description: item.description,
        ready: true,
        canAttack: true,
        modifiers: [],
        item,
        statistic,
        additionalEffects,
        traits: [
            ["attack"].map((t) => traitSlugToObject(t, CONFIG.PF2E.actionTraits)),
            item.system.traits.value.map((t) => traitSlugToObject(t, CONFIG.PF2E.npcAttackTraits)),
        ].flat(),
        variants: [
            {
                label: _loc("PF2E.ActionWithDC", {
                    label: _loc(NPC_ATTACK_ACTIONS[action]),
                    dc: statistic.dc.value,
                }),
                roll: () => {
                    if (!item.system.area) throw ErrorPF2e("Unexpected missing area data");
                    createAreaAttackMessage({
                        actor,
                        item,
                        statistic,
                        action,
                        identifier,
                        actionCost,
                        options: baseOptions,
                        area: item.system.area,
                        save: { statistic: "reflex", basic: true },
                    });
                },
            },
        ],
        ...createDamageRollFunctions(item, {
            action,
            statistic,
            baseOptions,
            actionTraits: ["attack"],
            proficiencyRank: 1,
        }),
    };
}

/**
 * Helper function that creates damage roll functions for character and npc attacks.
 * While it used for character area/auto fire, its not used for character strikes yet.
 *
 */
function createDamageRollFunctions(
    item: MeleePF2e<ActorPF2e> | WeaponPF2e<ActorPF2e>,
    {
        action,
        statistic,
        actionTraits,
        baseOptions,
        proficiencyRank,
    }: {
        action: "strike" | "area-fire" | "auto-fire";
        statistic: NPCStrike | Statistic;
        actionTraits: AbilityTrait[];
        baseOptions: Iterable<string>;
        proficiencyRank: ZeroToFour;
    },
): { damage: DamageRollFunction; critical: DamageRollFunction } {
    const actor = item.actor;
    const createDamageRoll =
        (outcome: "success" | "criticalSuccess"): DamageRollFunction =>
        async (params: DamageRollParams = {}): Promise<Rolled<DamageRoll> | string | null> => {
            const domains = getAttackDamageDomains(item, proficiencyRank, action);
            const targetToken = (params.target ?? game.user.targets.first())?.document ?? null;
            const context = await new DamageContext({
                viewOnly: params.getFormula ?? false,
                origin: { actor, statistic, item },
                target: { token: targetToken },
                domains,
                checkContext: params.checkContext,
                outcome,
                traits: actionTraits,
                options: new Set([...baseOptions, ...(params.options ?? [])]),
            }).resolve();
            if (!context.origin) return null;

            if (!context.origin.item.dealsDamage && !params.getFormula) {
                ui.notifications.warn("PF2E.ErrorMessage.WeaponNoDamage", { localize: true });
                return null;
            }

            const damageContext: DamageDamageContext = {
                type: "damage-roll",
                sourceType: action === "strike" ? "attack" : "save",
                self: context.origin,
                target: context.target,
                outcome,
                options: context.options,
                domains,
                traits: context.traits,
                createMessage: params.createMessage ?? true,
                ...eventToRollParams(params.event, { type: "damage" }),
            };

            // Include MAP increases in case any ability depends on it
            if (typeof params.mapIncreases === "number") {
                damageContext.mapIncreases = params.mapIncreases;
                damageContext.options.add(`map:increases:${params.mapIncreases}`);
            }

            // Construct damage formulas for display or roll execution
            if (params.getFormula) damageContext.skipDialog = true;
            const damage = item.isOfType("melee")
                ? await WeaponDamagePF2e.fromNPCAttack({
                      attack: item,
                      actor: context.origin.actor,
                      context: damageContext,
                  })
                : await WeaponDamagePF2e.calculate({
                      weapon: item,
                      actor: context.origin.actor,
                      weaponPotency: item.flags[SYSTEM_ID].attackItemBonus,
                      context: damageContext,
                  });
            if (!damage) return null;

            if (params.getFormula) {
                const formula = damage.damage.formula[outcome];
                return formula ? new DamageRoll(formula).formula : "";
            } else {
                return DamagePF2e.roll(damage, damageContext, params.callback);
            }
        };

    return {
        damage: createDamageRoll("success"),
        critical: createDamageRoll("criticalSuccess"),
    };
}

interface AreaAttackOptions {
    action: "area-fire" | "auto-fire";
    actor: ActorPF2e;
    item: WeaponPF2e<ActorPF2e> | MeleePF2e<ActorPF2e>;
    // The statistic to area fire with. If omitted, will attempt to compute one if its a PC
    statistic: Statistic;
    identifier: string;
    actionCost: ActionCost;
    options: string[];
    area: { type: EffectAreaShape; value: number };
    save?: { statistic: SaveType; basic: boolean };
}

/** Creates an area fire message with buttons to roll saves and damage */
async function createAreaAttackMessage({
    action,
    actor,
    item,
    statistic,
    identifier,
    actionCost,
    options,
    area,
    save,
}: AreaAttackOptions): Promise<void> {
    const dc = statistic.dc;

    const key = sluggify(action, { camel: "bactrian" });
    const title = _loc(`PF2E.Actions.${key}.Title`);
    const description = _loc(`PF2E.Actions.${key}.Description`);

    const token = actor.getActiveTokens(false, true).shift();
    const speaker = ChatMessagePF2e.getSpeaker({ actor, token });
    const glyph = getActionGlyph(actionCost);
    const flavor = await fa.handlebars.renderTemplate(`systems/${SYSTEM_ID}/templates/chat/action/flavor.hbs`, {
        action: { title, glyph },
        item,
        traits: [traitSlugToObject("attack", CONFIG.PF2E.actionTraits)],
    });
    const saveType = save?.statistic;
    const saveLabel = ((): string | null => {
        if (!saveType) return null;
        const saveKey = save?.basic ? "PF2E.SaveDCLabelBasic" : "PF2E.SaveDCLabel";
        const localized = _loc(saveKey, {
            dc: dc.value,
            type: _loc(CONFIG.PF2E.saves[saveType]),
        });
        const tempElement = createHTMLElement("div", { innerHTML: localized });
        const visibility = game.pf2e.settings.metagame.dcs ? "all" : "owner";
        TextEditorPF2e.convertXMLNode(tempElement, "dc", { visibility, whose: null });
        return tempElement.innerHTML;
    })();
    const content = await fa.handlebars.renderTemplate(`systems/${SYSTEM_ID}/templates/chat/action/area-fire.hbs`, {
        actor,
        description,
        saveLabel,
        areaLabel: createEffectAreaLabel(area),
        saveBreakdown: dc.breakdown,
    });
    const context: AreaAttackContextFlag = {
        type: action,
        area,
        saveType,
        identifier,
        domains: dc.domains,
        options,
        dc: R.pick(dc, ["value", "label"]),
    };
    const flags = { [SYSTEM_ID]: { context, origin: item.getOriginData() } };
    await ChatMessagePF2e.create({ flavor, content, speaker, flags });
}

/** Get the range increment of a target for a given weapon */
function getRangeIncrement(attackItem: ItemPF2e<ActorPF2e>, distance: number | null): number | null {
    if (!attackItem.isOfType("action", "melee", "weapon")) return null;

    const { increment } = attackItem.range ?? {};
    return increment && typeof distance === "number" ? Math.max(Math.ceil(distance / increment), 1) : null;
}

/** Determine range penalty for a ranged attack roll */
function calculateRangePenalty(
    actor: ActorPF2e,
    increment: number | null,
    selectors: string[],
    rollOptions: Set<string>,
): Modifier | null {
    if (!increment || increment === 1) return null;

    const slug = "range-penalty";
    const modifier = new Modifier({
        label: "PF2E.RangePenalty",
        slug,
        type: "untyped",
        modifier: Math.max((increment - 1) * -2, -12), // Max range penalty before automatic failure
        predicate: [{ nor: ["ignore-range-penalty", { gte: ["ignore-range-penalty", increment] }] }],
        adjustments: extractModifierAdjustments(actor.synthetics.modifierAdjustments, selectors, slug),
    });
    modifier.test(rollOptions);

    return modifier;
}

/** Whether this actor is of a the "character" type, excluding those from the PF2E Companion Compendia module */
function isReallyPC(actor: ActorPF2e): boolean {
    const traits = actor.system.traits?.value ?? [];
    return actor.isOfType("character") && !["eidolon", "minion"].some((t) => traits.includes(t));
}

/** Recursive generator function to iterate over all items and their sub items */
function* iterateAllItems<T extends ActorPF2e>(document: T | PhysicalItemPF2e<T>): Generator<ItemPF2e<T>> {
    const collection = document instanceof Actor ? document.items : document.subitems;
    for (const item of collection ?? []) {
        yield item;
        if (item.isOfType("physical")) {
            for (const subitem of iterateAllItems(item)) {
                yield subitem;
            }
        }
    }
}

/**
 * Transfer a list of items between actors, stacking equivalent helpers. Temporary until a proper inventory method exists
 * @param source the source actor
 * @param dest the destination actor
 * @param [itemFilterFn] an optional filter function called for each inventory item
 */
async function transferItemsBetweenActors(
    source: ActorPF2e,
    dest: ActorPF2e,
    itemFilterFn?: (item: PhysicalItemPF2e) => boolean,
): Promise<void> {
    const newItems: PhysicalItemPF2e[] = [];
    const itemUpdates = new Map<string, number>();
    const itemsToDelete: string[] = [];

    for (const item of source.inventory) {
        if (itemFilterFn && !itemFilterFn(item)) continue;
        const stackableItem = dest.inventory.findStackableItem(item);
        if (stackableItem) {
            const currentQuantity = itemUpdates.get(stackableItem.id) ?? stackableItem.quantity;
            itemUpdates.set(stackableItem.id, currentQuantity + item.quantity);
            itemsToDelete.push(item.id);
            continue;
        }
        newItems.push(item);
        itemsToDelete.push(item.id);
    }

    if (newItems.length > 0) {
        const stacked = newItems.reduce((result: PhysicalItemPF2e[], item) => {
            const stackableItem = result.find((i) => i.isStackableWith(item));
            if (stackableItem) {
                stackableItem.updateSource({
                    system: { quantity: stackableItem.quantity + item.quantity },
                });
            } else {
                result.push(item);
            }
            return result;
        }, []);
        const sources = stacked.map((i) => i.toObject());

        await dest.createEmbeddedDocuments("Item", sources, {
            render: itemUpdates.size === 0,
        });
    }
    if (itemUpdates.size > 0) {
        const updates = [...itemUpdates.entries()].map(([id, quantity]) => ({ _id: id, system: { quantity } }));
        await dest.updateEmbeddedDocuments("Item", updates);
    }
    if (itemsToDelete.length > 0) await source.deleteEmbeddedDocuments("Item", itemsToDelete);
}

/** Creates an empty actor group update with optional additional data */
function createActorGroupUpdate(data: Partial<ActorGroupUpdate> = {}): ActorGroupUpdate {
    return {
        actorUpdates: {},
        itemCreates: [],
        itemUpdates: [],
        itemDeletes: [],
        ...data,
    };
}

/** Applies multiple batched updates to the actor, delaying rendering till the end */
async function applyActorGroupUpdate(
    actor: ActorPF2e,
    data: Partial<ActorGroupUpdate>,
    { render = true, keepId }: { render?: boolean; keepId?: boolean } = {},
): Promise<void> {
    const actorUpdates = data.actorUpdates && !R.isEmpty(data.actorUpdates) ? data.actorUpdates : null;
    const itemCreates = data.itemCreates ?? [];
    const itemUpdates = data.itemUpdates ?? [];
    const itemDeletes = data.itemDeletes ?? [];

    // Determine which one is last so that we cause the re-render then
    // If we manually re-render, other users will fail to re-render
    const lastRender = !render
        ? null
        : itemDeletes.length
          ? "delete"
          : itemUpdates.length
            ? "update"
            : itemCreates.length
              ? "create"
              : "actorUpdate";

    const operations: DatabaseWriteOperation[] = [];

    if (actorUpdates) {
        operations.push({
            action: "update",
            documentName: "Actor",
            updates: [{ ...actorUpdates, _id: actor.id }],
            parent: actor.parent,
            render: lastRender === "actorUpdate",
        });
    }
    if (itemCreates.length > 0) {
        operations.push({
            action: "create",
            data: itemCreates,
            documentName: "Item",
            keepId,
            parent: actor,
            render: lastRender === "create",
        });
    }
    if (itemUpdates.length > 0) {
        operations.push({
            action: "update",
            documentName: "Item",
            updates: itemUpdates,
            parent: actor,
            render: lastRender === "update",
        });
    }
    if (itemDeletes.length > 0) {
        operations.push({
            action: "delete",
            documentName: "Item",
            ids: itemDeletes,
            parent: actor,
            render: lastRender === "delete",
        });
    }
    await foundry.documents.modifyBatch(operations);
}

export {
    applyActorGroupUpdate,
    attackFromMeleeItem,
    auraAffectsActor,
    calculateMAPs,
    calculateRangePenalty,
    checkAreaEffects,
    createActorGroupUpdate,
    createAreaAttackMessage,
    createDamageRollFunctions,
    createEncounterRollOptions,
    createEnvironmentRollOptions,
    getAttackDamageDomains,
    getRangeIncrement,
    getStrikeAttackDomains,
    getTempHPSourceId,
    isOffGuardFromFlanking,
    isReallyPC,
    iterateAllItems,
    migrateActorSource,
    resetActors,
    setHitPointsRollOptions,
    transferItemsBetweenActors,
    userColorForActor,
};

export type { MultipleAttackPenaltyData };
