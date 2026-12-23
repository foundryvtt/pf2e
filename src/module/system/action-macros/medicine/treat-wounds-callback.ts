import type { ActorPF2e } from "@actor";
import { ChatMessagePF2e } from "@module/chat-message/index.ts";
import { extractDamageDice, extractModifiers, processDamageCategoryStacking } from "@module/rules/helpers.ts";
import { createDamageFormula } from "@system/damage/formula.ts";
import { extractBaseDamage } from "@system/damage/helpers.ts";
import { DamageRoll } from "@system/damage/roll.ts";
import type { DegreeOfSuccessString } from "@system/degree-of-success.ts";
import type { CheckResultCallback } from "../types.ts";

function CheckFeat(actor: ActorPF2e, slug: string): boolean {
    if (actor.items.find((i) => i.slug === slug && i.type === "feat")) {
        return true;
    }
    return false;
}

function createHealingRoll(actor: ActorPF2e, message: ChatMessagePF2e, formula: string, domains: string[]): DamageRoll {
    const baseRoll = new DamageRoll(`{(${formula})[healing]}`);
    const base = extractBaseDamage(baseRoll);
    const test = new Set([...actor.getRollOptions(domains), ...(message.flags[SYSTEM_ID].context?.options ?? [])]);
    const { modifiers, dice } = processDamageCategoryStacking(base, {
        modifiers: extractModifiers(actor.synthetics, domains, { test }),
        dice: extractDamageDice(actor.synthetics.damageDice, { selectors: domains, test }),
        test,
    });
    // A critical success is already in the base formula, don't roll as critical healing
    const { formula: finalFormula } = createDamageFormula({ base, modifiers, dice, kinds: baseRoll.kinds });
    return new DamageRoll(finalFormula);
}

async function treatWoundsMacroCallback({
    actor,
    bonus,
    message,
    originalMessageId,
    outcome,
}: {
    actor: ActorPF2e;
    bonus: number;
    message: ChatMessagePF2e;
    originalMessageId?: string;
    outcome?: DegreeOfSuccessString | null;
}): Promise<void> {
    const successLabel = outcome ? _loc(`PF2E.Check.Result.Degree.Check.${outcome}`) : "";
    const contextOptions = message.flags[SYSTEM_ID].context?.options ?? [];
    const battleMedicine = contextOptions.includes("action:battle-medicine");
    const magicHands = !battleMedicine && CheckFeat(actor, "magic-hands");
    const riskySurgery = !battleMedicine && contextOptions.includes("risky-surgery");
    const bonusString = bonus > 0 ? `+ ${bonus}` : "";

    const healFormula = (() => {
        switch (outcome) {
            case "criticalSuccess":
                return magicHands ? `4d10${bonusString}` : `4d8${bonusString}`;
            case "success":
                return magicHands ? `2d10${bonusString}` : `2d8${bonusString}`;
            case "criticalFailure":
                return "1d8";
            default:
                return null;
        }
    })();

    // Clean up old messages first if needed
    if (originalMessageId) {
        const messages = game.messages.contents
            .slice(game.messages.size - 25)
            .filter((m) => m.flags[SYSTEM_ID].origin?.messageId === originalMessageId);
        const toDelete: Promise<ChatMessagePF2e | undefined>[] = [];
        for (const m of messages) {
            toDelete.push(m.delete());
        }
        await Promise.all(toDelete);
    }

    const speaker = ChatMessagePF2e.getSpeaker({ actor });
    const flags = fu.mergeObject(message.toObject().flags, { [SYSTEM_ID]: { origin: { messageId: message.id } } });

    if (riskySurgery) {
        await ChatMessagePF2e.create({
            flags,
            flavor: `<strong>${_loc("PF2E.Actions.TreatWounds.Rolls.RiskySurgery")}</strong>`,
            rolls: [(await new DamageRoll("{1d8[slashing]}").roll()).toJSON()],
            speaker,
        });
    }

    if (healFormula) {
        const domains = ["healing", battleMedicine ? "battle-medicine-healing" : "treat-wounds-healing"];
        const healRoll = await (
            outcome === "criticalFailure"
                ? new DamageRoll(`{(${healFormula})}`)
                : createHealingRoll(actor, message, healFormula, domains)
        ).roll();
        const rollLabel = battleMedicine
            ? "PF2E.Actions.BattleMedicine.Rolls.BattleMedicine"
            : "PF2E.Actions.TreatWounds.Rolls.TreatWounds";
        const rollType = outcome !== "criticalFailure" ? _loc(rollLabel) : _loc(`${rollLabel}CriticalFailure`);
        await ChatMessagePF2e.create({
            flags,
            flavor: `<strong>${rollType}</strong> (${successLabel})`,
            rolls: [healRoll.toJSON()],
            speaker,
        });
    }
}

async function postHealingResults(actor: ActorPF2e, bonus: number, results: CheckResultCallback[]): Promise<void> {
    for (const result of results) {
        if (!result.message) continue;
        const message = result.message as ChatMessagePF2e;
        // Ensure the message is fully rendered in the chat log before updating the flag
        Hooks.once("renderChatMessageHTML", (m) => {
            if (m.id !== message.id) return;
            const flags = fu.mergeObject(
                m._source.flags,
                { [SYSTEM_ID]: { treatWoundsMacroFlag: { bonus } } },
                { inplace: false },
            );
            void m.update({ flags }, { render: false });
        });
        await treatWoundsMacroCallback({ actor, bonus, message, outcome: result.outcome });
    }
}

export { CheckFeat, postHealingResults, treatWoundsMacroCallback };
