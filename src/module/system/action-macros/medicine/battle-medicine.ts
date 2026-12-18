import type { CreaturePF2e } from "@actor";
import {
    SingleCheckAction,
    SingleCheckActionVariant,
    type SingleCheckActionUseOptions,
    type SingleCheckActionVariantData,
} from "@actor/actions/index.ts";
import { PROFICIENCY_RANKS } from "@module/data.ts";
import { calculateSimpleDC } from "@module/dc.ts";
import type { CheckResultCallback } from "@system/action-macros/types.ts";
import { localizer, objectHasKey } from "@util";
import { getSelectedActors } from "@util/token-actor-utils.ts";
import { skillActionPrompt, type SkillActionPromptResult } from "../skill-action-dialog.ts";
import { BONUS_HEALING } from "./treat-wounds.ts";
import { CheckFeat, postHealingResults } from "./treat-wounds-callback.ts";

const localize = localizer("PF2E.Actions.BattleMedicine");
const localizeTreatWounds = localizer("PF2E.Actions.TreatWounds");

async function promptForBattleMedicine(actor: CreaturePF2e): Promise<SkillActionPromptResult | null> {
    const medicineName = _loc("PF2E.Skill.Medicine");
    const skillOptions = [
        ...(CheckFeat(actor, "chirurgeon") ? [{ value: "crafting", label: _loc("PF2E.Skill.Crafting") }] : []),
        { value: "medicine", label: medicineName },
    ];

    return skillActionPrompt({
        id: "battle-medicine",
        title: localize("Label"),
        intro: localizeTreatWounds("Content"),
        skills: { label: localize("SkillSelect"), options: skillOptions },
        dcLabel: _loc("PF2E.InlineCheck.DCWithName", { name: medicineName }),
        dcOptions: {
            trained: localizeTreatWounds("DC.Trained"),
            expert: localizeTreatWounds("DC.Expert"),
            master: localizeTreatWounds("DC.Master"),
            legendary: localizeTreatWounds("DC.Legendary"),
        },
        modifierLabel: localizeTreatWounds("DC.Mod"),
    });
}

interface BattleMedicineActionUseOptions extends SingleCheckActionUseOptions {
    /** Skip the prompt by supplying the selections it would have returned. */
    selection: SkillActionPromptResult;
}

class BattleMedicineActionVariant extends SingleCheckActionVariant {
    override async use(options: Partial<BattleMedicineActionUseOptions> = {}): Promise<CheckResultCallback[]> {
        const actors = Array.isArray(options.actors)
            ? options.actors
            : options.actors
              ? [options.actors]
              : getSelectedActors({ exclude: ["loot", "party"], assignedFallback: true });
        const actor = actors[0];
        if (!actor || !actor.isOfType("creature")) {
            ui.notifications.error("PF2E.ErrorMessage.NoPCTokenSelected", { localize: true });
            return [];
        }

        const selection = options.selection ?? (await promptForBattleMedicine(actor));
        if (!selection) return [];

        const skillSlug = selection.skill ?? "medicine";
        const skill = actor.skills[skillSlug];
        if (!skill?.proficient) {
            const skillName = objectHasKey(CONFIG.PF2E.skills, skillSlug)
                ? _loc(CONFIG.PF2E.skills[skillSlug]?.label ?? skillSlug)
                : skillSlug;
            ui.notifications.warn(localizeTreatWounds("Error", { name: actor.name, skill: skillName }));
            return [];
        }

        const usedProf = Math.min(PROFICIENCY_RANKS.indexOf(selection.rank), skill.rank ?? 1);
        const usedRank = PROFICIENCY_RANKS[usedProf];
        const medicBonus = CheckFeat(actor, "medic-dedication") ? (usedProf - 1) * 5 : 0;
        const dcValue = calculateSimpleDC(usedRank) + selection.modifier;
        const bonus = BONUS_HEALING[usedRank] + medicBonus;

        // Medicine roll options apply even when rolling a substitute skill
        const rollOptions = actor.getRollOptions(["all", "skill-check", "medicine"]);
        rollOptions.push(`action:battle-medicine:dc-rank:${usedProf}`);

        const results = await super.use({
            ...options,
            actors: [actor],
            difficultyClass: { value: dcValue, visible: true },
            rollOptions: rollOptions.concat(options.rollOptions ?? []),
            statistic: skillSlug,
        });
        await postHealingResults(actor, bonus, results);
        return results;
    }
}

class BattleMedicineAction extends SingleCheckAction {
    constructor() {
        super({
            cost: 1,
            description: "PF2E.Actions.BattleMedicine.Description",
            img: `systems/${SYSTEM_ID}/icons/features/feats/treat-wounds.webp`,
            name: "PF2E.Actions.BattleMedicine.Label",
            notes: [{ text: "PF2E.Actions.BattleMedicine.Immunity" }],
            section: "skill",
            slug: "battle-medicine",
            statistic: "medicine",
            traits: ["healing", "manipulate"],
        });
    }

    protected override toActionVariant(data?: SingleCheckActionVariantData): BattleMedicineActionVariant {
        return new BattleMedicineActionVariant(this, data);
    }
}

const battleMedicine = new BattleMedicineAction();

export { battleMedicine };
