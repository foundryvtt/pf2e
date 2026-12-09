import type { RollRole } from "@actor/roll-context/types.ts";
import { ActorAlliance, ActorInstances, ApplyDamageParams, AuraData, SaveType } from "@actor/types.ts";
import type { ToCompendiumOptions } from "@client/_types.d.mts";
import type { DialogV2Configuration } from "@client/applications/api/dialog.d.mts";
import type { ActiveEffectChangeData, ActorUUID } from "@client/documents/_module.d.mts";
import type { DocumentConstructionContext } from "@common/_types.d.mts";
import type {
    DatabaseCreateOperation,
    DatabaseDeleteCallbackOptions,
    DatabaseUpdateOperation,
    Document,
} from "@common/abstract/_module.d.mts";
import type { ImageFilePath, VideoFilePath } from "@common/constants.d.mts";
import type { AbstractEffectPF2e, ArmorPF2e, ConditionPF2e, ContainerPF2e, PhysicalItemPF2e, ShieldPF2e } from "@item";
import { ItemPF2e, ItemProxyPF2e } from "@item";
import type { EffectTrait } from "@item/abstract-effect/types.ts";
import type { AfflictionSource } from "@item/affliction/index.ts";
import type { ItemSourcePF2e, PhysicalItemSource } from "@item/base/data/index.ts";
import type { ConditionKey, ConditionSlug, ConditionSource } from "@item/condition/index.ts";
import { PersistentDamageEditor } from "@item/condition/persistent-damage-editor.ts";
import { CONDITION_SLUGS } from "@item/condition/values.ts";
import { isContainerCycle } from "@item/container/helpers.ts";
import type { EffectFlags, EffectSource } from "@item/effect/data.ts";
import { createDisintegrateEffect } from "@item/effect/helpers.ts";
import { itemIsOfType } from "@item/helpers.ts";
import { Coins } from "@item/physical/coins.ts";
import { getDefaultEquipStatus } from "@item/physical/helpers.ts";
import { ItemType } from "@item/types.ts";
import { ActiveEffectPF2e } from "@module/active-effect.ts";
import type { TokenPF2e } from "@module/canvas/index.ts";
import { ChatMessagePF2e } from "@module/chat-message/document.ts";
import type { AppliedDamageFlag } from "@module/chat-message/index.ts";
import type { Size } from "@module/data.ts";
import { preImportJSON } from "@module/doc-helpers.ts";
import { CombatantPF2e, EncounterPF2e } from "@module/encounter/index.ts";
import { RollNotePF2e } from "@module/notes.ts";
import {
    extractDamageDice,
    extractModifiers,
    extractNotes,
    processPreUpdateActorHooks,
} from "@module/rules/helpers.ts";
import type { RuleElementSynthetics } from "@module/rules/index.ts";
import type { RuleElement } from "@module/rules/rule-element/base.ts";
import type { ChoiceSetSource } from "@module/rules/rule-element/choice-set/data.ts";
import { ChoiceSetRuleElement } from "@module/rules/rule-element/choice-set/rule-element.ts";
import type { RollOptionRuleElement } from "@module/rules/rule-element/roll-option/rule-element.ts";
import type { UserPF2e } from "@module/user/document.ts";
import type { ScenePF2e } from "@scene/document.ts";
import { TokenDocumentPF2e } from "@scene/token-document/document.ts";
import { IWRApplicationData, applyIWR } from "@system/damage/iwr.ts";
import type { DamageType } from "@system/damage/types.ts";
import type {
    ArmorStatistic,
    PerceptionStatistic,
    Statistic,
    StatisticDifficultyClass,
} from "@system/statistic/index.ts";
import { TextEditorPF2e, type RollDataPF2e } from "@system/text-editor.ts";
import { ErrorPF2e, objectHasKey, setHasElement, signedInteger, sluggify, tupleHasValue } from "@util";
import { Duration } from "luxon";
import * as R from "remeda";
import { v5 as UUIDv5 } from "uuid";
import { ActorConditions } from "./conditions.ts";
import { Abilities, VisionLevel, VisionLevels } from "./creature/data.ts";
import type { GetReachParameters, ModeOfBeing, ResourceData } from "./creature/types.ts";
import { ActorFlagsPF2e, ActorSystemData, ActorTraitsData, PrototypeTokenPF2e, RollOptionFlags } from "./data/base.ts";
import type { ActorSourcePF2e } from "./data/index.ts";
import { Immunity, Resistance, Weakness } from "./data/iwr.ts";
import { ActorSizePF2e } from "./data/size.ts";
import {
    applyActorGroupUpdate,
    auraAffectsActor,
    checkAreaEffects,
    createActorGroupUpdate,
    createEncounterRollOptions,
    createEnvironmentRollOptions,
    isReallyPC,
    migrateActorSource,
} from "./helpers.ts";
import type { ActorInitiative } from "./initiative.ts";
import { ActorInventory, AddItemParam } from "./inventory/index.ts";
import { ItemTransfer } from "./item-transfer.ts";
import { applyStackingRules } from "./modifiers.ts";
import type { ActorSheetPF2e } from "./sheet/base.ts";
import type { ActorSpellcasting } from "./spellcasting.ts";
import type { ActorRechargeData, ActorType, EmbeddedItemInstances } from "./types.ts";
import { ACTOR_TYPES, CREATURE_ACTOR_TYPES, SAVE_TYPES, SIZE_LINKABLE_ACTOR_TYPES } from "./values.ts";

/**
 * Extend the base Actor class to implement additional logic specialized for PF2e.
 */
class ActorPF2e<TParent extends TokenDocumentPF2e | null = TokenDocumentPF2e | null> extends Actor<TParent> {
    /** A UUIDv5 hash digest of the foundry UUID */
    declare signature: string;

    /** Handles rolling initiative for the current actor */
    declare initiative: ActorInitiative | null;

    /** A separate collection of owned physical items for convenient access */
    declare inventory: ActorInventory<this>;

    declare armorClass: StatisticDifficultyClass<ArmorStatistic> | null;

    /** A separate collection of owned spellcasting entries for convenience */
    declare spellcasting: ActorSpellcasting<this> | null;

    /** Rule elements drawn from owned items */
    declare rules: RuleElement[];

    declare synthetics: RuleElementSynthetics;

    /** Saving throw statistics */
    declare saves?: { [K in SaveType]?: Statistic };

    /** Data from rule elements for auras this actor may be emanating */
    declare auras: Map<string, AuraData>;

    /** A collection of this actor's conditions */
    declare conditions: ActorConditions<this>;

    declare perception?: PerceptionStatistic;

    /** Skill checks for the actor if supported by the actor type */
    declare skills?: Record<string, Statistic<this>>;

    constructor(data: PreCreate<ActorSourcePF2e>, context: DocumentConstructionContext<TParent> = {}) {
        super(data, context);

        // Add debounced checkAreaEffects method
        Object.defineProperty(this, "checkAreaEffects", {
            value: fu.debounce(checkAreaEffects, 50),
        });
    }

    static override getDefaultArtwork(actorData: ActorSourcePF2e): {
        img: ImageFilePath;
        texture: { src: ImageFilePath | VideoFilePath };
    } {
        const img: ImageFilePath = `systems/${SYSTEM_ID}/icons/default-icons/${actorData.type}.svg`;
        return { img, texture: { src: img } };
    }

    get allowedItemTypes(): (ItemType | "physical")[] {
        return ["condition", "effect"];
    }

    /** Returns true if this actor allows synthetic tokens to be created */
    get allowSynthetics(): boolean {
        return this.type === "party" ? false : true;
    }

    /** The UUID of the actor from which this one was copied (or is identical to if a compendium actor) **/
    get sourceId(): ActorUUID | null {
        return this._id && this.pack ? this.uuid : (this._stats.duplicateSource ?? this._stats.compendiumSource);
    }

    /** The recorded schema version of this actor, updated after each data migration */
    get schemaVersion(): number | null {
        const legacyValue = R.isPlainObject(this._source.system.schema)
            ? Number(this._source.system.schema.version) || null
            : null;
        return Number(this._source.system._migration?.version) || legacyValue;
    }

    /** Get an active GM or, failing that, a player who can update this actor */
    get primaryUpdater(): UserPF2e | null {
        // 1. The first active GM, sorted by ID
        const { activeGM } = game.users;
        if (activeGM) return activeGM;

        const activeUsers = game.users.filter((u) => u.active);
        // 2. The user with this actor assigned
        const primaryPlayer = this.isToken ? null : activeUsers.find((u) => u.character?.id === this.id);
        if (primaryPlayer) return primaryPlayer;

        // 3. Anyone who can update the actor
        const firstUpdater = game.users
            .filter((u) => this.canUserModify(u, "update"))
            .sort((a, b) => (a.id > b.id ? 1 : -1))
            .shift();
        return firstUpdater ?? null;
    }

    get abilities(): Abilities | null {
        return null;
    }

    /** Shortcut to system-data attributes */
    get attributes(): this["system"]["attributes"] {
        return this.system.attributes;
    }

    get hitPoints(): HitPointsSummary | null {
        const { hp } = this.system.attributes;
        if (!hp) return null;

        return {
            value: hp.value,
            max: hp.max,
            temp: hp.temp,
            unrecoverable: hp.unrecoverable,
            negativeHealing: hp.negativeHealing,
        };
    }

    get traits(): Set<string> {
        return new Set(this.system.traits?.value);
    }

    get level(): number {
        return this.system.details.level.value;
    }

    get size(): Size {
        return this.system.traits?.size?.value ?? "med";
    }

    /**
     * Whether the actor can see, given its token placement in the current scene.
     * A meaningful implementation is found in `CreaturePF2e`.
     */
    get canSee(): boolean {
        return true;
    }

    /** Whether this actor can execute actions: meaningful implementations are found in `CreaturePF2e`. */
    get canAct(): boolean {
        return true;
    }

    /** Whether this actor can attack: meaningful implementations are found in `CreaturePF2e` and `HazardPF2e`. */
    get canAttack(): boolean {
        return false;
    }

    get isDead(): boolean {
        return this.statuses.has("dead");
    }

    get modeOfBeing(): ModeOfBeing {
        const traits = this.system.traits?.value ?? [];
        const isPC = isReallyPC(this);
        return traits.includes("undead") && !traits.includes("eidolon") // Undead eidolons aren't undead
            ? "undead"
            : traits.includes("construct") && !isPC && !traits.includes("eidolon") // Construct eidolons aren't constructs
              ? "construct"
              : "living";
    }

    get visionLevel(): VisionLevel {
        return VisionLevels.NORMAL;
    }

    /** Does this creature emit sound? False unless a subclass overrides it */
    get emitsSound(): boolean {
        return false;
    }

    get rollOptions(): RollOptionFlags {
        return this.flags[SYSTEM_ID].rollOptions;
    }

