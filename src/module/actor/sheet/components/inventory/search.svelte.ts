import type { ItemUUID } from "@common/documents/_module.mjs";
import { TextSearch } from "@module/sheet/components/text-search.svelte.ts";
import type { InventoryRowData, InventorySectionData } from "./types.ts";

/** Inventory search: a match keeps its containers and parent items visible, and everything inside it */
class InventorySearch extends TextSearch<{ id: ItemUUID; name: string }> {
    constructor() {
        super({ fields: ["name"] });
    }

    filter(sections: InventorySectionData[]): InventorySectionData[] {
        const matches = this.matches;
        if (!matches) return sections;

        const filterRows = (rows: InventoryRowData[], ancestorMatched: boolean): InventoryRowData[] =>
            rows.flatMap((row) => {
                const matched = ancestorMatched || matches.has(row.uuid);
                const contents = filterRows(row.contents, matched);
                const subitems = filterRows(row.subitems, matched);
                const keep = matched || contents.length > 0 || subitems.length > 0;
                return keep ? [{ ...row, contents, subitems }] : [];
            });

        return sections.map((s) => ({ ...s, rows: filterRows(s.rows, false) }));
    }
}

export { InventorySearch };
