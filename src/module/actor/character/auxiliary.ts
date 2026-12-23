import { EffectPF2e, WeaponPF2e } from "@item";
import type { ModularConfig } from "@item/base/data/system.ts";
import type { ItemCarryType } from "@item/physical/index.ts";
import { ChatMessagePF2e } from "@module/chat-message/document.ts";
import type { ZeroToThree, ZeroToTwo } from "@module/data.ts";
import type { RuleElementSource } from "@module/rules/index.ts";
import { SheetOptions } from "@module/sheet/helpers.ts";
import { getActionGlyph, localizeList, sluggify } from "@util";
import { traitSlugToObject } from "@util/tags.ts";
import * as R from "remeda";
import { CharacterPF2e } from "./document.ts";
import { ChoiceSetSource } from "@module/rules/rule-element/choice-set/data.ts";

interface AuxiliaryInteractParams {
    weapon: WeaponPF2e<CharacterPF2e>;
    action: "interact";
    annotation: "combination" | "draw" | "grip" | "modular" | "pick-up" | "retrieve" | "sheathe" | "boost";
    hands?: ZeroToTwo;
}

interface AuxiliaryWeaponParryParams {
    weapon: WeaponPF2e<CharacterPF2e>;
    action: "parry";
    annotation?: never;
    hands?: never;
}

interface AuxiliaryShieldParams {
    weapon: WeaponPF2e<CharacterPF2e>;
    action: "end-cover" | "raise-a-shield" | "take-cover";
    annotation?: "tower-shield";
    hands?: never;
}

interface AuxiliaryReleaseParams {
    weapon: WeaponPF2e<CharacterPF2e>;
    action: "release";
    annotation: "grip" | "drop";
    hands: 0 | 1;
}

type AuxiliaryActionParams =
    | AuxiliaryInteractParams
    | AuxiliaryWeaponParryParams
    | AuxiliaryShieldParams
    | AuxiliaryReleaseParams;
type AuxiliaryActionType = AuxiliaryActionParams["action"];
type AuxiliaryActionPurpose = AuxiliaryActionParams["annotation"];

/** Create an "auxiliary" action, an Interact or Release action using a weapon */
class WeaponAuxiliaryAction {
    readonly weapon: WeaponPF2e<CharacterPF2e>;
    readonly action: AuxiliaryActionType;
    readonly actions: ZeroToThree;
    readonly carryType: ItemCarryType | null;
    readonly hands: ZeroToTwo | null;
    readonly annotation: NonNullable<AuxiliaryActionPurpose> | null;
    /** A "full purpose" reflects the options to draw, sheathe, etc. a weapon */
    readonly fullAnnotation: string | null;

    constructor({ weapon, action, annotation, hands }: AuxiliaryActionParams) {
        this.weapon = weapon;
        this.action = action;
        this.annotation = annotation ?? null;
        this.hands = hands ?? null;

        type ActionCostCarryTypePurpose = [ZeroToThree, ItemCarryType | null, string | null];
        const [actions, carryType, fullPurpose] = ((): ActionCostCarryTypePurpose => {
            switch (annotation) {
                case "draw":
                    return [1, "held", `${annotation}${hands}H`];
                case "pick-up":
                    return [1, "held", `${annotation}${hands}H`];
                case "retrieve": {
                    const { container } = weapon;
                    if (container?.isHeld) return [1, "held", `${annotation}${hands}H`];
                    const usage = container?.system.usage;
                    const actionCost = usage?.type === "held" || usage?.where === "backpack" ? 2 : 1;
                    return [actionCost, "held", `${annotation}${hands}H`];
                }
                case "grip":
                    return [action === "interact" ? 1 : 0, "held", annotation];
                case "sheathe":
                    return [1, "worn", annotation];
                case "combination":
                    return [1, null, annotation];
                case "modular":
                    return [1, null, annotation];
                case "drop":
                    return [0, "dropped", annotation];
                case "boost":
                    return [1, null, annotation];
                case "tower-shield": {
                    const cost = this.action === "take-cover" ? 1 : 0;
                    return [cost, null, null];
                }
                default:
                    return [1, null, null];
            }
        })();

        this.actions = actions;
        this.carryType = carryType;
        this.fullAnnotation = fullPurpose;
    }

    get actor(): CharacterPF2e {
        return this.weapon.parent;
    }

