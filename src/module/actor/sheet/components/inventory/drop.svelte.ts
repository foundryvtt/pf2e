import type { ItemUUID } from "@common/documents/_module.mjs";
import type { PhysicalItemPF2e } from "@item";
import type { GapIndex, GapNode } from "@module/sheet/components/list/drop-gaps.ts";
import type { ListHit } from "@module/sheet/components/list/drop-hit.ts";
import { ListDrop } from "@module/sheet/components/list/drop.svelte.ts";
import type { InventoryActions, InventoryDropTarget, InventoryRowData, InventorySectionData } from "./types.ts";

interface InventoryDropSource {
    /** The sections as displayed: filtered and sorted */
    sections: InventorySectionData[];
    /** False while sorted or searched: only into containers or out to the top level */
    reorderable: boolean;
    handleDrop: InventoryActions["handleDrop"];
}

/**
 * The inventory's drop rules over the shared list controller: containers take drops into them, own rows stack,
 * sections only take their own item types, and a sorted or searched view only moves items into containers or out to
 * the top level.
 */
function createInventoryDrop(source: () => InventoryDropSource): ListDrop {
    const rows = $derived.by(() => {
        const rows = new Map<string, InventoryRowData>();
        const collect = (list: InventoryRowData[]): void => {
            for (const row of list) {
                rows.set(row.uuid, row);
                collect(row.contents);
            }
        };
        for (const section of source().sections) collect(section.rows);
        return rows;
    });
    const lists = $derived.by(() => {
        const node = (row: InventoryRowData): GapNode => ({
            key: row.uuid,
            children: row.container && !row.container.collapsed ? row.contents.map(node) : null,
        });
        return source().sections.map((s) => ({ id: s.id, nodes: s.rows.map(node) }));
    });
    const allowsType = (sectionId: string, type: string): boolean => {
        const section = source().sections.find((s) => s.id === sectionId);
        return !section || section.types.some((t) => t === type);
    };

    const toTarget = (hit: ListHit, index: GapIndex): InventoryDropTarget | null => {
        const containerOf = (key: string): string | null => {
            const parent = index.parentOf(key);
            return parent ? (rows.get(parent)?.id ?? null) : null;
        };
        switch (hit.kind) {
            case "zone":
            case "list":
                return null;
            case "into":
            case "stack":
                return { uuid: hit.key as ItemUUID, position: hit.kind, containerId: containerOf(hit.key) };
            case "gap":
                return "before" in hit.gap
                    ? {
                          uuid: hit.gap.before as ItemUUID,
                          position: "before",
                          containerId: containerOf(hit.gap.before),
                      }
                    : { uuid: hit.gap.end as ItemUUID, position: "after", containerId: containerOf(hit.gap.end) };
        }
    };

    return new ListDrop(() => {
        const { reorderable, handleDrop } = source();
        return {
            lists,
            reorderable,
            // Attachments belong to their parent's row
            rowSelector: "li.inventory-row:not([data-subitem])",
            isContainer: (key) => !!rows.get(key)?.container,
            stackable: (key, drag) => {
                const dragged = fromUuidSync<PhysicalItemPF2e>(drag.key);
                const target = fromUuidSync<PhysicalItemPF2e>(key);
                return !!dragged && !!target && target.isStackableWith(dragged);
            },
            // Sorted or searched: the innermost container block under the pointer, else the top level
            unordered: (key, index) => {
                for (let k: string | null = key; k; k = index.parentOf(k)) {
                    if (rows.get(k)?.container) return { kind: "into", key: k };
                }
                return { kind: "zone" };
            },
            // An empty section's header takes items out of their containers, and the space under a section (the gap
            // before the next one, or below the last) is that section's end
            outside: (element, y, index) => {
                if (element.closest("header")) {
                    const id = element.closest("section.empty")?.getAttribute("data-section-id");
                    return id ? { kind: "list", id } : null;
                }
                const above = [
                    ...(element.closest(".sections")?.querySelectorAll(":scope > section:not(.empty)") ?? []),
                ]
                    .filter((s) => s.getBoundingClientRect().bottom <= y + 1)
                    .at(-1);
                const id = above?.getAttribute("data-section-id");
                const gap = id ? index.endOf(id) : null;
                if (!gap) return null;
                return reorderable ? { kind: "gap", gap } : { kind: "zone" };
            },
            // Another type's section would only show the item somewhere else
            allows: (hit, drag, index) => {
                if (!drag) return true;
                if (hit.kind === "list") return allowsType(hit.id, drag.type);
                const list = hit.kind === "gap" ? index.topLevelListOf(hit.gap) : null;
                return !list || allowsType(list, drag.type);
            },
            onDrop: handleDrop ? (event, hit, index) => void handleDrop(event, toTarget(hit, index)) : undefined,
        };
    });
}

export { createInventoryDrop };
