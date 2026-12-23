import type { ItemUUID } from "@common/documents/_module.mjs";
import type { ActionType } from "@item/base/data/index.ts";

interface AbilityRowData {
    id: string;
    uuid: ItemUUID;
    name: string;
    img: string;
    /** Action glyph text for the use button */
    glyph: string | null;
    /** Localized action cost, for screen readers (the glyph is decorative) */
    cost: string | null;
    /** Has a self-effect, frequency or crafting to use */
    usable: boolean;
    frequency: { value: number; max: number; per: string } | null;
    /** Refreshes the open summary when the item changes */
    updatedAt?: number;
    /** V1's drag payload */
    dragData: Record<string, unknown>;
}

interface AbilitySectionData {
    id: ActionType;
    label: string;
    rows: AbilityRowData[];
}

/** Ability operations. Omitted members hide their controls. */
interface AbilityActions {
    toChat: (id: string, event: MouseEvent) => void;
    use?: (id: string, event: MouseEvent) => Promise<unknown>;
    /** Store a frequency value, resolving to the value now stored */
    updateFrequency?: (id: string, value: number) => Promise<unknown>;
    edit?: (id: string) => void;
    delete?: (id: string, event: MouseEvent) => Promise<unknown>;
    create?: (type: ActionType) => Promise<unknown>;
    browse?: (type: ActionType) => void;
    /** Sort an ability before or after another in its section */
    reorder?: (id: string, targetId: string, before: boolean) => Promise<unknown>;
}

export type { AbilityActions, AbilityRowData, AbilitySectionData };