    /** Get the actor's held shield. Meaningful implementation in `CreaturePF2e`'s override. */
    get heldShield(): ShieldPF2e<this> | null {
        return null;
    }

    /** The actor's hardness: zero with the exception of some hazards and NPCs */
    get hardness(): number {
        return 0;
    }

    /** Most actor types can host rule elements */
    get canHostRuleElements(): boolean {
        return true;
    }

    get alliance(): ActorAlliance {
        return this.system.details.alliance;
    }

    get combatant(): CombatantPF2e<EncounterPF2e> | null {
        return game.combat?.combatants.find((c) => c.actor?.uuid === this.uuid) ?? null;
    }

    /** Add effect icons from effect items and rule elements */
    override get appliedEffects(): fd.ActiveEffect<Actor | Item>[] {
        const fromConditions = this.conditions.map((c) => ActiveEffectPF2e.fromItem(c));
        const fromEffects = this.itemTypes.effect
            .filter((e) => e.system.tokenIcon?.show && (e.isIdentified || game.user.isGM))
            .map((e) => ActiveEffectPF2e.fromItem(e));
        const allEffects = [super.appliedEffects, fromConditions, fromEffects, this.synthetics.tokenEffectIcons].flat();
        return R.uniqueBy(allEffects, (e) => e.img);
    }

    /** A means of checking this actor's type without risk of circular import references */
    isOfType<T extends "creature" | ActorType>(...types: T[]): this is ActorInstances<TParent>[T];
    isOfType(...types: string[]): boolean {
        return types.some((t) => (t === "creature" ? tupleHasValue(CREATURE_ACTOR_TYPES, this.type) : this.type === t));
    }

    /** Whether this actor is an ally of the provided actor */
    isAllyOf(actor: ActorPF2e): boolean {
        return this.alliance !== null && this !== actor && this.alliance === actor.alliance;
    }

    /** Whether this actor is an enemy of the provided actor */
    isEnemyOf(actor: ActorPF2e): boolean {
        return this.alliance !== null && actor.alliance !== null && this.alliance !== actor.alliance;
    }

    /** Whether this actor is immune to an effect of a certain type */
    isImmuneTo(effect: AbstractEffectPF2e | ConditionSource | EffectSource | ConditionSlug): boolean {
        if (!game.pf2e.settings.iwr) return false;
        const item = typeof effect === "string" ? null : "parent" in effect ? effect : new ItemProxyPF2e(effect);
        const statements = new Set(item ? item.getRollOptions("item") : ["item:type:condition", `item:slug:${effect}`]);

        // Persistent damage retains any immunity bypass of the damage that caused it
        const persistent = item?.isOfType("condition") ? item.system.persistent : null;
        const bypassed = [persistent?.ignoredImmunities, persistent?.downgradedImmunities.map((d) => d.type)].flat();
        return this.attributes.immunities.some((i) => !bypassed.includes(i.type) && i.test(statements));
    }

    /** Whether this actor is affected by damage of a certain type despite lack of explicit immunity */
    isAffectedBy(damage: DamageType | ConditionPF2e): boolean {
        const damageType: string | null = objectHasKey(CONFIG.PF2E.damageTypes, damage)
            ? damage
            : damage.isOfType("condition")
              ? (damage.system.persistent?.damageType ?? null)
              : null;
        const traits = this.system.traits?.value ?? [];
        switch (damageType) {
            case "vitality":
                return !!this.system.attributes.hp?.negativeHealing;
            case "void":
                return !this.system.attributes.hp?.negativeHealing;
            case "good":
                return traits.includes("evil");
            case "evil":
                return traits.includes("good");
            case "lawful":
                return traits.includes("chaotic");
            case "chaotic":
                return traits.includes("lawful");
            default:
                return true;
        }
    }

    /** Checks if the item can be added to this actor by checking the valid item types. */
    checkItemValidity(source: PreCreate<ItemSourcePF2e>): boolean {
        if (!itemIsOfType(source, ...this.allowedItemTypes)) {
            ui.notifications.error("PF2E.Item.CannotAddType", {
                format: { type: _loc(CONFIG.Item.typeLabels[source.type] ?? source.type.titleCase()) },
            });
            return false;
        }
        return true;
    }

    /** Get (almost) any statistic by slug: handling expands in `ActorPF2e` subclasses */
    getStatistic(slug: string, options?: { item: ItemPF2e | null }): Statistic<this> | null;
    getStatistic(slug: string): Statistic | null {
        if (["armor", "ac"].includes(slug)) {
            return this.armorClass?.parent ?? null;
        }
        if (tupleHasValue(SAVE_TYPES, slug)) {
            return this.saves?.[slug] ?? null;
        }
        if (this.skills && objectHasKey(this.skills, slug)) {
            return this.skills[slug] ?? null;
        }

        return this.synthetics.statistics.get(slug) ?? null;
    }

    /** Returns a resource by slug or by key */
    getResource(_resource: string): ResourceData | null {
        return null;
    }

    /** Get roll options from this actor's effects, traits, and other properties */
    getSelfRollOptions(prefix: "self" | RollRole = "self"): string[] {
        const { rollOptions } = this;
        return Object.keys(rollOptions.all).flatMap((o) =>
            o.startsWith("self:") && rollOptions.all[o] ? o.replace(/^self/, prefix) : [],
        );
    }

    /** The actor's reach: a meaningful implementation is found in `CreaturePF2e` and `HazardPF2e`. */
    getReach(_options: GetReachParameters): number {
        return 0;
    }

    /**
     * @inheritdoc
     * Overriden to also clone dependent tokens if keepId is true
     */
    override clone(data?: Record<string, unknown>, context?: DocumentCloneContext): this {
        const clone = super.clone(data, context);
        if (context?.keepId) {
            for (const [key, value] of this._dependentTokens.entries()) {
                clone._dependentTokens.set(key, value);
            }
        }
        return clone;
    }

    /** Create a clone of this actor to recalculate its statistics with ephemeral effects and roll options included */
    getContextualClone(rollOptions: string[], ephemeralEffects: (ConditionSource | EffectSource)[] = []): this {
        const rollOptionsAll = rollOptions.reduce(
            (options: Record<string, boolean>, option) => ({ ...options, [option]: true }),
            {},
        );
        const applicableEffects = ephemeralEffects.filter((e) => !this.isImmuneTo(e));
        return this.clone(
            {
                items: [fu.deepClone(this._source.items), applicableEffects].flat(),
                flags: { [SYSTEM_ID]: { rollOptions: { all: rollOptionsAll } } },
            },
            { keepId: true },
        );
    }

    /** Apply effects from an aura: will later be expanded to handle effects from measured templates */
    async applyAreaEffects(aura: AuraData, origin: { actor: ActorPF2e; token: TokenDocumentPF2e }): Promise<void> {
        if (
            game.user !== this.primaryUpdater ||
            this.isOfType("party") ||
            !this.allowedItemTypes.includes("effect") ||
            origin.token.hidden
        ) {
            return;
        }

        const toCreate: (AfflictionSource | EffectSource)[] = [];
        const rollOptions = aura.effects.some((e) => e.predicate.length > 0)
            ? [...origin.actor.getRollOptions(), ...this.getSelfRollOptions("target")]
            : [];

        const parentOptionsCache: Record<string, string[]> = {};
        for (const data of aura.effects) {
            // First check if we already have the effect. If so, skip
            const alreadyHasEffect = this.itemTypes.effect.some((e) => e.sourceId === data.uuid);
            if (alreadyHasEffect) continue;

            // Test predication including parent roll options
            const parentOptions =
                parentOptionsCache[data.parent.uuid] ??
                (parentOptionsCache[data.parent.uuid] = data.parent.getRollOptions("parent") ?? []);
            if (!data.predicate.test([...rollOptions, ...parentOptions])) continue;

            if (auraAffectsActor(data, origin.actor, this)) {
                const effect = await fromUuid(data.uuid);
                if (!(effect instanceof ItemPF2e && effect.isOfType("affliction", "effect"))) {
                    console.warn(`Effect from ${data.uuid} not found`);
                    continue;
                }

                const flags: DeepPartial<EffectFlags> = {
                    [SYSTEM_ID]: {
                        aura: { slug: aura.slug, origin: origin.actor.uuid, removeOnExit: data.removeOnExit },
                    },
                };

                const source = fu.mergeObject(effect.toObject(), { flags });
                source.system.level.value = aura.level ?? source.system.level.value;
                source.system.duration.unit = "unlimited";
                source.system.duration.expiry = null;
                source._stats.compendiumSource = effect._stats.compendiumSource;
                source._stats.duplicateSource = effect.uuid;

                // Only transfer traits from the aura if the effect lacks its own
                if (source.system.traits.value.length === 0) {
                    source.system.traits.value.push(...aura.traits);
                }

                source.system.context = {
                    target: null,
                    origin: {
                        actor: origin.actor.uuid,
                        token: origin.token.uuid,
                        item: null,
                        spellcasting: null,
                        rollOptions: [],
                    },
                    roll: null,
                };

                for (const alteration of data.alterations) {
                    alteration.applyTo(source);
                }

                const tempEffect = new ItemProxyPF2e(source, { parent: this });
                const rules = tempEffect.prepareRuleElements({ suppressWarnings: true });
                for (const [flag, selection] of Object.entries(data.preselectChoices)) {
                    const rule = rules.find(
                        (r): r is ChoiceSetRuleElement => r instanceof ChoiceSetRuleElement && r.flag === flag,
                    );
                    if (!rule) continue;
                    const ruleSource = source.system.rules[rules.indexOf(rule)] as ChoiceSetSource;
                    ruleSource.selection = selection;
                }

                toCreate.push(source);
            }
        }

        if (toCreate.length > 0) {
            await this.createEmbeddedDocuments("Item", toCreate);
        }
    }

