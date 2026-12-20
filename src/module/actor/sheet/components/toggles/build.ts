import type { ActorPF2e } from "@actor";
import { actorDragData } from "../drag-data.ts";
import type { RollOptionToggleData } from "./types.ts";

/** Build the roll-option toggles shown at a sheet placement (e.g. "actions") */
function buildToggles(actor: ActorPF2e, placement: string): RollOptionToggleData[] {
    const dragBase = actorDragData(actor);
    return Object.values(actor.synthetics.toggles)
        .flatMap((domain) => Object.values(domain))
        .filter((t) => t.placement === placement)
        .map((t) => {
            const label = _loc(t.label);
            const item = actor.items.get(t.itemId);
            const { itemId, domain, option } = t;
            return {
                key: `${domain}:${option}:${itemId}`,
                itemId,
                domain,
                option,
                label,
                checked: t.checked,
                enabled: t.enabled,
                alwaysActive: t.alwaysActive,
                suboptions: t.suboptions.map((s) => ({ value: s.value, label: _loc(s.label), selected: s.selected })),
                dragData:
                    item && !t.alwaysActive
                        ? {
                              ...dragBase,
                              ...item.toDragData(),
                              type: "RollOption",
                              label,
                              itemId,
                              domain,
                              option,
                              placement,
                          }
                        : null,
            };
        });
}

export { buildToggles };
