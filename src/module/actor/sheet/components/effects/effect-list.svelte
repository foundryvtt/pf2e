<script lang="ts">
    import SheetSection from "@actor/sheet/components/layout/sheet-section.svelte";
    import { rowNameNav } from "@module/sheet/components/list/row-nav.ts";
    import { rowControlsWidth } from "@module/sheet/components/row-controls.ts";
    import { effectRowControls } from "./controls.ts";
    import EffectRow from "./effect-row.svelte";
    import type { EffectActions, EffectSectionData } from "./types.ts";

    interface EffectListProps {
        sections: EffectSectionData[];
        actions: EffectActions;
        /** Rows can be dragged out */
        draggable: boolean;
    }

    const { sections, actions, draggable }: EffectListProps = $props();
    // Built once per render, for the rows and the shared column width
    const rowControls = $derived(
        new Map(sections.flatMap((s) => s.rows).map((row) => [row.id, effectRowControls(row, actions)])),
    );
    const controlsWidth = $derived(rowControlsWidth(Math.max(0, ...[...rowControls.values()].map((c) => c.length))));
</script>

<!-- The keydown handler only delegates for the row name buttons, so the wrapper stays presentational -->
<div class="effect-list" style:--controls-width={controlsWidth} role="presentation" onkeydown={rowNameNav}>
    {#each sections as section (section.id)}
        <SheetSection label={section.label}>
            <ul>
                {#each section.rows as row (row.id)}
                    <EffectRow {row} {actions} controls={rowControls.get(row.id) ?? []} {draggable} />
                {/each}
            </ul>
        </SheetSection>
    {/each}
</div>

<style>
    .effect-list {
        display: flex;
        flex-direction: column;
        gap: var(--spacer-8);
    }

    /* The rows' template: name, then the shared controls column */
    ul {
        --list-row-image-size: var(--spacer-20);
        --list-row-padding-inline-start: var(--spacer-6);
        --list-columns: minmax(0, 1fr) var(--controls-width);
        margin: 0;
        padding: 0;
    }
</style>