    /** Recharges all abilities after some time has elapsed. */
    async recharge(options: RechargeOptions): Promise<ActorRechargeData> {
        const commitData: ActorRechargeData = {
            ...createActorGroupUpdate(),
            affected: {
                frequencies: false,
                spellSlots: false,
                resources: [],
            },
        };

        const elapsed = options.duration;
        const specificDurations = ["turn", "round", "day"];
        for (const item of [this.itemTypes.action, this.itemTypes.feat].flat()) {
            // This item is irrelevant if there is no frequency or its already fully charged
            if (!item.frequency || item.frequency.value >= item.frequency.max) {
                continue;
            }

            const per = item.frequency.per;

            // Handle special per values or daily prep. These do not ever update via time elapsing normally
            // Greater ones refresh lower ones. Daily prep isn't necessarily 24 hours, but it is at least 8 hours of rest
            const specificPerIdx = specificDurations.indexOf(per);
            if (specificPerIdx >= 0 || elapsed === "day") {
                const performUpdate =
                    specificPerIdx >= 0
                        ? specificDurations.indexOf(elapsed) >= specificPerIdx
                        : Duration.fromISO(per) <= Duration.fromISO("PT8H");
                if (performUpdate) {
                    const frequency = { value: item.frequency.max };
                    commitData.itemUpdates.push({ _id: item.id, system: { frequency } });
                    commitData.affected.frequencies = true;
                }
            }
        }

        // If this recharge is for daily prep, perform daily prep updates
        if (elapsed === "day") {
            const spellcastingRecharge = this.spellcasting?.recharge();
            if (spellcastingRecharge) {
                commitData.actorUpdates = spellcastingRecharge.actorUpdates;
                commitData.itemUpdates.push(...spellcastingRecharge.itemUpdates);
                commitData.affected.spellSlots = spellcastingRecharge.itemUpdates.length > 0;
            }
        }

        // Restore special resources based on elapsed time
        for (const resource of Object.values(this.synthetics.resources)) {
            const updates = await resource.renewUses(elapsed);
            commitData.itemCreates.push(...updates.itemCreates);
            commitData.itemUpdates.push(...updates.itemUpdates);
            if (updates.itemCreates.length || updates.itemUpdates.length) {
                commitData.affected.resources.push(resource.slug);
            }
        }

        // Log what resources got updated in commit data
        const commitSystemData = commitData.actorUpdates?.system;
        commitData.affected.resources =
            commitSystemData && "resources" in commitSystemData ? Object.keys(commitSystemData.resources ?? {}) : [];

        // Commit to the database unless commit is explicitly set to false
        if (options.commit !== false) {
            await applyActorGroupUpdate(this, commitData);
        }

        return commitData;
    }

    /** Don't allow the user to create in-development actor types. */
    static override createDialog<T extends Document>(
        this: ConstructorOf<T>,
        data?: Record<string, unknown>,
        createOptions?: Partial<DatabaseCreateOperation<Document | null>>,
        options?: {
            folders?: { id: string; name: string }[];
            types?: string[];
            template?: string;
            context?: object;
        } & Partial<DialogV2Configuration>,
    ): Promise<T | null>;
    static override createDialog(
        data?: Record<string, unknown>,
        createOptions?: Partial<DatabaseCreateOperation<TokenDocumentPF2e | null>>,
        options: {
            folders?: { id: string; name: string }[];
            types?: string[];
            template?: string;
            context?: object;
        } & Partial<DialogV2Configuration> = {},
    ): Promise<Document | null> {
        options.types = R.unique([options.types ?? ACTOR_TYPES].flat());

        // Determine omitted types. Army is hidden in most games, and party is hidden in folders
        const omittedTypes: ActorType[] = game.pf2e.settings.campaign.type === "kingmaker" ? [] : ["army"];
        if (data?.folder) omittedTypes.push("party");
        for (const type of omittedTypes) {
            options.types.findSplice((t) => t === type);
        }

        return super.createDialog(data, createOptions, options);
    }

