import type { ItemUUID } from "@common/documents/_module.mjs";
import type { ItemPF2e } from "@item";

interface EffectRowData {
    id: string;
    uuid: ItemUUID;
    type: "affliction" | "condition" | "effect";
    name: string;
    img: string;
    /** False only for unidentified effects, which only the GM sees */
    identified: boolean;
    /** An effect's counter badge, shown after its name (conditions carry their value in the name) */
    badgeLabel: string | null;
    /** The badge is a counter that can be stepped */
    counter: boolean;
    /** An in-memory condition that can't be updated or deleted */
    readonly: boolean;
    /** What applied a read-only condition */
    breakdown: string | null;
    /** An effect's remaining duration */
    remaining: string | null;
    expired: boolean;
    /** Refreshes the open summary when the item changes */
    updatedAt?: number;
    /** V1's drag payload, null for in-memory conditions */
    dragData: Record<string, unknown> | null;
}

interface EffectSectionData {
    id: "afflictions" | "conditions" | "effects";
    label: string;
    rows: EffectRowData[];
}

/** Effect operations. Omitted members hide their controls. */
interface EffectActions {
    toChat: (id: string, event: MouseEvent) => void;
    /** Find an effect or condition by id, including in-memory conditions the uuid doesn't resolve to */
    resolve: (id: string) => ItemPF2e | null;
    increase?: (id: string) => Promise<unknown>;
    decrease?: (id: string) => Promise<unknown>;
    toggleIdentified?: (id: string) => Promise<unknown>;
    edit?: (id: string) => void;
    delete?: (id: string, event: MouseEvent) => Promise<unknown>;
}

export type { EffectActions, EffectRowData, EffectSectionData };
