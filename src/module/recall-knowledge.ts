import { NPCPF2e } from "@actor";
import { SkillSlug } from "@actor/types.ts";
import { Rarity } from "@module/data.ts";
import {
    adjustDC,
    calculateDC,
    combineDCAdjustments,
    createDifficultyScale,
    DCAdjustment,
    DCOptions,
    NegativeDCAdjustment,
    rarityToDCAdjustment,
} from "./dc.ts";
import * as R from "remeda";

/**
 * Implementation of Creature Identification
 * https://2e.aonprd.com/Rules.aspx?ID=566
 * https://2e.aonprd.com/Skills.aspx?ID=5&General=true
 *
 * See https://www.youtube.com/watch?v=UtNS1vM7czM for interpretations
 */

function toKnowledgeDC(dc: number, rarity: Rarity, loreAdjustment: NegativeDCAdjustment = "normal"): RecallKnowledgeDC {
    const rarityAdjustment = rarityToDCAdjustment(rarity);
    const start = combineDCAdjustments(rarityAdjustment, loreAdjustment);
    const progression = createDifficultyScale(dc, start);
    return {
        dc: adjustDC(dc, start),
        progression,
        start,
    };
}

function creatureIdentificationDCs(creature: NPCPF2e, { pwol = false }: DCOptions = {}): CreatureIdentificationData {
    const { level, rarity } = creature;
    const dc = calculateDC(level, { pwol });

    const traits = creature.system.traits.value;

    const skills = R.unique(traits.flatMap((t) => CONFIG.PF2E.creatureIdentificationSkills[t] ?? [])).filter(
        (s): s is SkillSlug => s in CONFIG.PF2E.skills,
    );

    return {
        skills,
        standard: toKnowledgeDC(dc, rarity, "normal"),
        lore: [toKnowledgeDC(dc, rarity, "easy"), toKnowledgeDC(dc, rarity, "very-easy")],
    };
}

interface RecallKnowledgeDC {
    dc: number;
    progression: number[];
    start: DCAdjustment;
}

interface CreatureIdentificationData {
    skills: SkillSlug[];
    standard: RecallKnowledgeDC;
    lore: [RecallKnowledgeDC, RecallKnowledgeDC];
}

export { creatureIdentificationDCs, type CreatureIdentificationData };