    static override async createDocuments<TDocument extends Document>(
        this: ConstructorOf<TDocument>,
        data?: (TDocument | DeepPartial<TDocument["_source"]>)[],
        operation?: Partial<DatabaseCreateOperation<TDocument["parent"]>>,
    ): Promise<TDocument[]>;
    static override async createDocuments(
        data: (ActorPF2e | PreCreate<ActorSourcePF2e>)[] = [],
        operation: Partial<DatabaseCreateOperation<TokenDocumentPF2e | null>> = {},
    ): Promise<Actor[]> {
        // Convert all `ActorPF2e`s to source objects
        const sources = data.map((d) => (d instanceof ActorPF2e ? d.toObject() : d));

        // Set additional defaults, some according to actor type
        for (const source of [...sources]) {
            const linkable = SIZE_LINKABLE_ACTOR_TYPES.has(source.type);
            const linkToActorSize = linkable && (source.prototypeToken?.flags?.pf2e?.linkToActorSize ?? true);
            const autoscale =
                linkable &&
                // Don't autoscale if the scale is preset to something other than 1
                (typeof source.prototypeToken?.texture?.scaleX !== "number" ||
                    source.prototypeToken.texture.scaleX === 1) &&
                (source.prototypeToken?.flags?.pf2e?.autoscale ??
                    (linkToActorSize && game.settings.get(SYSTEM_ID, "tokens.autoscale")));
            const merged = fu.mergeObject(source, {
                ownership: source.ownership ?? { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
                prototypeToken: { flags: { [SYSTEM_ID]: { linkToActorSize, autoscale } } },
            });

            // Set default token dimensions for familiars and vehicles
            const dimensionMap: { [K in ActorType]?: number } = { familiar: 0.5, vehicle: 2 };
            merged.prototypeToken.height ??= dimensionMap[source.type] ?? 1;
            merged.prototypeToken.width ??= merged.prototypeToken.height;
            merged.prototypeToken.depth ??= merged.prototypeToken.height;

            const sourceSize = source.system?.traits?.size?.value;
            if (linkToActorSize && sourceSize) {
                const { width, height, depth } = new ActorSizePF2e({ value: sourceSize }).tokenDimensions;
                merged.prototypeToken.width = width;
                merged.prototypeToken.height = height;
                merged.prototypeToken.depth = depth;
            }

            switch (merged.type) {
                case "character":
                case "familiar":
                    merged.ownership.default = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
                    // Default characters and their minions to having tokens with vision and an actor link
                    merged.prototypeToken.actorLink = true;
                    merged.prototypeToken.sight = { enabled: true };
                    break;
                case "hazard":
                    merged.prototypeToken.sight = { enabled: false };
                    break;
                case "loot":
                    // Make loot actors linked and interactable
                    merged.ownership.default = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
                    merged.prototypeToken.actorLink = true;
                    merged.prototypeToken.sight = { enabled: false };
                    break;
                case "party":
                    // Party actors are linked and have observer ownership so that players can see during exploration
                    merged.ownership.default = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
                    merged.prototypeToken.actorLink = true;
                    merged.prototypeToken.sight = { enabled: true, range: 1 };
                    break;
            }

            const migrated = await migrateActorSource(source);
            sources.splice(sources.indexOf(source), 1, migrated);
        }

        return super.createDocuments(sources, operation);
    }

    static override updateDocuments<TDocument extends Document>(
        this: ConstructorOf<TDocument>,
        updates?: Record<string, unknown>[],
        operation?: Partial<DatabaseUpdateOperation<TDocument["parent"]>>,
    ): Promise<TDocument[]>;
    static override async updateDocuments(
        updates: Record<string, unknown>[] = [],
        operation: Partial<DatabaseUpdateOperation<TokenDocumentPF2e | null>> = {},
    ): Promise<Actor<TokenDocument<Scene | null> | null>[]> {
        const isFullReplace = !((operation?.diff ?? true) && (operation?.recursive ?? true));
        if (isFullReplace) return super.updateDocuments(updates, operation);

        // Process rule element hooks for each actor update
        for (const changed of updates) {
            await processPreUpdateActorHooks(changed, operation);
        }

        return super.updateDocuments(updates, operation);
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /** Set module art if available */
    protected override _initializeSource(
        source: Record<string, unknown>,
        options?: DocumentConstructionContext<TParent>,
    ): this["_source"] {
        const initialized = super._initializeSource(source, options);

        if (options?.pack && initialized._id) {
            const uuid = `Compendium.${options.pack}.Actor.${initialized._id}` as const;
            const art = game.pf2e.system.moduleArt.map.get(uuid) ?? {};
            return fu.mergeObject(initialized, art);
        }

        return initialized;
    }

    protected override _initialize(options?: Record<string, unknown>): void {
        this.armorClass = null;
        this.auras = new Map();
        this.conditions = new ActorConditions();
        this.initiative = null;
        this.rules = [];
        this.spellcasting = null;

        this.synthetics = {
            criticalSpecializations: { standard: [], alternate: [] },
            damageAlterations: {},
            damageBypasses: {},
            damageDice: { damage: [] },
            degreeOfSuccessAdjustments: {},
            opposingDegreeOfSuccessAdjustments: { origin: {}, target: {} },
            dexterityModifierCaps: [],
            itemAlterations: [],
            modifierAdjustments: { all: [], damage: [] },
            modifiers: { all: [], damage: [] },
            movementTypes: {},
            multipleAttackPenalties: {},
            ephemeralEffects: {},
            resistanceReductions: [],
            resources: {},
            rollNotes: {},
            rollSubstitutions: {},
            rollTwice: {},
            senses: [],
            statistics: new Map(),
            strikeAdjustments: [],
            strikes: {},
            striking: {},
            tokenMarks: new Map(),
            toggles: {},
            tokenEffectIcons: [],
            tokenOverrides: {},
            weaponPotency: {},
        };

        super._initialize(options);
    }

    override prepareData(): void {
        // Set after data model is initialized so that `this.id` will be defined (and `this.uuid` will be complete)
        this.signature ??= UUIDv5(this.uuid ?? "", "e9fa1461-0edc-4791-826e-08633f1c6ef7"); // magic number as namespace
        super.prepareData();

        // Split spellcasting entry into those that extend base spellcasting and those that don't.
        // Those that don't may be extending special statistics and need to run afterwards
        const spellcasting = this.itemTypes.spellcastingEntry;
        const basic = spellcasting.filter((s) => !s.system.proficiency.slug);
        const other = spellcasting.filter((s) => !!s.system.proficiency.slug);
        for (const entry of basic) {
            entry.prepareStatistic();
        }

        // Call post-derived-preparation `RuleElement` hooks
        for (const rule of this.rules) {
            rule.afterPrepareData?.();
        }

        // Reduce resistances only once all have been added
        const resistances = this.system.attributes.resistances;
        for (const { types, value } of this.synthetics.resistanceReductions) {
            for (const resistance of resistances.filter((r) => types.length === 0 || types.includes(r.type))) {
                resistance.value -= value;
                if (resistance.value <= 0) resistances.splice(resistances.indexOf(resistance), 1);
            }
        }

        // Run the spellcasting entries that need to run after special statistic
        for (const entry of other) {
            entry.prepareStatistic();
        }

        // IWR rule elements were only just processed: set the actor to not off-guardable if immune to the condition
        if (this.attributes.flanking.offGuardable && this.isImmuneTo("off-guard")) {
            this.attributes.flanking.offGuardable = false;
        }

        this.preparePrototypeToken();
        if (canvas.ready) {
            // Work around `t.actor` potentially being a lazy getter for a synthetic actor (viz. this one)
            const thisTokenIsControlled = canvas.tokens.controlled.some(
                (t) => t.document === this.parent || (t.document.actorLink && t.actor === this),
            );
            if (game.user.character === this || thisTokenIsControlled) {
                game.pf2e.effectPanel.refresh();
            }
        }

        this.conditions.finalize();
    }

    /** Prepare baseline ephemeral data applicable to all actor types */
    override prepareBaseData(): void {
        super.prepareBaseData();

        this.system.autoChanges = {};
        this.system.attributes.flanking = { canFlank: false, canGangUp: [], flankable: false, offGuardable: false };

        const { attributes, details } = this.system;
        attributes.hp &&= fu.mergeObject(attributes.hp, { negativeHealing: false, unrecoverable: 0 });
        attributes.immunities = attributes.immunities?.map((i) => new Immunity(i)) ?? [];
        attributes.weaknesses = attributes.weaknesses?.map((w) => new Weakness(w)) ?? [];
        attributes.resistances = attributes.resistances?.map((r) => new Resistance(r)) ?? [];
        details.level.value = Math.floor(details.level.value) || 0;

        const traits: ActorTraitsData<string> | undefined = this.system.traits;
        if (R.isPlainObject(traits?.size)) traits.size = new ActorSizePF2e(traits.size);

        // Setup the basic structure of pf2e flags with roll options
        this.flags[SYSTEM_ID] = fu.mergeObject(this.flags[SYSTEM_ID] ?? {}, {
            rollOptions: {
                all: {
                    [`self:type:${this.type}`]: true,
                    [`self:signature:${this.signature}`]: true,
                    ...createEncounterRollOptions(this),
                    ...createEnvironmentRollOptions(this),
                },
            },
            trackedItems: {},
        });
        Object.defineProperty(this.flags, "system", { get: () => this.flags[SYSTEM_ID] });
    }

    /** Prepare the physical-item collection on this actor, item-sibling data, and rule elements */
    override prepareEmbeddedDocuments(): void {
        super.prepareEmbeddedDocuments();

        const physicalItems = this.items.filter((i): i is PhysicalItemPF2e<this> => i.isOfType("physical"));
        this.inventory = new ActorInventory(this, physicalItems);

        // Track all effects on this actor
        for (const effect of this.itemTypes.effect) {
            game.pf2e.effectTracker.register(effect);
        }

        this.prepareDataFromItems();

        for (const rule of this.rules) {
            rule.onApplyActiveEffects?.();
        }
    }

    override applyActiveEffects(phase: string): void {
        super.applyActiveEffects(phase);
        if (phase !== "final") return;

        // Create all changes during the final phase for the actor but initial phase for tokens: rule elements override
        // by using the final phase for tokens
        const changes = this.tokenActiveEffectChanges.initial ?? [];
        const baseChange: ActiveEffectChangeData = { type: "override", priority: 50, phase: "initial" };

        // Set disposition according to actor alliance
        const dispositionChange = { ...baseChange, key: "disposition" };
        switch (this.alliance) {
            case "party":
                dispositionChange.value = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
                break;
            case "opposition":
                dispositionChange.value = CONST.TOKEN_DISPOSITIONS.HOSTILE;
                break;
            default:
                dispositionChange.value = CONST.TOKEN_DISPOSITIONS.NEUTRAL;
        }
        changes.push(dispositionChange);

        const size = this.system.traits?.size;
        if (!size) return;
        const dimensions = size.tokenDimensions;
        const scale = size.value === "sm" ? 0.8 : 1;
        changes.push(
            { ...baseChange, key: "width", value: dimensions.width },
            { ...baseChange, key: "height", value: dimensions.height },
            { ...baseChange, key: "depth", value: dimensions.depth },
            { ...baseChange, key: "texture.scaleX", value: scale },
            { ...baseChange, key: "texture.scaleY", value: scale },
        );
    }

    /** Prepare data among owned items as well as actor-data preparation performed by items */
    protected prepareDataFromItems(): void {
        for (const condition of this.itemTypes.condition) {
            this.conditions.set(condition.id, condition);
        }

        for (const item of this.items) {
            item.prepareSiblingData?.();
        }

        for (const item of this.items) {
            item.prepareActorData?.();
        }

        this.rules = this.prepareRuleElements();
    }

    protected prepareRuleElements(): RuleElement[] {
        // Ensure certain ABC items go early and common temporary items go last
        // These leads to predictability with RE overrides such as auras and CreatureSize
        const sortOrder: Partial<Record<ItemType, number>> = {
            ancestry: 0,
            heritage: 1,
            background: 2,
            class: 3,
        };
        return R.sortBy(
            this.items.contents,
            (i) => sortOrder[i.type as ItemType] ?? Infinity,
            (i) => i.isOfType("affliction", "condition", "effect"),
        )
            .flatMap((item) => item.prepareRuleElements())
            .filter((rule) => !rule.ignored)
            .sort((elementA, elementB) => elementA.priority - elementB.priority);
    }

    /** Collect all rule element output */
    protected prepareSynthetics(): void {
        // Rule elements
        for (const rule of this.rules.filter((r) => !r.ignored)) {
            try {
                rule.beforePrepareData?.();
            } catch (error) {
                // Ensure that a failing rule element does not block actor initialization
                const ruleName = _loc(`PF2E.RuleElement.${rule.key}`);
                console.error(`PF2e | Failed to execute onBeforePrepareData on rule element ${ruleName}.`, error);
            }
        }

        for (const item of this.items) {
            item.onPrepareSynthetics?.();
        }
    }

    /** Set traits as roll options */
    override prepareDerivedData(): void {
        const rollOptionsAll = this.flags[SYSTEM_ID].rollOptions.all;
        for (const trait of this.system.traits?.value ?? []) {
            rollOptionsAll[`self:trait:${trait}`] = true;
        }
    }

    /** Set defaults for this actor's prototype token */
    private preparePrototypeToken(): void {
        const prototypeToken = this.prototypeToken;
        const flags = fu.mergeObject(prototypeToken.flags, { [SYSTEM_ID]: {} });
        flags[SYSTEM_ID].linkToActorSize ??= SIZE_LINKABLE_ACTOR_TYPES.has(this.type);
        const settingEnabled = game.pf2e.settings.tokens.autoscale;
        flags[SYSTEM_ID].autoscale =
            settingEnabled && flags[SYSTEM_ID].linkToActorSize ? (flags[SYSTEM_ID].autoscale ?? true) : false;
        if (flags[SYSTEM_ID].linkToActorSize && this.system.traits?.size) {
            const tokenDimensions = this.system.traits.size.tokenDimensions;
            prototypeToken.width = tokenDimensions.width;
            prototypeToken.height = tokenDimensions.height;
            prototypeToken.depth = tokenDimensions.depth;
        }
        TokenDocumentPF2e.prepareScale(prototypeToken);
    }

    /** Toggle the provided roll option (swapping it from true to false or vice versa). */
    async toggleRollOption(domain: string, option: string, value?: boolean): Promise<boolean | null>;
    async toggleRollOption(
        domain: string,
        option: string,
        itemId?: string | null,
        value?: boolean,
        suboption?: string | null,
    ): Promise<boolean | null>;
    async toggleRollOption(
        domain: string,
        option: string,
        itemId: string | boolean | null = null,
        value?: boolean,
        suboption: string | null = null,
    ): Promise<boolean | null> {
        // Backward compatibility
        value = typeof itemId === "boolean" ? itemId : (value ?? !this.rollOptions[domain]?.[option]);

        // Find the rule on the actor. The item id provided may be for a sub item, so we search instead of retrieving outright
        type MaybeRollOption = RuleElement & { domain?: unknown; option?: unknown };
        const rule = this.rules.find(
            (r: MaybeRollOption): r is RollOptionRuleElement =>
                r.key === "RollOption" &&
                r.domain === domain &&
                r.option === option &&
                (typeof itemId !== "string" || itemId === r.item.id),
        );
        return rule?.toggle(value, suboption) ?? null;
    }

    /** Ensure newly-created tokens have dimensions matching this actor's size category */
    override async getTokenDocument(
        data: DeepPartial<foundry.documents.TokenSource> = {},
        options?: DocumentConstructionContext<ScenePF2e>,
    ): Promise<NonNullable<TParent>> {
        if (this.prototypeToken.flags[SYSTEM_ID].linkToActorSize) {
            Object.assign(data, this.system.traits?.size?.tokenDimensions);
        }
        return super.getTokenDocument(data, options);
    }

    /**
     * Handle how changes to a Token attribute bar are applied to the Actor.
     *
     * If the attribute bar is for hp and the change is in delta form, defer to the applyDamage method. Otherwise, do
     * nothing special.
     * @param attribute The attribute path
     * @param value     The target attribute value
     * @param isDelta   Whether the number represents a relative change (true) or an absolute change (false)
     * @param isBar     Whether the new value is part of an attribute bar, or just a direct value
     */
    override async modifyTokenAttribute(
        attribute: string,
        value: number,
        isDelta = false,
        isBar?: boolean,
    ): Promise<this> {
        const token = this.getActiveTokens(true, true).shift();
        const { hitPoints } = this;
        const isDamage = !!(
            attribute === "attributes.hp" &&
            hitPoints &&
            (isDelta || (value === 0 && token?.combatant))
        );
        if (isDamage && token) {
            const damage = isDelta ? -1 * value : hitPoints.value - value;
            return this.applyDamage({ damage, token, final: true });
        }
        const isShield = !!(attribute === "attributes.shield.hp" && this.isOfType("character", "npc"));
        if (isShield && token) {
            const { hp, itemId } = this.attributes.shield;
            if (itemId) {
                const damage = isDelta ? hp.value + value : value;
                const item = this.items.get(itemId);
                await item?.update({ "system.hp.value": damage });
            }
            return this;
        }

        // If this is a resource, update the resource instead. It may be a SpecialResource rule element.
        const actor = token?.actor;
        const isCreature = actor?.isOfType("creature");
        const resourceMatch = isCreature ? /^resources\.([\w-]+)/.exec(attribute) : null;
        if (isCreature && resourceMatch) {
            const resource = resourceMatch[1];
            const newValue = isDelta ? (actor.system.resources?.[resource]?.value ?? 0) + value : value;
            await actor.updateResource(resource, newValue);
            return this;
        }

        return super.modifyTokenAttribute(attribute, value, isDelta, isBar);
    }

    /**
     * Apply rolled dice damage to the token or tokens which are currently controlled.
     * This allows for damage to be scaled by a multiplier to account for healing, critical hits, or resistance
     * @param finalDamage The amount of damage inflicted
     * @param token The applicable token for this actor
     * @param shieldBlockRequest Whether the user has toggled the Shield Block button
     */
    async applyDamage({
        damage,
        token,
        item,
        rollOptions = new Set(),
        skipIWR = false,
        shieldBlockRequest = false,
        breakdown = [],
        notes = [],
        outcome = null,
        final = false,
    }: ApplyDamageParams): Promise<this> {
        const { hitPoints, heldShield } = this;
        if (!hitPoints) return this;

        if (final) {
            shieldBlockRequest = false;
            skipIWR = true;
        }

        // Round damage and healing (negative values) toward zero
        const result: IWRApplicationData =
            typeof damage === "number"
                ? { finalDamage: Math.trunc(damage), applications: [], persistent: [] }
                : skipIWR
                  ? { finalDamage: damage.total, applications: [], persistent: [] }
                  : applyIWR(this, damage, rollOptions);

        // Extract Target-specific healing adjustments (unless final)
        // Currently only healing modifiers are implemented
        const domain = result.finalDamage < 0 ? "healing-received" : "damage-received";
        const isDamage = domain === "damage-received";
        const isHealing = !isDamage;
        const { modifiers, damageDice } = (() => {
            if (final || isDamage) {
                return { modifiers: [], damageDice: [] };
            }

            const critical = outcome === "criticalSuccess";
            const resolvables = ((): Record<string, unknown> => {
                if (item?.isOfType("spell")) return { spell: item };
                if (item?.isOfType("weapon")) return { weapon: item };
                return {};
            })();

            const damageDice = extractDamageDice(this.synthetics.damageDice, {
                selectors: [domain],
                resolvables,
                test: rollOptions,
            }).filter((d) => (d.critical === null || d.critical === critical) && d.predicate.test(rollOptions));
            const modifiers = extractModifiers(this.synthetics, [domain], { resolvables }).filter(
                (m) => (m.critical === null || m.critical === critical) && m.predicate.test(rollOptions),
            );
            return { modifiers, damageDice };
        })();

        // Roll any dice damage adjustments and produce a total result
        const diceAdjustment = (
            await Promise.all(
                damageDice.map(async (dice) => {
                    const formula = `${dice.diceNumber}${dice.dieSize}[${dice.label}]`;
                    const roll = await new Roll(formula).evaluate();
                    roll._formula = `${dice.diceNumber}${dice.dieSize}`; // remove the label from the main formula
                    await roll.toMessage({
                        flags: { [SYSTEM_ID]: { suppressDamageButtons: true } },
                        flavor: dice.label,
                        speaker: ChatMessage.getSpeaker({ token }),
                    });
                    return roll.total;
                }),
            )
        ).reduce((previous, current) => previous + current, 0);

        // Apply stacking rules just in case even though the context of previously applied modifiers has been lost
        const modifierAdjustment = applyStackingRules(modifiers ?? []);
        // Damage should never go negative, nor healing positive
        const clamp = isDamage ? Math.max : Math.min;
        // Compute result after adjustments (but before hardness) and add to breakdown
        const finalDamage = clamp(0, result.finalDamage - (diceAdjustment + modifierAdjustment));

        breakdown.push(
            ...damageDice.map((dice) => `${dice.label} ${dice.diceNumber}${dice.dieSize}`),
            ...modifiers.filter((m) => m.enabled).map((m) => `${m.label} ${signedInteger(m.modifier)}`),
        );

        // Extract notes based on whether it is healing or damage
        const hasDamageOrHealing = finalDamage !== 0;
        const extractedNotes = hasDamageOrHealing
            ? extractNotes(this.synthetics.rollNotes, [domain]).filter(
                  (n) =>
                      (!outcome || n.outcome.length === 0 || n.outcome.includes(outcome)) &&
                      n.predicate.test(rollOptions),
              )
            : [];
        notes.push(...extractedNotes);

        // Calculate damage to hit points and shield
        const locPrefix = "PF2E.Actor.ApplyDamage";
        const actorShield = isDamage && this.isOfType("character", "npc") ? this.attributes.shield : null;
        const shieldBlock =
            actorShield && shieldBlockRequest
                ? ((): boolean => {
                      if (actorShield.broken) {
                          ui.notifications.warn("PF2E.Actions.RaiseAShield.ShieldIsBroken", {
                              format: { actor: token.name, shield: actorShield.name },
                          });
                          return false;
                      }
                      if (actorShield.destroyed) {
                          ui.notifications.warn("PF2E.Actions.RaiseAShield.ShieldIsDestroyed", {
                              format: { actor: token.name, shield: actorShield.name },
                          });
                          return false;
                      }
                      if (!actorShield.raised) {
                          ui.notifications.warn(`${locPrefix}.ShieldNotRaised`, { format: { actor: token.name } });
                          return false;
                      }
                      return true;
                  })()
                : false;

        const shieldHardness = shieldBlock ? (actorShield?.hardness ?? 0) : 0;
        const damageAbsorbedByShield = finalDamage > 0 ? Math.min(shieldHardness, finalDamage) : 0;
        // The blocking shield may not be the held shield, such as in when the Shield spell is in play
        const blockingShield = heldShield?.id === actorShield?.itemId ? heldShield : null;
        const currentShieldHP = blockingShield ? blockingShield._source.system.hp.value : (actorShield?.hp.value ?? 0);
        const shieldDamage = shieldBlock
            ? Math.min(currentShieldHP, Math.abs(finalDamage) - damageAbsorbedByShield)
            : 0;

        // Reduce damage by actor hardness
        const baseActorHardness = this.hardness;
        const effectiveActorHardness = ((): number => {
            if (final) return 0;

            // "[Adamantine weapons] treat any object they hit as if it had half as much Hardness as usual, unless the
            // object's Hardness is greater than that of the adamantine weapon."
            const damageHasAdamantine = typeof damage === "number" ? false : damage.materials.has("adamantine");
            const materialGrade =
                item?.isOfType("weapon") && item.system.material.type === "adamantine"
                    ? (item.system.material.grade ?? "standard")
                    : "standard";
            // Hardness values for thin adamantine items (inclusive of weapons):
            const itemHardness = {
                low: 0, // low-grade adamantine doesn't exist
                standard: 10,
                high: 13,
            }[materialGrade];
            return damageHasAdamantine && itemHardness >= baseActorHardness
                ? Math.floor(baseActorHardness / 2)
                : baseActorHardness;
        })();

        // Include actor-hardness absorption in list of damage modifications
        const damageAbsorbedByActor =
            finalDamage > 0 ? Math.min(finalDamage - damageAbsorbedByShield, effectiveActorHardness) : 0;
        if (damageAbsorbedByActor > 0) {
            const typeLabel =
                effectiveActorHardness === baseActorHardness
                    ? "PF2E.Damage.Hardness.Full"
                    : "PF2E.Damage.Hardness.Half";
            result.applications.push({
                category: "reduction",
                type: _loc(typeLabel),
                adjustment: -1 * damageAbsorbedByActor,
            });
        }

        const damageResult = this.calculateHealthDelta({
            hp: hitPoints,
            sp: this.isOfType("character") ? this.attributes.hp.sp : null,
            delta: finalDamage - damageAbsorbedByShield - damageAbsorbedByActor,
        });

        // Test troop thresholds. If reached, print a message with remaining thresholds later
        const thresholds = this.isOfType("npc") ? this.system.attributes.hp.thresholds : null;
        const currentThreshold = thresholds?.findLast((t) => t.hp >= hitPoints.value);
        const newThreshold = thresholds?.findLast((t) => t.hp >= damageResult.updates["system.attributes.hp.value"]);
        const reachedThreshold =
            newThreshold && currentThreshold && currentThreshold.segments !== newThreshold.segments;

        // Save the pre-update state to calculate undo values
        const preUpdateSource = this.toObject();

        // Make updates
        if (blockingShield && shieldDamage > 0) {
            await blockingShield.update(
                { "system.hp.value": Math.max(blockingShield._source.system.hp.value - shieldDamage, 0) },
                { render: damageResult.totalApplied === 0 },
            );
        }

        const staminaMax = this.isOfType("character") ? (this.attributes.hp.sp?.max ?? 0) : 0;
        const instantDeath = ((): string | null => {
            if (damageResult.totalApplied <= 0 || damageResult.updates["system.attributes.hp.value"] !== 0) {
                return null;
            }
            return rollOptions.has("item:trait:death") &&
                !this.attributes.immunities.some((i) => i.type === "death-effects")
                ? "death-effect"
                : rollOptions.has("item:type:spell") && rollOptions.has("item:slug:disintegrate")
                  ? "fine-powder"
                  : this.isOfType("npc") && this.modeOfBeing === "undead"
                    ? "destroyed"
                    : damageResult.totalApplied >= (hitPoints.max + staminaMax) * 2
                      ? "massive-damage"
                      : null;
        })();

        // This gets a special visual effect
        const finePowder = instantDeath === "fine-powder";

        if (damageResult.totalApplied !== 0) {
            const updated = await this.update(fu.deepClone(damageResult.updates), {
                damageTaken: damageResult.totalApplied,
                finePowder,
            });
            const setting = game.settings.get(SYSTEM_ID, "automation.actorsDeadAtZero");
            const deadAtZero =
                (this.isOfType("npc") && ["npcsOnly", "both"].includes(setting)) ||
                (this.isOfType("character") && setting === "both" && !!instantDeath);
            if (
                updated?.isDead &&
                deadAtZero &&
                ((isDamage && !token.combatant?.isDefeated) ||
                    (damageResult.totalApplied < 0 && !!token.combatant?.isDefeated))
            ) {
                await token.combatant?.toggleDefeated({ overlayIcon: !finePowder });
                if (finePowder) await this.createEmbeddedDocuments("Item", [createDisintegrateEffect()]);
            }
        }

        // Apply persistent damage as conditions
        const originBypass = damage instanceof Roll ? damage.options.bypass : undefined;
        const persistentDamage = hitPoints.max
            ? result.persistent.map((instance) => {
                  const condition = game.pf2e.ConditionManager.getCondition("persistent-damage").toObject();
                  condition.system.persistent = {
                      formula: instance.head.expression,
                      damageType: instance.type,
                      dc: 15,
                      criticalHit: damage instanceof Roll ? damage.options.degreeOfSuccess === 3 : false,
                      // Persistent damage retains any resistance bypass of the damage that caused it. An unlimited
                      // maximum (`Infinity`) is stored as `null`
                      ignoredResistances: (originBypass?.resistance.ignore ?? []).map(({ type, max }) => ({
                          type,
                          max: Number.isFinite(max) ? max : null,
                      })),
                      ignoredImmunities: originBypass?.immunity.ignore ?? [],
                      downgradedImmunities: originBypass?.immunity.downgrade ?? [],
                  };
                  condition.system.traits = {
                      value: R.unique(
                          Array.from(rollOptions).map((o) => o.replace(/^origin:action:trait:/, "")),
                      ).filter((t): t is EffectTrait => t in CONFIG.PF2E.effectTraits),
                      otherTags: [],
                  };
                  return condition;
              })
            : [];
        const persistentCreated = (
            persistentDamage.length ? await this.createEmbeddedDocuments("Item", persistentDamage) : []
        ) as ConditionPF2e<this>[];

        const persistentDamages = game.i18n.getListFormatter({ style: "long", type: "conjunction" }).format(
            result.persistent.map((instance) => {
                const formula = instance.head.expression;
                const damageType = _loc(CONFIG.PF2E.damageRollFlavors[instance.type]);
                return instance.type === "bleed"
                    ? _loc(`${locPrefix}.PersistentEntry.bleed`, { formula, damageType })
                    : _loc(`${locPrefix}.PersistentEntry.default`, { formula, damageType });
            }),
        );
        const persistentOnly =
            persistentCreated.length > 0 && (!hitPoints.max || finalDamage - damageAbsorbedByActor === 0);

        // Send chat message
        const hpStatement = ((): string | null => {
            if (isHealing) {
                return hitPoints.value === hitPoints.max ? `${locPrefix}.AtFullHealth` : `${locPrefix}.HealedForN`;
            }
            if (!hitPoints.max || finalDamage - damageAbsorbedByActor === 0) {
                return persistentOnly ? `${locPrefix}.StartsTakingDamage` : `${locPrefix}.TakesNoDamage`;
            }
            return damageAbsorbedByShield > 0
                ? damageResult.totalApplied > 0
                    ? `${locPrefix}.DamagedForNShield`
                    : `${locPrefix}.ShieldAbsorbsAll`
                : `${locPrefix}.DamagedForN`;
        })();

        const updatedShield = this.isOfType("character", "npc") ? this.attributes.shield : null;
        const shieldStatement =
            isDamage && updatedShield && shieldDamage > 0
                ? updatedShield.broken
                    ? `${locPrefix}.ShieldDamagedForNBroken`
                    : updatedShield.destroyed
                      ? `${locPrefix}.ShieldDamagedForNDestroyed`
                      : `${locPrefix}.ShieldDamagedForN`
                : null;
        const thresholdStatement = reachedThreshold ? `${locPrefix}.TroopThresholdReached` : null;
        const statements = ((): string => {
            const deathMessage =
                instantDeath && `${locPrefix}.InstantDeath.${sluggify(instantDeath, { camel: "bactrian" })}`;
            const concatenated = [hpStatement, shieldStatement, thresholdStatement, deathMessage]
                .filter(R.isNonNull)
                .map((s) =>
                    _loc(s, {
                        actor: token.name.replace(/[<>]/g, ""),
                        persistentDamages: persistentDamages,
                        hpDamage: Math.abs(damageResult.totalApplied),
                        absorbedDamage: damageAbsorbedByShield,
                        shieldDamage,
                        segments: newThreshold?.segments,
                    }),
                )
                .join(" ");

            // In case "tokenSetsNameVisibility" is enabled, replace <actor> XML nodes with span elements indicating
            // where the damage recipient's name is in the message so that it may be obscured to players.
            const tempElem = document.createElement("div");
            tempElem.innerHTML = concatenated;
            TextEditorPF2e.convertXMLNode(tempElem, "actor", { whose: null, classes: ["target-name"] });

            return tempElem.innerHTML;
        })();

        const canUndoDamage = !!(damageResult.totalApplied || shieldDamage || persistentCreated.length);
        const content = await fa.handlebars.renderTemplate(
            `systems/${SYSTEM_ID}/templates/chat/damage/damage-taken.hbs`,
            {
                breakdown,
                statements,
                persistent: persistentOnly
                    ? []
                    : persistentCreated.map((p) => p.system.persistent?.damage.formula).filter(R.isDefined),
                iwr: {
                    applications: result.applications,
                    visibility: this.hasPlayerOwner ? "all" : "gm",
                },
                canUndoDamage,
            },
        );
        const flavor = await (async (): Promise<string | undefined> => {
            if (breakdown.length || notes.length) {
                return fa.handlebars.renderTemplate(
                    `systems/${SYSTEM_ID}/templates/chat/damage/damage-taken-flavor.hbs`,
                    { breakdown, notes: RollNotePF2e.notesToHTML(notes)?.outerHTML },
                );
            }
            return;
        })();

        const appliedDamage = canUndoDamage
            ? {
                  uuid: this.uuid,
                  isHealing: damageResult.totalApplied < 0,
                  shield: shieldDamage !== 0 ? { id: actorShield?.itemId ?? "", damage: shieldDamage } : null,
                  persistent: persistentCreated.map((c) => c.id),
                  updates: Object.entries(damageResult.updates)
                      .map(([path, newValue]) => {
                          const preUpdateValue = fu.getProperty(preUpdateSource, path);
                          if (typeof preUpdateValue === "number") {
                              const difference = preUpdateValue - newValue;
                              if (difference === 0) {
                                  // Ignore the update if there is no difference
                                  return [];
                              }
                              return { path, value: difference };
                          }
                          return [];
                      })
                      .flat(),
              }
            : null;

        await ChatMessagePF2e.create({
            speaker: ChatMessagePF2e.getSpeaker({ token }),
            flags: {
                [SYSTEM_ID]: {
                    appliedDamage,
                    context: {
                        type: "damage-taken",
                        domains: [domain],
                        options: Array.from(rollOptions),
                    },
                    origin: item?.getOriginData(),
                },
            },
            flavor,
            content,
            style: CONST.CHAT_MESSAGE_STYLES.OTHER,
            whisper:
                game.settings.get(SYSTEM_ID, "metagame_secretDamage") && !token.actor?.hasPlayerOwner
                    ? ChatMessagePF2e.getWhisperRecipients("GM").map((u) => u.id)
                    : [],
        });
        return this;
    }

    /** Revert applied actor damage based on the AppliedDamageFlag stored in a damage chat message */
    async undoDamage(appliedDamage: AppliedDamageFlag): Promise<void> {
        const { updates, shield, persistent } = appliedDamage;

        const actorUpdates: Record<string, number | Record<string, number | string>[]> = {};
        for (const update of updates) {
            const currentValue = fu.getProperty(this, update.path);
            if (typeof currentValue === "number") {
                actorUpdates[update.path] = currentValue + update.value;
            }
        }

        if (shield) {
            const item = this.inventory.get<ArmorPF2e<this>>(shield.id);
            if (item) {
                actorUpdates.items = [{ _id: shield.id, "system.hp.value": item.hitPoints.value + shield.damage }];
            }
        }

        const updateCount = Object.keys(actorUpdates).length;
        if (persistent.length) {
            await this.deleteEmbeddedDocuments("Item", persistent, { render: updateCount === 0 });
        }
        if (updateCount) {
            const hitPoints = this.hitPoints;
            const damageTaken =
                hitPoints && typeof actorUpdates["system.attributes.hp.value"] === "number"
                    ? hitPoints.value - actorUpdates["system.attributes.hp.value"]
                    : 0;
            this.update(actorUpdates, { damageTaken, damageUndo: true });
        }
    }

    /** Can a user loot this actor? Same as update modification permission but overridable by subclasses */
    isLootableBy(user: User): boolean {
        return this.canUserModify(user, "update");
    }

    /* -------------------------------------------- */
    /*  Moving/Cloning Operations                   */
    /* -------------------------------------------- */

    override exportToJSON(options: ToCompendiumOptions = {}): void {
        options.clearSource ??= false;
        super.exportToJSON(options);
    }

    /** Assess and pre-process this JSON data, ensuring it's importable and fully migrated */
    override async importFromJSON(json: string): Promise<this> {
        const processed = await preImportJSON(json);
        return processed ? super.importFromJSON(processed) : this;
    }

    /**
     * Moves an item to another actor's inventory.
     * @param targetActor Instance of actor to be receiving the item.
     * @param item        Instance of the item being transferred.
     * @param quantity    Number of items to move.
     * @param containerId Id of the container that will contain the item.
     * @return The target item, if the transfer is successful, or otherwise `null`.
     */
    async transferItemToActor(
        targetActor: ActorPF2e,
        item: ItemPF2e<ActorPF2e>,
        quantity: number,
        containerId?: string,
        newStack = false,
        isPurchase: boolean | null = null,
    ): Promise<PhysicalItemPF2e<ActorPF2e> | null> {
        // NOTE: This exists for backwards compatibility, but will be removed when the signature is refactored
        // It is up to the caller to realize if this is intended to be a purchase or not.
        isPurchase ??= this.isOfType("loot") && this.isMerchant;

        if (!item.isOfType("physical")) {
            throw ErrorPF2e("Only physical items (with quantities) can be transfered between actors");
        }
        const container = targetActor.inventory.get(containerId ?? "");
        if (container && !container?.isOfType("backpack")) {
            throw ErrorPF2e("containerId refers to a non-container");
        }

        // Loot transfers can be performed by non-owners when a GM is online */
        const gmMustTransfer = (source: ActorPF2e, target: ActorPF2e): boolean => {
            const bothAreOwned = source.isOwner && target.isOwner;
            const sourceIsOwnedOrLoot = source.isLootableBy(game.user);
            const targetIsOwnedOrLoot = target.isLootableBy(game.user);
            return !bothAreOwned && sourceIsOwnedOrLoot && targetIsOwnedOrLoot;
        };
        if (gmMustTransfer(this, targetActor)) {
            const source = { tokenId: this.token?.id, actorId: this.id, itemId: item.id };
            const target = { tokenId: targetActor.token?.id, actorId: targetActor.id };
            const mode = isPurchase ? "purchase" : "move";
            await new ItemTransfer({ source, target, quantity, containerId: container?.id, mode }).request();
            return null;
        }

        if (!this.canUserModify(game.user, "update")) {
            ui.notifications.error(_loc("PF2E.ErrorMessage.CantMoveItemSource"));
            return null;
        }
        if (!targetActor.canUserModify(game.user, "update")) {
            ui.notifications.error(_loc("PF2E.ErrorMessage.CantMoveItemDestination"));
            return null;
        }

        // Limit the amount of items transfered to how many are actually available.
        quantity = Math.min(quantity, item.quantity);

        // If this is a transaction, remove coins from the buyer and add to the seller
        if (isPurchase) {
            const itemValue = Coins.fromPrice(item.price, quantity);
            if (await targetActor.inventory.removeCoins(itemValue)) {
                await item.actor.inventory.addCoins(itemValue);
            } else {
                ui.notifications.warn(_loc("PF2E.loot.InsufficientFundsMessage", { buyer: targetActor.name }));
                return null;
            }
        }

        // Remove the item from the source if we are transferring all of it; otherwise, subtract the appropriate number.
        const newQuantity = item.quantity - quantity;
        const removeFromSource = newQuantity < 1;

        // Create update to start deleting/updating items on this actor
        const update = createActorGroupUpdate();
        if (removeFromSource) {
            update.itemDeletes.push(item.id);
        } else {
            update.itemUpdates.push({ _id: item.id, "system.quantity": newQuantity });
        }

        // Create the item transfer data, but also handle backpacks and add their items to the delete update
        const newItemData = item.toObject();
        newItemData._id = fu.randomID();
        newItemData.system.quantity = quantity;
        newItemData.system.equipped = getDefaultEquipStatus(item);
        const itemTransfer: AddItemParam = [newItemData];
        if (item.isOfType("backpack")) {
            const addBackpack = (container: ContainerPF2e, containerId: string) => {
                for (const item of container.contents) {
                    const source = item.toObject();
                    source._id = fu.randomID();
                    source.system.containerId = containerId;
                    itemTransfer.push(source);
                    update.itemDeletes.push(item.id);

                    if (item.isOfType("backpack")) addBackpack(item, source._id);
                }
            };
            addBackpack(item, newItemData._id);
        }

        // Delete the transferred items from this actor
        await applyActorGroupUpdate(this, update);

        // Perform the create/updates on the target actor
        const results = await targetActor.inventory.add(itemTransfer, {
            container,
            stack: itemTransfer.length < 2 && !newStack,
            keepId: true, // avoid breaking container id links
        });

        return results[0];
    }

    async addToInventory(
        itemSource: PhysicalItemSource,
        container?: ContainerPF2e<this>,
        newStack?: boolean,
    ): Promise<PhysicalItemPF2e<this> | null> {
        // Stack with an existing item if possible
        const containerId = container?.id ?? null;
        const stackItem = !newStack ? this.inventory.findStackableItem(itemSource, { containerId }) : null;
        if (!newStack && stackItem && stackItem.type !== "backpack") {
            const stackQuantity = stackItem.quantity + itemSource.system.quantity;
            await stackItem.update({ "system.quantity": stackQuantity });
            return stackItem;
        }

        // Otherwise create a new item
        const result = await ItemPF2e.create(itemSource, { parent: this });
        if (!result) return null;
        const movedItem = this.inventory.get(result.id);
        if (!movedItem) return null;
        await this.stowOrUnstow(movedItem, container);

        return movedItem;
    }

    /** Move an item into the inventory into or out of a container */
    async stowOrUnstow(item: PhysicalItemPF2e<this>, container?: ContainerPF2e<this>): Promise<void> {
        if (!container) {
            await item.update({
                "system.containerId": null,
                "system.equipped.carryType": "worn",
                "system.equipped.handsHeld": 0,
                "system.equipped.inSlot": false,
            });
        } else if (!isContainerCycle(item, container)) {
            const carryType = container.stowsItems ? "stowed" : "worn";
            await item.update({
                "system.containerId": container.id,
                "system.equipped.carryType": carryType,
                "system.equipped.handsHeld": 0,
                "system.equipped.inSlot": false,
            });
        }
    }

    /** Determine actor updates for applying damage/healing across temporary hit points, stamina, and then hit points */
    private calculateHealthDelta(args: {
        hp: { max: number; value: number; temp: number };
        sp?: Maybe<{ max: number; value: number }>;
        delta: number;
    }) {
        const updates: Record<string, number> = {};
        const { hp, sp, delta } = args;
        if (hp.max === 0) return { updates, totalApplied: 0 };

        const appliedToTemp = ((): number => {
            if (!hp.temp || delta <= 0) return 0;
            const applied = Math.min(hp.temp, delta);
            updates["system.attributes.hp.temp"] = Math.max(hp.temp - applied, 0);

            return applied;
        })();

        const appliedToSP = ((): number => {
            const staminaEnabled = !!sp && game.pf2e.settings.variants.stamina;
            if (!staminaEnabled || delta <= 0) return 0;
            const remaining = delta - appliedToTemp;
            const applied = Math.min(sp.value, remaining);
            updates["system.attributes.hp.sp.value"] = Math.max(sp.value - applied, 0);
            return applied;
        })();

        const appliedToHP = ((): number => {
            const remaining = delta - appliedToTemp - appliedToSP;
            updates["system.attributes.hp.value"] = Math.clamp(hp.value - remaining, 0, hp.max);
            return remaining;
        })();
        const totalApplied = appliedToTemp + appliedToSP + appliedToHP;

        return { updates, totalApplied };
    }

    /**
     * Retrieve all roll option from the requested domains. Micro-optimized in an excessively verbose for-loop.
     * @param domains The domains of discourse from which to pull options. Always includes the "all" domain.
     */
    getRollOptions(domains: string[] = []): string[] {
        const options: string[] = [];
        for (const domain of new Set(["all", ...domains])) {
            const optionsRecord = this.rollOptions[domain] ?? {};
            for (const option of Object.keys(optionsRecord)) {
                if (optionsRecord[option]) options.push(option);
            }
        }
        return options;
    }

    /** This allows @actor.level and such to work for macros and inline rolls */
    override getRollData(): RollDataPF2e {
        return { actor: this };
    }

    /* -------------------------------------------- */
    /* Conditions                                   */
    /* -------------------------------------------- */

    /** Gets an active condition on the actor or a list of conditions sorted by descending value. */
    getCondition(slugOrKey: ConditionKey, { all }: { all: true }): ConditionPF2e<this>[];
    getCondition(slugOrKey: ConditionKey, { all }: { all?: false }): ConditionPF2e<this> | null;
    getCondition(slugOrKey: ConditionKey): ConditionPF2e<this> | null;
    getCondition(
        slugOrKey: ConditionKey,
        { all }: { all?: boolean },
    ): ConditionPF2e<this>[] | ConditionPF2e<this> | null;
    getCondition(slugOrKey: ConditionKey, { all = false } = {}): ConditionPF2e<this>[] | ConditionPF2e<this> | null {
        const conditions = this.conditions.filter((c) => c.key === slugOrKey || c.slug === slugOrKey);

        if (all) {
            return conditions.sort((conditionA, conditionB) => {
                const [valueA, valueB] = [conditionA.value ?? 0, conditionB.value ?? 0] as const;
                return valueA > valueB ? -1 : valueA < valueB ? 1 : 0;
            });
        } else {
            return conditions.find((c) => c.active) ?? null;
        }
    }

    /**
     * Does this actor have any of the provided condition?
     * @param slugs Slug(s) of the queried condition(s)
     */
    hasCondition(...slugs: ConditionSlug[]): boolean {
        return slugs.some((s) => this.conditions.hasType(s));
    }

    /** Decrease the value of condition or remove it entirely */
    async decreaseCondition(
        conditionSlug: ConditionKey | ConditionPF2e<this>,
        { forceRemove }: { forceRemove: boolean } = { forceRemove: false },
    ): Promise<void> {
        // Find a valid matching condition if a slug was passed
        const condition = typeof conditionSlug === "string" ? this.getCondition(conditionSlug) : conditionSlug;
        if (!condition) return;

        // If this is persistent damage, remove all matching types, heal from all at once
        if (condition.slug === "persistent-damage") {
            const matching = this.conditions.stored.filter((c) => c.key === condition.key).map((c) => c.id);
            await this.deleteEmbeddedDocuments("Item", matching);
            return;
        }

        const currentValue = condition._source.system.value.value;
        const newValue = typeof currentValue === "number" ? Math.max(currentValue - 1, 0) : null;
        if (newValue !== null && !forceRemove) {
            await game.pf2e.ConditionManager.updateConditionValue(condition.id, this, newValue);
        } else {
            await this.deleteEmbeddedDocuments("Item", [condition.id]);
        }
    }

    /** Increase a valued condition, or create a new one if not present */
    async increaseCondition(
        conditionSlug: ConditionSlug | ConditionPF2e<this>,
        { max = Number.MAX_SAFE_INTEGER, value }: { max?: number; value?: number | null } = {},
    ): Promise<ConditionPF2e<this> | null> {
        // Persistent damage goes through a dialog instead
        if (conditionSlug === "persistent-damage") {
            new PersistentDamageEditor({ actor: this }).render({ force: true });
            return null;
        }

        // Resolves the condition. If the argument is a condition, return it. Otherwise find an existing one.
        // If value is defined, this is a condition being dragged, so prioritized unlocked
        const existing = (() => {
            if (typeof conditionSlug !== "string") return conditionSlug;

            const conditions = this.itemTypes.condition;
            return value
                ? conditions.find((c) => c.slug === conditionSlug && !c.isLocked)
                : conditions.find((c) => c.slug === conditionSlug && c.active);
        })();

        if (existing) {
            const newValue = (() => {
                const currentValue = existing._source.system.value.value;
                if (currentValue === null) return null;
                const addend = value ?? 1;
                return Math.clamp(currentValue + addend, 1, max);
            })();
            if (!newValue) return null;
            await game.pf2e.ConditionManager.updateConditionValue(existing.id, this, newValue);
            return existing;
        } else if (typeof conditionSlug === "string") {
            const conditionSource = game.pf2e.ConditionManager.getCondition(conditionSlug).toObject();
            const conditionValue =
                typeof conditionSource.system.value.value === "number" && max
                    ? Math.clamp(conditionSource.system.value.value, value ?? 1, max)
                    : null;
            conditionSource.system.value.value = conditionValue;
            const items = (await this.createEmbeddedDocuments("Item", [conditionSource])) as ConditionPF2e<this>[];

            return items.shift() ?? null;
        }
        return null;
    }

    /** Toggle a condition as present or absent. If a valued condition is toggled on, it will be set to a value of 1. */
    async toggleCondition(conditionSlug: ConditionSlug, options?: { active?: boolean }): Promise<boolean | void> {
        if (!setHasElement(CONDITION_SLUGS, conditionSlug)) {
            throw ErrorPF2e(`Unrecognized condition: ${conditionSlug}`);
        }

        const hasCondition = this.hasCondition(conditionSlug);
        const active = options?.active ?? !hasCondition;

        if (active && !hasCondition) {
            await this.increaseCondition(conditionSlug);
        } else if (active) {
            return true;
        } else if (!active && hasCondition) {
            await this.decreaseCondition(conditionSlug, { forceRemove: true });
            return false;
        }
    }

    /** Redirect to `toggleCondition` if possible. */
    override async toggleStatusEffect(
        statusId: string,
        options?: { active?: boolean; overlay?: boolean },
    ): Promise<boolean | void | ActiveEffect<this>> {
        return setHasElement(CONDITION_SLUGS, statusId)
            ? this.toggleCondition(statusId, options)
            : super.toggleStatusEffect(statusId, options);
    }

    /** Always announce HP changes for player-owned actors as floaty text (via `damageTaken` option) */
    #prepareDamageBroadcast(changed: DeepPartial<this["_source"]>, options: ActorUpdateCallbackOptions): void {
        const currentHP = this._source.system.attributes?.hp?.value;
        const updatedHP = changed.system?.attributes?.hp?.value ?? currentHP;
        if (
            !options.damageTaken &&
            this.hasPlayerOwner &&
            currentHP &&
            typeof updatedHP === "number" &&
            updatedHP !== currentHP
        ) {
            const damageTaken = -1 * (updatedHP - currentHP);
            const currentLevel = this._source.system.details.level?.value;
            const updatedLevel = changed.system?.details?.level?.value ?? currentLevel;
            if (damageTaken && currentLevel === updatedLevel) options.damageTaken = damageTaken;
        }
    }

    /* -------------------------------------------- */
    /*  Event Handlers                              */
    /* -------------------------------------------- */

    protected override async _preUpdate(
        changed: DeepPartial<this["_source"]>,
        options: ActorUpdateCallbackOptions,
        user: fd.BaseUser,
    ): Promise<boolean | void> {
        const result = await super._preUpdate(changed, options, user);
        if (result === false) return false;

        // Troop token flags should only ever be actual tokens, not prototype tokens
        // This prevents them from being copied in from the Assign Token button
        if (changed.prototypeToken?.flags?.[SYSTEM_ID] && "troop" in changed.prototypeToken.flags[SYSTEM_ID]) {
            delete changed.prototypeToken.flags[SYSTEM_ID].troop;
        }

        const isFullReplace = !((options.diff ?? true) && (options.recursive ?? true));
        if (isFullReplace) return result;

        this.#prepareDamageBroadcast(changed, options);
        return result;
    }

    /** Store certain data to be checked in _onUpdateDescendantDocuments */
    protected override _preUpdateDescendantDocuments(
        parent: Document,
        collection: string,
        changes: Record<string, unknown>[],
        options: DatabaseUpdateOperation<Document> & { previous?: object },
        userId: string,
    ): void {
        super._preUpdateDescendantDocuments(parent, collection, changes, options, userId);
        if (parent === this && collection === "items") {
            options.previous = { maxHitPoints: this.hitPoints?.max };
        }
    }

    /** Overriden to handle max hp updates when certain items changes. */
    protected override _onUpdateDescendantDocuments(
        parent: Document,
        collection: string,
        documents: Document<Document>[],
        changes: Record<string, unknown>[],
        options: DatabaseUpdateOperation<Document> & { previous?: { maxHitPoints?: number } },
        userId: string,
    ): void {
        super._onUpdateDescendantDocuments(parent, collection, documents, changes, options, userId);
        if (this !== parent || collection !== "items" || game.user.id !== userId) return;

        // Ensure the items being updated are all permanent character building options.
        // These updates should not occur due to temporary changes from something like drained
        const items = documents.filter((d): d is ItemPF2e<this> => d instanceof ItemPF2e);
        if (
            this?.isOfType("character") &&
            items.every((d) => d.isOfType("ancestry", "background", "class", "feat", "heritage"))
        ) {
            const previousHitPoints = options.previous?.maxHitPoints;
            const hpMaxDifference = typeof previousHitPoints === "number" ? this.hitPoints.max - previousHitPoints : 0;
            if (hpMaxDifference !== 0) {
                const newHitPoints = this._source.system.attributes.hp.value + hpMaxDifference;
                this.update({ "system.attributes.hp.value": newHitPoints }, { allowHPOverage: true });
            }
        }

        // Check through changes for any containerId updates.
        // If items have been moved into backpacks, and the quantity exceeds 1, it splits it
        const containersToCheck: string[] = [];
        for (const change of changes) {
            if (!R.isPlainObject(change)) continue;
            const expanded = fu.expandObject(change);
            if (R.isPlainObject(expanded.system) && expanded.system.containerId) {
                containersToCheck.push(String(expanded.system.containerId));
            }
        }
        const updates = createActorGroupUpdate();
        for (const containerId of R.unique(containersToCheck)) {
            const container = this.items.get(containerId);
            if (container?.isOfType("backpack") && container.system.quantity > 1 && container.contents.size > 0) {
                const clone = container.toObject(true);
                clone._id = null;
                clone.system.quantity = container.system.quantity - 1;
                updates.itemCreates.push(clone);
                updates.itemUpdates.push({ _id: container.id, "system.quantity": 1 });
            }
        }
        applyActorGroupUpdate(this, updates); // no-ops if empty
    }

    protected override _onUpdate(
        changed: DeepPartial<this["_source"]>,
        options: ActorUpdateCallbackOptions,
        userId: string,
    ): void {
        super._onUpdate(changed, options, userId);
        const hideFromUser =
            !this.hasPlayerOwner && !game.user.isGM && game.settings.get(SYSTEM_ID, "metagame_secretDamage");
        if (options.damageTaken && !hideFromUser) {
            const tokens = this.getActiveTokens();
            for (const token of tokens) {
                token.showFloatyText(-1 * options.damageTaken);
            }
        }

        // If alliance has changed, reprepare token data to update the color of bounding boxes
        if (canvas.ready && changed.system?.details && "alliance" in changed.system.details) {
            for (const token of this.getActiveTokens(true, true)) {
                token.reset();
            }
        }

        // Recalculate encounter metrics if this actor's level, adjustment, or alliance changed
        const detailsChanged = changed.system?.details ?? {};
        const attributesChanged = changed.system?.attributes ?? {};
        if (
            game.combats.size > 0 &&
            ("level" in detailsChanged || "alliance" in detailsChanged || "adjustment" in attributesChanged)
        ) {
            const encounters = game.combats.filter((c) => c.combatants.some((combatant) => combatant.actor === this));
            for (const encounter of encounters) {
                encounter.metrics = encounter.analyze();
            }
            if (encounters.length > 0) ui.combat.render({ parts: ["metrics"] });
        }

        // Remove the death overlay if present upon hit points being increased
        // Skip if this is a damage-taken operation though, since that already handles this
        if (!options.damageTaken || options.damageTaken < 0) {
            const currentHP = this.hitPoints?.value ?? 0;
            const hpChange = Number(changed.system?.attributes?.hp?.value) || 0;
            if (currentHP > 0 && hpChange > 0 && this.isDead && game.user.id === userId) {
                const combatant = this.combatant;
                if (combatant) {
                    combatant.toggleDefeated({ to: false });
                } else {
                    this.toggleStatusEffect("dead");
                }
            }
        }
    }

    /** Unregister all effects possessed by this actor */
    protected override _onDelete(options: DatabaseDeleteCallbackOptions, userId: string): void {
        for (const effect of this.itemTypes.effect) {
            game.pf2e.effectTracker.unregister(effect);
        }
        super._onDelete(options, userId);
    }
}

interface ActorPF2e<TParent extends TokenDocumentPF2e | null = TokenDocumentPF2e | null> extends Actor<TParent> {
    flags: ActorFlagsPF2e;
    readonly _source: ActorSourcePF2e;
    readonly effects: foundry.abstract.EmbeddedCollection<ActiveEffectPF2e<this>>;
    readonly items: foundry.abstract.EmbeddedCollection<ItemPF2e<this>>;
    system: ActorSystemData;

