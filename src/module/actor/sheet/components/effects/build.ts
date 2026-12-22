import type { ActorPF2e } from "@actor";
import type { AfflictionPF2e, ConditionPF2e, EffectPF2e } from "@item";
import { remainingDurationLabel } from "@item/abstract-effect/helpers.ts";
import { actorDragData } from "../drag-data.ts";
import type { EffectRowData, EffectSectionData } from "./types.ts";

interface BuildEffectsOptions {
    /** Add an afflictions section when the actor has any (character) */
    afflictions?: boolean;
}

/** Build the effects tab view model. Conditions and effects always have a section, even when empty. */
function buildEffects(actor: ActorPF2e, options: BuildEffectsOptions = {}): EffectSectionData[] {
    const isGM = game.user.isGM;
    const visible = (e: AfflictionPF2e | ConditionPF2e | EffectPF2e) => isGM || e.isIdentified;
    const dragBase = actorDragData(actor);

    const buildRow = (item: AfflictionPF2e | ConditionPF2e | EffectPF2e): EffectRowData => {
        const badge = item.badge;
        const condition = item.isOfType("condition") ? item : null;
        const effect = item.isOfType("effect") ? item : null;
        const readonly = !!condition?.readonly;
        return {
            id: item.id,
            uuid: item.uuid,
            type: condition ? "condition" : effect ? "effect" : "affliction",
            name: item.name,
            img: item.img,
            identified: item.isIdentified,
            badgeLabel: effect && badge?.type === "counter" ? String(badge.label ?? badge.value) : null,
            // Condition values only change on creatures
            counter: badge?.type === "counter" && (!condition || actor.isOfType("creature")),
            readonly,
            breakdown: readonly ? (condition?.breakdown ?? null) : null,
            remaining: effect ? remainingDurationLabel(effect) : null,
            expired: !!effect?.isExpired,
            updatedAt: item._stats.modifiedTime ?? undefined,
            dragData: readonly ? null : { ...dragBase, ...item.toDragData() },
        };
    };

    const afflictions = actor.itemTypes.affliction;
    const sections: EffectSectionData[] = [
        {
            id: "conditions",
            label: "PF2E.ConditionsLabel",
            rows: actor.conditions.active.filter(visible).map(buildRow),
        },
        { id: "effects", label: "PF2E.EffectsLabel", rows: actor.itemTypes.effect.filter(visible).map(buildRow) },
    ];
    if (options.afflictions && afflictions.length > 0) {
        sections.unshift({
            id: "afflictions",
            label: "PF2E.Item.Affliction.Plural",
            rows: afflictions.filter(visible).map(buildRow),
        });
    }
    return sections.map((s) => ({ ...s, label: _loc(s.label) }));
}

export { buildEffects };
