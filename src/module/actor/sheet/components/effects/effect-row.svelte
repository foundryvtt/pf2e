<script lang="ts">
    import ListRow from "@module/sheet/components/list/list-row.svelte";
    import type { RowControl } from "@module/sheet/components/row-controls.ts";
    import type { EffectActions, EffectRowData } from "./types.ts";

    interface EffectRowProps {
        row: EffectRowData;
        actions: EffectActions;
        /** Built by the list */
        controls: RowControl[];
        /** Rows can be dragged out */
        draggable: boolean;
    }

    const { row, actions, controls, draggable }: EffectRowProps = $props();
    const LOOK = { summary: "card", ruled: true, framed: true } as const;

    function onDragStart(event: DragEvent): void {
        event.stopPropagation();
        event.dataTransfer?.setData("text/plain", JSON.stringify(row.dragData));
    }
</script>

<ListRow
    id={row.id}
    look={LOOK}
    uuid={row.uuid}
    name={row.name}
    img={row.img}
    toChat={(event) => actions.toChat(row.id, event)}
    {controls}
    summary={{ version: row.updatedAt, item: row.readonly ? actions.resolve(row.id) : undefined }}
    drag={draggable && row.dragData ? { start: onDragStart } : null}
    class={["effect-row", { unidentified: !row.identified, expired: row.expired }]}
>
    {#snippet qualifiers()}
        {#if row.badgeLabel}<span class="qualifier">({row.badgeLabel})</span>{/if}
        {#if !row.identified}<span class="qualifier">({_loc("PF2E.EffectPanel.Unidentified")})</span>{/if}
    {/snippet}
    {#snippet details()}
        {#if row.remaining}<span class="detail">{row.remaining}</span>{/if}
        {#if row.breakdown}<span class="detail">{row.breakdown}</span>{/if}
    {/snippet}
</ListRow>

<style>
    /* Rendered by ListRow, keyed by this row's class */
    :global(li.effect-row:is(.unidentified, .expired) .name-button) {
        font-style: italic;
        color: var(--color-text-secondary);
    }

    .qualifier,
    .detail {
        font-size: var(--font-size-12);
        color: var(--color-text-secondary);
    }

    .qualifier {
        white-space: nowrap;
    }
</style>