    get label(): string {
        const actionKey = sluggify(this.action, { camel: "bactrian" });
        const purposeKey = this.fullAnnotation ? sluggify(this.fullAnnotation, { camel: "bactrian" }) : null;
        return purposeKey
            ? _loc(`PF2E.Actions.${actionKey}.${purposeKey}.Title`)
            : _loc(`PF2E.Actions.${actionKey}.ShortTitle`);
    }

    get glyph(): string {
        return getActionGlyph(this.actions);
    }

    get options(): SheetOptions | null {
        const traits = this.weapon.system.traits;
        if (this.annotation === "combination") {
            const toggle = traits.toggles.combination;
            if (!toggle) return null;
            return R.mapToObj(toggle.options, (value) => [
                value,
                {
                    value,
                    label: _loc(
                        value === "melee" ? "PF2E.Item.Weapon.MeleeUsage.Label" : "PF2E.Item.Weapon.RangedUsage.Label",
                    ),
                    selected: value === toggle.selected,
                },
            ]);
        }
        if (this.annotation === "modular") {
            const toggles = traits.toggles.modular;
            if (!toggles) return null;
            const options = toggles.options.map((config, idx) => {
                const label = this.#getModularConfigLabel(config);
                return { value: String(idx), label, selected: idx === toggles.selected };
            });

            return R.mapToObj(options, (e) => [e.value, e]);
        }
        return null;
    }

