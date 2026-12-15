import { CharacterPF2e, NPCPF2e, type ActorPF2e } from "@actor";
import {
    ActionCheckPreview,
    SingleCheckAction,
    SingleCheckActionVariant,
    SingleCheckActionVariantData,
} from "@actor/actions/index.ts";
import type { StrikeData } from "@actor/data/base.ts";
import { StatisticModifier } from "@actor/modifiers.ts";
import type { ItemPF2e } from "@item";
import type { CheckContextData, CheckContextOptions, CheckMacroContext } from "@system/action-macros/types.ts";
import type { Statistic } from "@system/statistic/index.ts";
import { CheckContextError } from "../helpers.ts";
import { ActionMacroHelpers, SkillActionOptions } from "../index.ts";

interface EscapeCandidate {
    rollOptions: string[];
    statistic: Statistic | StrikeData;
    /** The check modifier with the action's roll options and modifiers applied */
    total: number;
}

function unarmedStrikeWithHighestModifier<ItemType extends ItemPF2e<ActorPF2e>>(
    opts: CheckContextOptions<ItemType>,
    data: CheckContextData<ItemType>,
): EscapeCandidate | null {
    const actor = opts.actor;
    const actionOptions = opts.buildContext({
        actor,
        rollOptions: ["action:escape:unarmed", ...data.rollOptions],
        target: opts.target,
    }).rollOptions;
    const strikes = (() => {
        if (actor instanceof CharacterPF2e) {
            return actor.system.actions.filter((strike) =>
                strike.weaponTraits.map((trait) => trait.name).includes("unarmed"),
            );
        } else if (actor instanceof NPCPF2e) {
            return actor.system.actions.filter((strike) => strike.item.category === "unarmed");
        }
        return [] as StrikeData[];
    })();
    return strikes
        .map((strike): EscapeCandidate => {
            const domains = "domains" in strike ? strike.domains : [];
            const rollOptions = [...actionOptions, ...actor.getRollOptions(domains)];
            const modifiers = (strike.modifiers ?? []).concat(data.modifiers ?? []);
            const statistic = new StatisticModifier("unarmed", modifiers, rollOptions) as StrikeData;
            if ("domains" in strike) statistic.domains = domains;
            return { rollOptions, statistic, total: statistic.totalModifier };
        })
        .reduce(
            (highest: EscapeCandidate | null, current) =>
                current.total > (highest?.total ?? -Infinity) ? current : highest,
            null,
        );
}

function escapeCheckContext<ItemType extends ItemPF2e<ActorPF2e>>(
    opts: CheckContextOptions<ItemType>,
    data: CheckContextData<ItemType>,
): CheckMacroContext<ItemType> | undefined {
    // find all unarmed strikes and pick the one with the highest modifier
    const unarmed = data.slug && data.slug !== "unarmed" ? null : unarmedStrikeWithHighestModifier(opts, data);

    // filter out any unarmed variants, as those are handled above
    const candidates = data.slug ? [data.slug] : ["acrobatics", "athletics"];
    const alternatives = candidates
        .filter((slug) => slug !== "unarmed")
        .map((slug) => opts.actor.getStatistic(slug))
        .filter((statistic): statistic is Statistic => !!statistic)
        .map((statistic): EscapeCandidate => {
            const rollOptions = opts.buildContext({
                actor: opts.actor,
                rollOptions: [`action:escape:${statistic.slug}`, ...data.rollOptions],
                target: opts.target,
            }).rollOptions;
            const total = statistic.clone({ modifiers: data.modifiers, rollOptions }).check.mod;
            return { rollOptions, statistic, total };
        });

    // find the highest modifier of unarmed, acrobatics, and athletics
    const highest = alternatives.reduce(
        (highest, current) => (!highest || current.total > highest.total ? current : highest),
        unarmed,
    );

    if (highest) {
        const { checkType, stat: slug, subtitle } = ActionMacroHelpers.resolveStat(highest.statistic.slug, opts.actor);
        return {
            modifiers: data.modifiers,
            rollOptions: highest.rollOptions,
            slug,
            statistic: highest.statistic,
            subtitle,
            type: checkType,
        };
    }
    throw new CheckContextError("No applicable statistic to roll for Escape check.", opts.actor, "null");
}