    prototypeToken: PrototypeTokenPF2e<this>;

    get sheet(): ActorSheetPF2e<ActorPF2e>;

    get itemTypes(): EmbeddedItemInstances<this>;

    update(
        data: Record<string, unknown>,
        operation?: Partial<ActorUpdateOperation<TParent>>,
    ): Promise<this | undefined>;

    getActiveTokens(linked: boolean | undefined, document: true): TokenDocumentPF2e<ScenePF2e>[];
    getActiveTokens(linked?: boolean | undefined, document?: false): TokenPF2e<TokenDocumentPF2e<ScenePF2e>>[];
    getActiveTokens(
        linked?: boolean,
        document?: boolean,
    ): TokenDocumentPF2e<ScenePF2e>[] | TokenPF2e<TokenDocumentPF2e<ScenePF2e>>[];

    /** See implementation in class */
    createEmbeddedDocuments(
        embeddedName: "ActiveEffect",
        data: PreCreate<foundry.documents.ActiveEffectSource>[],
        operation?: Partial<DatabaseCreateOperation<this>>,
    ): Promise<ActiveEffectPF2e<this>[]>;
    createEmbeddedDocuments(
        embeddedName: "Item",
        data: PreCreate<ItemSourcePF2e>[],
        operation?: Partial<DatabaseCreateOperation<this>>,
    ): Promise<ItemPF2e<this>[]>;
    createEmbeddedDocuments(
        embeddedName: "ActiveEffect" | "Item",
        data: PreCreate<foundry.documents.ActiveEffectSource>[] | PreCreate<ItemSourcePF2e>[],
        operation?: Partial<DatabaseCreateOperation<this>>,
    ): Promise<ActiveEffectPF2e<this>[] | ItemPF2e<this>[]>;

