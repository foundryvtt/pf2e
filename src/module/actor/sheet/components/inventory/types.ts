import type { ItemUUID } from "@common/documents/_module.mjs";
import type { PhysicalItemPF2e } from "@item";
import type { PhysicalItemType } from "@item/physical/types.ts";

interface InventoryRowData {
    id: string;
    uuid: ItemUUID;
    name: string;
    img: string;
    /** Null when the rarity isn't shown (mystified, non-GM) */
    rarity: string | null;
    /** The identified name, for the GM on a mystified item */
    mystifiedName: string | null;
    /** Size label when it differs from the actor's */
    size: string | null;
    temporary: boolean;
    uses: { value: number; max: number } | null;
    quantity: number;
    canEditQuantity: boolean;
    /** Price or asset value, null when the column isn't shown */
    value: string | null;
    /** The value is visible only to the GM */
    valueGMOnly: boolean;
    /** Credits are edited with steppers (credsticks) */
    hasCredits: boolean;
    /** A credstick's credits, for typed edits; null otherwise */
    credits: number | null;
    bulk: string;
    /** Numeric values for the view-only column sort: value in copper (null when hidden), bulk in light units */
    sortValues: { value: number | null; bulk: number };
    identified: boolean;
    /** Edit and detach are available (GM or identified) */
    canInspect: boolean;
    damaged: boolean;
    sellable: boolean;
    isSubitem: boolean;
    /** Attachable, with another item on the actor that accepts it */
    canAttach: boolean;
    container: {
        collapsed: boolean;
        capacity: string;
        percentFull: number;
    } | null;
    contents: InventoryRowData[];
    subitems: InventoryRowData[];
    /** Refreshes the open summary when the item changes */
    updatedAt?: number;
    /** V1's drag payload (`toDragData()`), which includes `itemType` */
    dragData: ReturnType<PhysicalItemPF2e["toDragData"]>;
}

interface InventorySectionData {
    id: string;
    label: string;
    types: PhysicalItemType[];
    showValue: boolean;
    rows: InventoryRowData[];
}

interface InventoryData {
    sections: InventorySectionData[];
    bulk: string;
    showUnitBulkPrice: boolean;
}

/** Where on the inventory a drop landed */
interface InventoryDropTarget {
    /** The row dropped on, null for a section or the list */
    uuid: ItemUUID | null;
    /** "stack" merges into the target row's stack */
    position: "before" | "after" | "into" | "stack";
    /** The open container whose contents list holds the target */
    containerId: string | null;
}

/** Inventory operations. Omitted members hide their controls. */
interface InventoryActions {
    toChat: (uuid: ItemUUID, event: MouseEvent) => void;
    edit?: (uuid: ItemUUID) => void;
    delete?: (uuid: ItemUUID, event: MouseEvent) => Promise<unknown>;
    adjustQuantity?: (uuid: ItemUUID, delta: number) => Promise<unknown>;
    adjustCredits?: (uuid: ItemUUID, delta: number) => Promise<unknown>;
    toggleContainer?: (uuid: ItemUUID) => Promise<unknown>;
    /** Move into a container, or out of any (null) */
    moveToContainer?: (uuid: ItemUUID, containerId: string | null) => Promise<unknown>;
    detach?: (uuid: ItemUUID, event: MouseEvent) => Promise<unknown>;
    /** Pick an item to attach this one to */
    attach?: (uuid: ItemUUID) => Promise<unknown>;
    repair?: (uuid: ItemUUID, event: MouseEvent) => Promise<unknown>;
    toggleIdentified?: (uuid: ItemUUID) => Promise<unknown>;
    sell?: (uuid: ItemUUID, event: MouseEvent) => Promise<unknown>;
    create?: (types: PhysicalItemType[]) => Promise<unknown>;
    browse?: (types: PhysicalItemType[]) => Promise<unknown>;
    handleDrop?: (event: DragEvent, target: InventoryDropTarget | null) => Promise<unknown>;
}

export type { InventoryActions, InventoryData, InventoryDropTarget, InventoryRowData, InventorySectionData };