    #getModularConfigLabel(config: ModularConfig) {
        const parts: string[] = [];
        if (config.damageType) parts.push(_loc(CONFIG.PF2E.damageTypes[config.damageType]));
        parts.push(
            ...config.traits
                .map((t) => _loc(CONFIG.PF2E.weaponTraits[t]))
                .sort((a, b) => a.localeCompare(b, game.i18n.lang)),
        );
        return localizeList(parts, { conjunction: "and", sort: false });
    }

    /**
     * Execute an auxiliary action.
     * [options.selection] A choice of some kind: modular trait toggle or combination weapon mode
     */
    async execute({ selection = null }: { selection?: string | null } = {}): Promise<void> {
        const { actor, weapon } = this;
        const COVER_UUID = `Compendium.${SYSTEM_ID}.other-effects.Item.I9lfZUiCwMiGogVi`;

        if (this.annotation === "grip" && weapon.rule) {
            // Synthetic strikes (from a Strike rule element) aren't real items, so their grip can't be
            // changed via carry type. Persist the change to the rule element instead
            await weapon.rule.toggleGrip(this.hands === 2 ? 2 : 1);
        } else if (this.carryType) {
            await actor.changeCarryType(this.weapon, { carryType: this.carryType, handsHeld: this.hands ?? 0 });
        } else if (this.annotation === "combination" && (selection === "melee" || selection === "ranged")) {
            const updated = await weapon.system.traits.toggles.update({
                trait: "combination",
                selected: selection,
            });
            if (!updated) return;
        } else if (selection && this.annotation === "modular" && selection) {
            const updated = await weapon.system.traits.toggles.update({
                trait: "modular",
                selected: Number(selection),
            });
            if (!updated) return;
        } else if (this.annotation === "boost") {
            const isBoosted = actor.itemTypes.effect.some(
                (e) => e.slug === "effect-boost" && e.flags[SYSTEM_ID].grantedBy?.id === weapon.id,
            );
            // No op if the weapon is already boosted
            if (isBoosted) return;
            const effect = await fromUuid(`Compendium.${SYSTEM_ID}.equipment-effects.Item.YVm3rVSAYxoSrOvb`);
            if (effect instanceof EffectPF2e) {
                const data = { ...effect.toObject(), _id: null };
                data.flags[SYSTEM_ID] = { grantedBy: { id: weapon.id, onDelete: "cascade" } };
                // Change rule to affect the specific weapon.
                (data.system.rules[0] as ChoiceSetSource).selection = weapon.id;
                data.system.description.value += `\n@UUID[Actor.${actor.id}.Item.${weapon.id}]{${weapon.name}}`;
                await actor.createEmbeddedDocuments("Item", [data]);
            }
        } else if (this.action === "raise-a-shield") {
            // Apply Effect: Raise a Shield
            const alreadyRaised = actor.itemTypes.effect.some((e) => e.slug === "raise-a-shield");
            if (alreadyRaised) return;
            const effect = await fromUuid(`Compendium.${SYSTEM_ID}.equipment-effects.Item.2YgXoHvJfrDHucMr`);
            if (effect instanceof EffectPF2e) {
                await actor.createEmbeddedDocuments("Item", [{ ...effect.toObject(), _id: null }]);
            }
        } else if (this.action === "take-cover") {
            // Apply Effect: Cover with a greater-cover selection
            const effect = await fromUuid(COVER_UUID);
            if (effect instanceof EffectPF2e) {
                const data = { ...effect.toObject(), _id: null };
                data.system.traits.otherTags.push("tower-shield");
                data.system.duration = { expiry: "turn-start", unit: "rounds", value: 1, sustained: false };
                type ChoiceSetSource = RuleElementSource & { selection?: unknown };
                const rule = data.system.rules.find((r): r is ChoiceSetSource => r.key === "ChoiceSet");
                if (rule) rule.selection = { bonus: 4, level: "greater" };
                await actor.createEmbeddedDocuments("Item", [data]);
            }
        } else if (this.action === "end-cover") {
            await actor.itemTypes.effect.find((e) => e.sourceId === COVER_UUID)?.delete();
        } else if (this.action === "parry") {
            // Apply Effect: Parry
            const alreadyParrying = actor.itemTypes.effect.some((e) => e.slug === "parry");
            if (alreadyParrying) return;
            const effect = await fromUuid(`Compendium.${SYSTEM_ID}.equipment-effects.Item.fRlvmul3LbLo2xvR`);
            if (effect instanceof EffectPF2e) {
                await actor.createEmbeddedDocuments("Item", [{ ...effect.toObject(), _id: null }]);
            }
        }

        if (!game.combat) return; // Only send out messages if in encounter mode

        const templates = {
            flavor: `./systems/${SYSTEM_ID}/templates/chat/action/flavor.hbs`,
            content: `./systems/${SYSTEM_ID}/templates/chat/action/content.hbs`,
        };

        const actionKey = sluggify(this.action, { camel: "bactrian" });
        const annotationKey = this.annotation ? sluggify(this.annotation, { camel: "bactrian" }) : null;
        const fullAnnotationKey = this.fullAnnotation ? sluggify(this.fullAnnotation, { camel: "bactrian" }) : null;
        const flavorAction = {
            title: `PF2E.Actions.${actionKey}.Title`,
            subtitle: fullAnnotationKey ? `PF2E.Actions.${actionKey}.${fullAnnotationKey}.Title` : null,
            glyph: this.glyph,
        };

        const [traits, message] = ["raise-a-shield", "parry"].includes(this.action)
            ? [[], `PF2E.Actions.${actionKey}.Content`]
            : ["take-cover", "end-cover"].includes(this.action)
              ? [[], `PF2E.Actions.${actionKey}.${annotationKey}.Description`]
              : [
                    [traitSlugToObject("manipulate", CONFIG.PF2E.actionTraits)],
                    `PF2E.Actions.${actionKey}.${fullAnnotationKey}.Description`,
                ];

        const flavor = await fa.handlebars.renderTemplate(templates.flavor, { action: flavorAction, traits });

        const modularConfig = weapon.system.traits.toggles.modular?.config;
        const content = await fa.handlebars.renderTemplate(templates.content, {
            imgPath: weapon.img,
            message: _loc(message, {
                actor: actor.name,
                weapon: weapon.name,
                shield: weapon.shield?.name ?? weapon.name,
                modularConfig: modularConfig ? this.#getModularConfigLabel(modularConfig) : null,
                combinationUsage:
                    this.annotation === "combination" && (selection === "melee" || selection === "ranged")
                        ? _loc(
                              selection === "melee"
                                  ? "PF2E.Item.Weapon.MeleeUsage.Label"
                                  : "PF2E.Item.Weapon.RangedUsage.Label",
                          )
                        : null,
            }),
        });

        const token = actor.getActiveTokens(false, true).shift();

        await ChatMessagePF2e.create({
            content,
            speaker: ChatMessagePF2e.getSpeaker({ actor, token }),
            flavor,
            style: CONST.CHAT_MESSAGE_STYLES.EMOTE,
        });
    }
}

export { WeaponAuxiliaryAction };