    /** See implementation in class */
    updateEmbeddedDocuments(
        embeddedName: "ActiveEffect",
        updateData: EmbeddedDocumentUpdateData[],
        operation?: Partial<DatabaseUpdateOperation<this>>,
    ): Promise<ActiveEffectPF2e<this>[]>;
    updateEmbeddedDocuments(
        embeddedName: "Item",
        updateData: EmbeddedDocumentUpdateData[],
        operation?: Partial<EmbeddedItemUpdateOperation<this>>,
    ): Promise<ItemPF2e<this>[]>;
    updateEmbeddedDocuments(
        embeddedName: "ActiveEffect" | "Item",
        updateData: EmbeddedDocumentUpdateData[],
        operation?: Partial<DatabaseUpdateOperation<this>>,
    ): Promise<ActiveEffectPF2e<this>[] | ItemPF2e<this>[]>;

    /** Added as debounced method */
    checkAreaEffects(): void;
}

interface HitPointsSummary {
    value: number;
    max: number;
    temp: number;
    unrecoverable: number;
    negativeHealing: boolean;
}

interface ActorUpdateOperation<TParent extends TokenDocumentPF2e | null> extends DatabaseUpdateOperation<TParent> {
    damageTaken?: number;
    finePowder?: boolean;
    damageUndo?: boolean;
    previous?: { maxHitPoints?: number };
}

interface ActorUpdateCallbackOptions extends Omit<
    ActorUpdateOperation<null>,
    "action" | "pack" | "parent" | "restoreDelta" | "noHook" | "updates"
> {}

interface EmbeddedItemUpdateOperation<TParent extends ActorPF2e> extends DatabaseUpdateOperation<TParent> {
    checkHP?: boolean;
}

interface RechargeOptions {
    /** How much time elapsed as a delta operation */
    duration: "turn" | "round" | "day";
    commit?: boolean;
}

/** A `Proxy` to to get Foundry to construct `ActorPF2e` subclasses */
const ActorProxyPF2e = new Proxy(ActorPF2e, {
    construct(
        _target,
        args: [source: PreCreate<ActorSourcePF2e>, context?: DocumentConstructionContext<ActorPF2e["parent"]>],
    ) {
        const type = args[0]?.type;
        const ActorClass: typeof ActorPF2e =
            (type as string | undefined) === "base" ? ActorPF2e : CONFIG.PF2E.Actor.documentClasses[type];
        if (!ActorClass) {
            throw ErrorPF2e(`Actor type ${type} does not exist, and actor module subtypes are not supported`);
        }
        return new ActorClass(...args);
    },
});

export { ActorPF2e, ActorProxyPF2e };
export type { ActorUpdateCallbackOptions, ActorUpdateOperation, HitPointsSummary };
