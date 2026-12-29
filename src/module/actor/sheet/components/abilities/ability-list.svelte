<script lang="ts">
    import SheetSection from "@actor/sheet/components/layout/sheet-section.svelte";
    import { gapToSibling } from "@module/sheet/components/list/drop-hit.ts";
    import { ListDrop, provideListDrop } from "@module/sheet/components/list/drop.svelte.ts";
    import { rowNameNav } from "@module/sheet/components/list/row-nav.ts";
    import RowControls from "@module/sheet/components/row-controls.svelte";
    import type { Snippet } from "svelte";
    import AbilityRow from "./ability-row.svelte";
    import { abilitySectionControls } from "./controls.ts";
    import type { AbilityActions, AbilitySectionData } from "./types.ts";

    interface AbilityListProps {
        sections: AbilitySectionData[];
        actions: AbilityActions;
        /** Rows can be dragged out */
        draggable: boolean;
        /** Content above the sections, such as roll-option toggles */
        header?: Snippet;
    }

    const { sections, actions, draggable, header }: AbilityListProps = $props();

    // Rows reorder within their own section. Anything else is left for the sheet's own drop handling.
    const drop = new ListDrop(() => {
        const reorder = actions.reorder;
        const ids = new Map(sections.flatMap((s) => s.rows.map((r) => [r.uuid as string, r.id])));
        return {
            lists: sections.map((s) => ({ id: s.id, nodes: s.rows.map((r) => ({ key: r.uuid, children: null })) })),
            reorderable: true,
            rowSelector: "li.ability-row",
            allows: (hit, drag, index) => {
                if (hit.kind !== "gap" || !drag || !index.has(drag.key)) return false;
                return index.listOf(gapToSibling(hit.gap).key) === index.listOf(drag.key);
            },
            onDrop: reorder
                ? (_event, hit) => {
                      const dragged = drop.dragged;
                      if (hit.kind !== "gap" || !dragged) return;
                      const { key, before } = gapToSibling(hit.gap);
                      const [id, targetId] = [ids.get(dragged.key), ids.get(key)];
                      if (id && targetId) void reorder(id, targetId, before);
                  }
                : undefined,
        };
    });
    provideListDrop(drop);
</script>

<!-- The keydown handler only delegates for the row name buttons, so the wrapper stays presentational -->
<div class="ability-list" role="presentation" onkeydown={rowNameNav} {@attach drop.zone}>
    {@render header?.()}
    {#each sections as section (section.id)}
        <SheetSection label={section.label}>
            {#snippet controls()}
                <RowControls controls={abilitySectionControls(section.id, actions)} subject={section.label} />
            {/snippet}
            <ul>
                {#each section.rows as row (row.id)}
                    <AbilityRow {row} {actions} {draggable} />
                {/each}
            </ul>
        </SheetSection>
    {/each}
</div>

<style>
    .ability-list {
        display: flex;
        flex-direction: column;
        gap: var(--spacer-8);
    }

    /* Rows are subgrids of this: name, buttons, frequency, controls */
    ul {
        --list-row-image-size: var(--spacer-20);
        --list-row-padding-inline-start: var(--spacer-6);
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto auto;
        column-gap: var(--spacer-8);
        margin: 0;
        padding: 0;
    }
</style>
