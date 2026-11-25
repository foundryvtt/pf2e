import { ActorPF2e } from "@actor";
import { SingleCheckAction, SingleCheckActionVariant, SingleCheckActionVariantData } from "@actor/actions/index.ts";
import { Modifier } from "@actor/modifiers.ts";
import { ItemPF2e, WeaponPF2e } from "@item";
import { extractModifierAdjustments } from "@module/rules/helpers.ts";
import { CheckContextData, CheckContextOptions, CheckMacroContext } from "@system/action-macros/types.ts";
import { ActionMacroHelpers, SkillActionOptions } from "../index.ts";

function tripCheckContext<ItemType extends ItemPF2e<ActorPF2e>>(
    opts: CheckContextOptions<ItemType>,
    data: CheckContextData<ItemType>,
): CheckMacroContext<ItemType> | undefined {
    // weapon
    const item = ActionMacroHelpers.getBestEquippedItemForAction(opts.actor, ["trip", "ranged-trip"], data.slug);

    // context
    const context = ActionMacroHelpers.defaultCheckContext(opts, {
        item: data.item,
        modifiers: data.modifiers,
        rollOptions: data.rollOptions,
        slug: data.slug,
    });

    // modifiers
    if (item && context) {
        const modifiers = context.modifiers?.length ? [...context.modifiers] : [];
        if (item.traits.has("trip") || item.traits.has("ranged-trip")) {
            const modifier = ActionMacroHelpers.getWeaponPotencyModifier(item, data.slug);
            if (modifier) {
                modifiers.push(modifier);
            }
        }
        if (item.traits.has("ranged-trip")) {
            modifiers.push(
                new Modifier({
                    slug: "ranged-trip",
                    adjustments: extractModifierAdjustments(
                        opts.actor.synthetics.modifierAdjustments,
                        context.rollOptions,
                        "ranged-trip",
                    ),
                    type: "circumstance",
                    label: CONFIG.PF2E.weaponTraits["ranged-trip"],
                    modifier: -2,
                }),
            );
        }
        context.modifiers = modifiers;
    }

    return context;
}

function trip(options: SkillActionOptions): void {
    const slug = options?.skill ?? "athletics";
    const modifiers = options?.modifiers;
    const rollOptions = ["action:trip", "inflicts:prone"];
    ActionMacroHelpers.simpleRollActionCheck<WeaponPF2e<ActorPF2e>>({
        actors: options.actors,
        actionGlyph: options.glyph ?? "A",
        title: "PF2E.Actions.Trip.Title",
        checkContext: (opts) => tripCheckContext(opts, { modifiers, rollOptions, slug }),
        traits: ["attack"],
        event: options.event,
        callback: options.callback,
        difficultyClass: options.difficultyClass ?? "reflex",
        extraNotes: (selector: string) => [
            ActionMacroHelpers.note(selector, "PF2E.Actions.Trip", "criticalSuccess"),
            ActionMacroHelpers.note(selector, "PF2E.Actions.Trip", "success"),
            ActionMacroHelpers.note(selector, "PF2E.Actions.Trip", "criticalFailure"),
        ],
    }).catch((error: Error) => {
        ui.notifications.error(error.message);
        throw error;
    });
}

class TripActionVariant extends SingleCheckActionVariant {
    protected override checkContext<ItemType extends ItemPF2e<ActorPF2e>>(
        opts: CheckContextOptions<ItemType>,
        data: CheckContextData<ItemType>,
    ): CheckMacroContext<ItemType> | undefined {
        return tripCheckContext(opts, data);
    }

    protected override getWeapon(actor: ActorPF2e, statistic: string): WeaponPF2e<ActorPF2e> | null {
        return ActionMacroHelpers.getManeuverWeapon(actor, ["trip", "ranged-trip"], statistic);
    }
}

class TripAction extends SingleCheckAction {
    constructor() {
        super({
            cost: 1,
            description: "PF2E.Actions.Trip.Description",
            difficultyClass: "reflex",
            img: "icons/skills/melee/unarmed-punch-fist-white.webp",
            name: "PF2E.Actions.Trip.Title",
            notes: [
                { outcome: ["criticalSuccess"], text: "PF2E.Actions.Trip.Notes.criticalSuccess" },
                { outcome: ["success"], text: "PF2E.Actions.Trip.Notes.success" },
                { outcome: ["criticalFailure"], text: "PF2E.Actions.Trip.Notes.criticalFailure" },
            ],
            rollOptions: ["inflicts:prone"],
            section: "skill",
            slug: "trip",
            statistic: "athletics",
            traits: ["attack"],
        });
    }

    protected override toActionVariant(data?: SingleCheckActionVariantData): TripActionVariant {
        return new TripActionVariant(this, data);
    }
}

const action = new TripAction();

export { action, trip as legacy };
