<script lang="ts">
    import Stepper from "@actor/sheet/components/inputs/stepper.svelte";
    import InlineIconButton from "@module/sheet/components/inline-icon-button.svelte";
    import ListRow from "@module/sheet/components/list/list-row.svelte";
    import type { RowMenuEntry } from "@module/sheet/components/row-menu.svelte.ts";
    import { moveRowKeepingFocus } from "@module/sheet/components/row-focus.ts";
    import type { RowControl } from "@module/sheet/components/row-controls.ts";
    import type { ItemUUID } from "@common/documents/_module.mjs";
    import type { PhysicalItemPF2e } from "@item";
    import Self from "./inventory-row.svelte";
    import type { InventoryActions, InventoryRowData } from "./types.ts";

    interface InventoryRowProps {
        row: InventoryRowData;
        actions: InventoryActions;
        /** Every row's control buttons, built once by the list */
        rowControls: Map<ItemUUID, RowControl[]>;
        /** Show the value column */
        showValue: boolean;
        /** Localized column names, read before each cell by screen readers */
        columns: { value: string; quantity: string; bulk: string };
        /** Rows can be dragged out */
        draggable: boolean;
        /** Nesting level, for the name indent */
        depth?: number;
        /** The open container holding this row */
        containerId?: string | null;
        /** Every container on the actor, for the row menu's move entries */
        containers?: { id: string; name: string }[];
    }

    const {
        row,
        actions,
        rowControls,
        showValue,
        columns,
        draggable,
        depth = 0,
        containerId = null,
        containers = [],
    }: InventoryRowProps = $props();
    const uid = $props.id();
    const LOOK = { striped: true };

    const contentsOpen = $derived(!!row.container && !row.container.collapsed);
    const controls = $derived(rowControls.get(row.uuid) ?? []);

    function onDragStart(event: DragEvent): void {
        event.stopPropagation();
        event.dataTransfer?.setData("text/plain", JSON.stringify({ ...row.dragData, fromInventory: true }));
    }

    const canDrag = $derived(draggable && !row.isSubitem);
    const rarityClass = $derived(row.rarity ? `rarity-${row.rarity}` : undefined);

    // Row menu extras: open/close, moves between containers, attaching (chat and the row's buttons come from ListRow)
    const menuEntries = $derived.by((): RowMenuEntry[] => {
        const entries: RowMenuEntry[] = [];
        const toggle = actions.toggleContainer;
        if (row.container && toggle) {
            entries.push({ id: "toggle", label: _loc("PF2E.OpenItemTitle"), run: () => toggle(row.uuid) });
        }
        const move = actions.moveToContainer;
        if (move && !row.isSubitem) {
            // A container can't go into itself or anything inside it
            const inside = (r: InventoryRowData): string[] => r.contents.flatMap((c) => [c.id, ...inside(c)]);
            const excluded = new Set([row.id, containerId, ...inside(row)]);
            for (const container of containers.filter((c) => !excluded.has(c.id))) {
                entries.push({
                    id: `move-${container.id}`,
                    label: _loc("PF2E.Actor.Inventory.MoveToContainer", { container: container.name }),
                    run: (_event, trigger) =>
                        moveRowKeepingFocus(trigger, row.uuid, () => move(row.uuid, container.id)),
                });
            }
            const current = containers.find((c) => c.id === containerId);
            if (current) {
                entries.push({
                    id: "move-out",
                    label: _loc("PF2E.Actor.Inventory.MoveOutOfContainer", { container: current.name }),
                    run: (_event, trigger) => moveRowKeepingFocus(trigger, row.uuid, () => move(row.uuid, null)),
                });
            }
        }
        const attach = actions.attach;
        if (row.canAttach && attach) {
            entries.push({
                id: "attach",
                label: _loc("PF2E.Item.Physical.Attach.SidebarContextMenuOption"),
                run: () => attach(row.uuid),
            });
        }
        return entries;
    });
    const adjustCredits = $derived(actions.adjustCredits);
    /** Typed credits, through the same action as the steppers; resolves to the stored credits */
    const setCredits = async (value: number): Promise<number> => {
        await adjustCredits?.(row.uuid, value - (row.credits ?? 0));
        const item = fromUuidSync<PhysicalItemPF2e>(row.uuid);
        return item?.system.price.value.credits ?? row.credits ?? 0;
    };

    const adjustQuantity = $derived(actions.adjustQuantity);
    /** Typed quantity, through the same action as the steppers; resolves to the stored quantity */
    const setQuantity = async (value: number): Promise<number> => {
        await adjustQuantity?.(row.uuid, value - row.quantity);
        return fromUuidSync<PhysicalItemPF2e>(row.uuid)?.quantity ?? row.quantity;
    };