function escape(options: SkillActionOptions): void {
    const slug = options?.skill ?? "";
    const modifiers = options?.modifiers;
    const rollOptions = ["action:escape"];
    ActionMacroHelpers.simpleRollActionCheck({
        actors: options.actors,
        checkContext: (opts) => escapeCheckContext(opts, { modifiers, rollOptions, slug }),
        actionGlyph: options.glyph ?? "A",
        title: "PF2E.Actions.Escape.Title",
        traits: ["attack"],
        event: options.event,
        callback: options.callback,
        difficultyClass: options.difficultyClass ?? "athletics",
        extraNotes: (selector: string) => [
            ActionMacroHelpers.note(selector, "PF2E.Actions.Escape", "criticalSuccess"),
            ActionMacroHelpers.note(selector, "PF2E.Actions.Escape", "success"),
            ActionMacroHelpers.note(selector, "PF2E.Actions.Escape", "criticalFailure"),
        ],
    }).catch((error: Error) => {
        ui.notifications.error(error.message);
        throw error;
    });
}

class EscapeActionVariant extends SingleCheckActionVariant {
    override get statistic(): string {
        return ""; // default to the highest modifier, instead of just unarmed
    }

    protected override checkContext<ItemType extends ItemPF2e<ActorPF2e>>(
        opts: CheckContextOptions<ItemType>,
        data: CheckContextData<ItemType>,
    ): CheckMacroContext<ItemType> | undefined {
        return escapeCheckContext(opts, data);
    }

    protected override toActionCheckPreview(options: {
        actor?: ActorPF2e;
        rollOptions: string[];
        slug: string;
    }): ActionCheckPreview | null {
        return this.#unarmedCheckPreview(options) ?? super.toActionCheckPreview(options);
    }

    #unarmedCheckPreview(args: { actor?: ActorPF2e; rollOptions: string[]; slug: string }): ActionCheckPreview | null {
        if (args.slug === "unarmed") {
            if (args.actor) {
                const options = { actor: args.actor, buildContext: () => ({ rollOptions: args.rollOptions }) };
                const data = { rollOptions: args.rollOptions, slug: args.slug };
                const unarmed = unarmedStrikeWithHighestModifier(options, data);
                if (unarmed) {
                    return {
                        label: _loc("PF2E.TraitUnarmed"),
                        modifier: unarmed.total,
                        slug: args.slug,
                    };
                }
            }
            return {
                label: _loc("PF2E.TraitUnarmed"),
                slug: args.slug,
            };
        }
        return null;
    }
}

class EscapeAction extends SingleCheckAction {
    constructor() {
        super({
            cost: 1,
            description: "PF2E.Actions.Escape.Description",
            difficultyClass: "athletics",
            img: "icons/skills/movement/figure-running-gray.webp",
            name: "PF2E.Actions.Escape.Title",
            notes: [
                { outcome: ["criticalSuccess"], text: "PF2E.Actions.Escape.Notes.criticalSuccess" },
                { outcome: ["success"], text: "PF2E.Actions.Escape.Notes.success" },
                { outcome: ["criticalFailure"], text: "PF2E.Actions.Escape.Notes.criticalFailure" },
            ],
            section: "basic",
            slug: "escape",
            statistic: ["unarmed", "acrobatics", "athletics"],
            traits: ["attack"],
        });
    }

    protected override toActionVariant(data?: SingleCheckActionVariantData): EscapeActionVariant {
        return new EscapeActionVariant(this, data);
    }
}

const action = new EscapeAction();

export { action, escape as legacy };
