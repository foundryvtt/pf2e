<script lang="ts">
    import NumberInput from "@actor/sheet/components/inputs/number-input.svelte";
    import ListRow from "@module/sheet/components/list/list-row.svelte";
    import type { RowMenuEntry } from "@module/sheet/components/row-menu.svelte.ts";
    import { abilityRowControls } from "./controls.ts";
    import type { AbilityActions, AbilityRowData } from "./types.ts";

    interface AbilityRowProps {
        row: AbilityRowData;
        actions: AbilityActions;
        /** Rows can be dragged out */
        draggable: boolean;
    }

    const { row, actions, draggable }: AbilityRowProps = $props();
    // Subgrid rows: the buttons and frequencies are auto-sized but line up across the section
    const LOOK = { summary: "card", subgrid: true, ruled: true, framed: true } as const;
    const uid = $props.id();

    const label = (key: string) => `${_loc(key)}: ${row.name}`;
    const controls = $derived(abilityRowControls(row, actions));
    const menuEntries = $derived.by((): RowMenuEntry[] => {
        const use = actions.use;
        return row.usable && use
            ? [{ id: "use", label: _loc("PF2E.Action.Use"), run: (event) => use(row.id, event) }]
            : [];
    });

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
    {menuEntries}
    summary={{ version: row.updatedAt }}
    drag={draggable ? { start: onDragStart } : null}
    class="ability-row"
>
    {#snippet qualifiers()}
        {#if row.cost}<span class="sr-only">({row.cost})</span>{/if}
    {/snippet}
    {#snippet cells()}
        <div class="buttons">
            {#if row.usable && actions.use}
                <button
                    type="button"
                    aria-label={label("PF2E.Action.Use")}
                    onclick={(event) => actions.use?.(row.id, event)}
                >
                    <span>{_loc("PF2E.Action.Use")}</span>
                    {#if row.glyph}<span class="action-glyph" aria-hidden="true">{row.glyph}</span>{/if}
                </button>
            {/if}
        </div>
        <div class="frequency">
            {#if row.frequency}
                <NumberInput
                    id="{uid}-frequency"
                    value={row.frequency.value}
                    min={0}
                    max={row.frequency.max}
                    aria-label={label("PF2E.Frequency.Label")}
                    compact
                    disabled={!actions.updateFrequency}
                    onCommit={async (value) => actions.updateFrequency?.(row.id, value)}
                />
                <span>{_loc("PF2E.Frequency.OfMax", { max: row.frequency.max, interval: row.frequency.per })}</span>
            {/if}
        </div>
    {/snippet}
</ListRow>

<style>
    .buttons {
        display: flex;
        gap: var(--spacer-4);
    }

    /* As tall as the row's icon buttons, so a usable row is no taller than the rest */
    .buttons button {
        display: flex;
        align-items: center;
        gap: var(--spacer-2);
        height: var(--spacer-20);
        min-height: 0;
        padding: 0 var(--spacer-6);
        font-size: var(--font-size-12);
        white-space: nowrap;
    }

    .frequency {
        display: flex;
        align-items: center;
        gap: var(--spacer-4);
        white-space: nowrap;
    }
</style>
