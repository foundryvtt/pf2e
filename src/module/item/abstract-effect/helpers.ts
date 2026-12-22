import type { AbstractEffectPF2e, EffectPF2e } from "@item/index.ts";
import type { DurationData } from "./data.ts";
import { DURATION_UNITS } from "./values.ts";

export function calculateRemainingDuration(
    effect: AbstractEffectPF2e,
    durationData: DurationData,
): { expired: boolean; remaining: number } {
    if (durationData.unit === "encounter") {
        const isExpired = effect.system.expired;
        return { expired: !!isExpired, remaining: isExpired ? 0 : Infinity };
    } else if (durationData.unit === "unlimited" || !effect.system.start) {
        return { expired: false, remaining: Infinity };
    }

    const start = effect.system.start.value;
    const { combatant } = game.combat ?? {};
    const { unit, expiry } = durationData;

    const duration = durationData.value * (DURATION_UNITS[durationData.unit] ?? 0);

    // Prevent effects that expire at end of current turn or round from expiring immediately outside of encounters
    const addend =
        !combatant && duration === 0 && unit === "rounds" && ["turn-end", "round-end"].includes(expiry ?? "") ? 1 : 0;
    const remaining = start + duration + addend - game.time.worldTime;
    const result = { remaining, expired: remaining <= 0 };

    if (remaining === 0 && combatant?.actor) {
        const startInitiative = effect.system.start.initiative ?? 0;
        const currentInitiative = combatant.initiative ?? 0;

        // A familiar won't be represented in the encounter tracker: use the master in its place
        const fightyActor = effect.actor?.isOfType("familiar") ? (effect.actor.master ?? effect.actor) : effect.actor;
        const atTurnStart = () =>
            startInitiative === currentInitiative && combatant.actor === (effect.origin ?? fightyActor);

        result.expired =
            expiry === "turn-start"
                ? atTurnStart()
                : expiry === "turn-end"
                  ? currentInitiative < startInitiative
                  : expiry === "round-end"
                    ? remaining <= 0 && game.time.worldTime > start
                    : false;
    }

    return result;
}

/** A localized label for an effect's remaining duration */
export function remainingDurationLabel(effect: EffectPF2e): string {
    const system = effect.system;
    if (effect.totalDuration === Infinity) {
        if (system.duration.unit === "encounter") {
            return system.expired ? _loc("PF2E.EffectPanel.Expired") : _loc("PF2E.EffectPanel.UntilEncounterEnds");
        } else {
            return _loc("PF2E.EffectPanel.UnlimitedDuration");
        }
    } else if (system.expired) {
        return _loc("PF2E.EffectPanel.Expired");
    }

    const remaining = effect.remainingDuration.remaining;
    const initiative = system.start.initiative ?? 0;
    const expiry = system.duration.expiry;

    if (remaining >= 63_072_000) {
        // two years
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleYears", {
            years: Math.floor(remaining / 31_536_000),
        });
    } else if (remaining >= 31_536_000) {
        // one year
        return _loc("PF2E.EffectPanel.RemainingDuration.SingleYear");
    } else if (remaining >= 1_209_600) {
        // two weeks
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleWeeks", {
            weeks: Math.floor(remaining / 604_800),
        });
    } else if (remaining > 604_800) {
        // one week
        return _loc("PF2E.EffectPanel.RemainingDuration.SingleWeek");
    } else if (remaining >= 172_800) {
        // two days
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleDays", {
            days: Math.floor(remaining / 86_400),
        });
    } else if (remaining > 7_200) {
        // two hours
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleHours", {
            hours: Math.floor(remaining / 3_600),
        });
    } else if (remaining > 120) {
        // two minutes
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleMinutes", {
            minutes: Math.floor(remaining / 60),
        });
    } else if (remaining >= 12) {
        // two rounds
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleRounds", {
            rounds: Math.floor(remaining / 6),
        });
    } else if (remaining >= 6) {
        // one round
        return _loc("PF2E.EffectPanel.RemainingDuration.SingleRound");
    } else if (remaining >= 2) {
        // two seconds
        return _loc("PF2E.EffectPanel.RemainingDuration.MultipleSeconds", { seconds: remaining });
    } else if (remaining === 1) {
        // one second
        return _loc("PF2E.EffectPanel.RemainingDuration.SingleSecond");
    } else {
        // zero rounds
        const key =
            expiry === "turn-end"
                ? "PF2E.EffectPanel.RemainingDuration.ZeroRoundsExpireTurnEnd"
                : "PF2E.EffectPanel.RemainingDuration.ZeroRoundsExpireTurnStart";
        return _loc(key, { initiative });
    }
}