</script>

<ListRow
    id={row.id}
    look={LOOK}
    uuid={row.uuid}
    name={row.name}
    img={row.img}
    toChat={(event) => actions.toChat(row.uuid, event)}
    {controls}
    {menuEntries}
    summary={{ version: row.updatedAt }}
    drag={canDrag ? { start: onDragStart, type: row.dragData.itemType } : null}
    {depth}
    nameClass={rarityClass}
    class={["inventory-row", { container: !!row.container }]}
    liProps={{ "data-subitem": row.isSubitem || undefined }}
    rowProps={{ class: { temporary: row.temporary } }}
>
    {#snippet beforeName()}
        {#if row.container && actions.toggleContainer}
            <InlineIconButton
                icon={row.container.collapsed ? "fa-solid fa-box" : "fa-solid fa-box-open"}
                data-tooltip="PF2E.OpenItemTitle"
                aria-label="{_loc('PF2E.OpenItemTitle')}: {row.name}"
                aria-expanded={!row.container.collapsed}
                aria-controls={contentsOpen ? `${uid}-contents` : undefined}
                onclick={() => actions.toggleContainer?.(row.uuid)}
            />
        {/if}
    {/snippet}
    {#snippet qualifiers()}
        {#if row.mystifiedName}<span class={["mystified", rarityClass]}>({row.mystifiedName})</span>{/if}
        {#if row.size}<span class="size">({row.size})</span>{/if}
    {/snippet}
    {#snippet afterName()}
        {#if row.uses}<span class="uses">({row.uses.value}/{row.uses.max})</span>{/if}
        {#if row.temporary}
            <i
                class="fa-solid fa-stopwatch"
                data-tooltip="PF2E.TemporaryItemToolTip"
                aria-label={_loc("PF2E.TemporaryItemToolTip")}
                role="img"
            ></i>
        {/if}
    {/snippet}
    {#snippet cells()}
        {#if showValue}
            <div class={["value", { "gm-only": row.valueGMOnly }]}>
                {#if row.hasCredits}
                    <Stepper
                        value={row.credits ?? row.value ?? ""}
                        field={_loc("PF2E.Currency.credits")}
                        subject={row.name}
                        onStep={actions.adjustCredits ? (delta) => actions.adjustCredits?.(row.uuid, delta) : undefined}
                        onSet={adjustCredits && row.credits !== null ? setCredits : undefined}
                        min={0}
                    />
                {:else}
                    <span class="sr-only">{columns.value}:</span>
                    {row.value ?? ""}
                {/if}
            </div>
        {/if}
        <div class="quantity">
            <Stepper
                value={row.quantity}
                field={columns.quantity}
                subject={row.name}
                onStep={
                    row.canEditQuantity && actions.adjustQuantity
                        ? (delta) => actions.adjustQuantity?.(row.uuid, delta)
                        : undefined
                }
                onSet={row.canEditQuantity && actions.adjustQuantity ? setQuantity : undefined}
                min={0}
            />
        </div>
        <div class="bulk">
            <span class="sr-only">{columns.bulk}:</span>
            {row.bulk}
        </div>
    {/snippet}
    {#snippet nested()}
        {#if row.container}
            {const full = $derived(Math.min(row.container.percentFull, 100))}
            <!-- V1's bar on its own line under the container -->
            <div
                class={["capacity", { over: row.container.percentFull > 100 }]}
                role="meter"
                aria-label={_loc("PF2E.CapacityBarLabel")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={full}
                aria-valuetext={row.container.capacity}
            >
                {_loc("PF2E.CapacityBarLabel")}: {row.container.capacity}
            </div>
        {/if}
        {#if row.subitems.length > 0}
            <ul class="subitems">
                {#each row.subitems as subitem (subitem.uuid)}
                    <Self
                        row={subitem}
                        {actions}
                        {rowControls}
                        {showValue}
                        {columns}
                        draggable={false}
                        depth={depth + 1}
                        {containers}
                        {containerId}
                    />
                {/each}
            </ul>
        {/if}

        {#if contentsOpen}
            <ul class="contents" id="{uid}-contents">
                {#each row.contents as content (content.uuid)}
                    <Self
                        row={content}
                        {actions}
                        {rowControls}
                        {showValue}
                        {columns}
                        {draggable}
                        depth={depth + 1}
                        {containers}
                        containerId={row.id}
                    />
                {/each}
            </ul>
        {/if}
    {/snippet}
</ListRow>

<style>
    /* The li and row are ListRow's, so row-level states are keyed by this row's class */
    :global(li.inventory-row) {
        --tree-line: var(--color-text-secondary);
        /* The spine sits part of an indent in from the parent's image, and a tick covers the rest */
        --tree-spine: calc(var(--list-row-indent) * 0.4);
        --tree-tick: calc(var(--list-row-indent) - var(--tree-spine));

        > :global(.row.temporary) {
            font-style: italic;
        }
    }

    ul {
        margin: 0;
        padding: 0;
    }

    /* An indented summary starts short of the frame, so it closes its own start edge */
    .contents,
    .subitems {
        > :global(li > .item-summary) {
            border-inline-start: 1px solid var(--table-header-border-color);
        }
    }

    .mystified,
    .size,
    .uses {
        white-space: nowrap;
    }

    .size,
    .uses {
        color: var(--color-text-secondary);
    }

    /* Like V1, the real name a GM sees is the name's size and rarity color, a little fainter */
    .mystified {
        opacity: 0.75;
    }

    /* In the name button, at the size of the row's cells */
    .uses {
        margin-inline-start: auto;
        font-size: var(--font-size-13);
    }

    .size {
        font-size: var(--font-size-10);
        color: light-dark(var(--color-pf-alternate), oklch(from var(--color-pf-alternate) 0.72 c h));
    }

    :global(li.inventory-row.container > .row > .name) {
        gap: var(--spacer-4);
    }

    .value,
    .quantity,
    .bulk {
        text-align: center;
    }

    .value.gm-only {
        color: var(--color-text-secondary);
        font-style: italic;
    }

    /* V1's bar: light text on a dark track in both themes, starting under the row image. The fill reads the meter's
       value. */
    .capacity {
        --percent-full: calc(attr(aria-valuenow type(<number>), 0) * 1%);
        margin-inline-start: calc(var(--list-row-padding-inline-start) + var(--depth));
        padding-inline: var(--spacer-4);
        font-size: var(--font-size-11);
        line-height: 1.5;
        color: var(--color-light-1);
        background: linear-gradient(
            to right,
            var(--color-pf-bulk-normal) var(--percent-full),
            rgb(0 0 0 / 0.75) var(--percent-full)
        );
        box-shadow: inset 0 0 4px black;

        &.over {
            background: var(--color-pf-bulk-exceeded);
        }
    }

    /* Tree lines, like V1: one spine down the whole nested list, under the parent's image, and a
       tick to each row's image. The spine uses the parent li's depth (the list sits in it); children are one indent
       further in. Global because the nested li is rendered by a child instance, which scoping can't see. */
    .contents,
    .subitems {
        position: relative;

        &::before {
            content: "";
            position: absolute;
            inset-inline-start: calc(var(--list-row-padding-inline-start) + var(--depth) + var(--tree-spine));
            inset-block: 0;
            border-inline-start: 1px solid var(--tree-line);
            pointer-events: none;
        }

        > :global(li > .row > .name) {
            position: relative;
        }

        > :global(li:not(.container) > .row > .name::after) {
            content: "";
            position: absolute;
            inset-inline-start: calc(var(--depth) - var(--tree-tick));
            inset-block-start: 50%;
            inline-size: var(--tree-tick);
            border-block-start: 1px solid var(--tree-line);
            pointer-events: none;
        }

        /* Like V1, a nested container's tick runs into its capacity bar rather than to its image */
        > :global(li.container > .capacity) {
            position: relative;
        }

        > :global(li.container > .capacity::before) {
            content: "";
            position: absolute;
            inset-inline-start: calc(-1 * var(--tree-tick));
            inset-block-start: 50%;
            inline-size: var(--tree-tick);
            border-block-start: 1px solid var(--tree-line);
            pointer-events: none;
        }
    }
</style>
