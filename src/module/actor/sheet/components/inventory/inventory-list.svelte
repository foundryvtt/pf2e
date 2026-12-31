<script lang="ts">
    import type { PhysicalItemType } from "@item/physical/types.ts";
    import RowControls from "@module/sheet/components/row-controls.svelte";
    import { rowControlsWidth, type RowControl } from "@module/sheet/components/row-controls.ts";
    import SearchInput from "@module/sheet/components/search-input.svelte";
    import ListHeader from "@module/sheet/components/list/list-header.svelte";
    import { rowNameNav } from "@module/sheet/components/list/row-nav.ts";
    import SortLabel from "@module/sheet/components/list/sort-label.svelte";
    import { compareSortValues, ListSort } from "@module/sheet/components/list/sort.svelte.ts";
    import { dragAutoscroll } from "@module/sheet/drag-autoscroll.ts";
    import type { Attachment } from "svelte/attachments";
    import type { ItemUUID } from "@common/documents/_module.mjs";
    import { inventoryRowControls } from "./controls.ts";
    import { provideListDrop } from "@module/sheet/components/list/drop.svelte.ts";
    import { createInventoryDrop } from "./drop.svelte.ts";
    import InventoryRow from "./inventory-row.svelte";
    import type { InventorySearch } from "./search.svelte.ts";
    import type { InventoryActions, InventoryData, InventoryRowData } from "./types.ts";

    interface InventoryListProps {
        inventory: InventoryData;
        /** Owned by the sheet so the query survives re-renders */
        search: InventorySearch;
        actions: InventoryActions;
        /** Rows can be dragged out */
        draggable: boolean;
        /** Hide sections with no items */
        hideEmptySections?: boolean;
    }

    const { inventory, search, actions, draggable, hideEmptySections = false }: InventoryListProps = $props();
    const uid = $props.id();

    // View-only sort, applied within each section and each open container. Reorder drops pause while it's on.
    type SortColumn = "name" | "value" | "quantity" | "bulk";
    const sort = new ListSort<SortColumn>();
    const sortValue = (row: InventoryRowData, column: SortColumn): string | number | null =>
        column === "name"
            ? row.name
            : column === "quantity"
              ? row.quantity
              : column === "bulk"
                ? row.sortValues.bulk
                : row.sortValues.value;
    const sortRows = (rows: InventoryRowData[]): InventoryRowData[] => {
        const state = sort.state;
        if (!state) return rows;
        return rows
            .toSorted((a, b) =>
                compareSortValues(sortValue(a, state.column), sortValue(b, state.column), state.direction),
            )
            .map((row) => ({ ...row, contents: sortRows(row.contents) }));
    };

    const sections = $derived(
        search
            .filter(inventory.sections)
            .filter((s) => s.rows.length > 0 || !(hideEmptySections || search.active))
            .map((s) => ({ ...s, rows: sortRows(s.rows) })),
    );

    // One drop target for the whole list. Sorted or searched views hide rows' true neighbors, so they only move
    // items into containers or out to the top level.
    const drop = createInventoryDrop(() => ({
        sections,
        reorderable: !sort.active && !search.active,
        handleDrop: actions.handleDrop,
    }));
    provideListDrop(drop);
    const headerControls = (types: PhysicalItemType[]): RowControl[] => {
        const controls: RowControl[] = [];
        const { create, browse } = actions;
        if (create) {
            controls.push({ icon: "fa-solid fa-plus", label: "PF2E.CreateItemTitle", onClick: () => create(types) });
        }
        if (browse) {
            controls.push({
                icon: "fa-solid fa-search",
                label: "PF2E.OpenInventoryBrowser",
                onClick: () => browse(types),
            });
        }
        return controls;
    };

    // Built once per render for every row (collapsed contents too, so opening a container doesn't shift the columns)
    const rowControls = $derived.by(() => {
        const entries = (rows: InventoryRowData[]): [ItemUUID, RowControl[]][] =>
            rows.flatMap((row) => [
                [row.uuid, inventoryRowControls(row, actions)],
                ...entries(row.contents),
                ...entries(row.subitems),
            ]);
        return new Map(inventory.sections.flatMap((section) => entries(section.rows)));
    });
    // Every container, nested ones included, for the row menus' move entries
    const containers = $derived.by(() => {
        const collect = (rows: InventoryRowData[]): { id: string; name: string }[] =>
            rows.flatMap((r) => [...(r.container ? [{ id: r.id, name: r.name }] : []), ...collect(r.contents)]);
        return collect(inventory.sections.flatMap((s) => s.rows));
    });
    const controlsWidth = $derived(
        rowControlsWidth(Math.max(headerControls([]).length, ...[...rowControls.values()].map((c) => c.length))),
    );
    const columns = $derived({
        value: _loc(inventory.showUnitBulkPrice ? "PF2E.Actor.Inventory.UnitTitle.Price" : "PF2E.ValueLabel"),
        quantity: _loc("PF2E.QuantityLabel"),
        bulk: _loc(
            inventory.showUnitBulkPrice ? "PF2E.Actor.Inventory.UnitTitle.Bulk" : "PF2E.Item.Physical.Bulk.Label",
        ),
    });
    const resultsLabel = $derived(_loc("PF2E.Actor.Inventory.SearchResults", { count: search.matches?.size ?? 0 }));
    // Reaches over the search box and the bulk footer, so dragging toward either still scrolls
    const autoscroll = dragAutoscroll({ scroller: (root) => root.querySelector<HTMLElement>(".sections") });

    /** The sections' scrollbar width, set on their parent so the bulk bar below can stop where the sections do */
    const scrollbarSize: Attachment<HTMLElement> = (element) => {
        const update = () =>
            element.parentElement?.style.setProperty(
                "--scrollbar-size",
                `${element.offsetWidth - element.clientWidth}px`,
            );
        const Observer = element.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
        const observer = new Observer(update);
        observer.observe(element);
        return () => observer.disconnect();
    };
</script>

<!-- The keydown handler only delegates for the row name buttons, so the wrapper stays presentational -->
<div
    class="inventory-list"
    style:--controls-width={controlsWidth}
    role="presentation"
    onkeydown={rowNameNav}
    {@attach autoscroll}
>
    <SearchInput {search} label={_loc("PF2E.Actor.Inventory.Search")} {resultsLabel} />

    <!-- Only the sections scroll. Their box is no taller than they are, so total bulk follows the last section, and
         sits at the bottom once the list is long enough to scroll. -->
    <div class="body">
        <div class="sections" {@attach scrollbarSize} {@attach actions.handleDrop ? drop.zone : undefined}>
            {#each sections as section (section.id)}
                {const empty = $derived(section.rows.length === 0)}
                <section
                    class={{ "no-value": !section.showValue, empty }}
                    data-section-id={section.id}
                    aria-labelledby="{uid}-{section.id}"
                >
                    <ListHeader
                        sticky={!empty}
                        class={drop.hit?.kind === "list" && drop.hit.id === section.id ? "drop-into" : undefined}
                    >
                        <div class="label-cell">
                            <!-- The heading is for screen reader navigation. Its button sorts by name. -->
                            <h2 id={empty ? `${uid}-${section.id}` : undefined}>
                                {#if empty}
                                    <span class="section-label">{section.label}</span>
                                {:else}
                                    <SortLabel {sort} column="name" class="section-label" id="{uid}-{section.id}">
                                        {section.label}
                                    </SortLabel>
                                {/if}
                            </h2>
                        </div>
                        <!-- An empty section is a slim header: no column labels, just its create and browse buttons -->
                        {#if !empty}
                            {#if section.showValue}
                                <SortLabel {sort} column="value" class="column-label">{columns.value}</SortLabel>
                            {/if}
                            <SortLabel {sort} column="quantity" class="column-label">{columns.quantity}</SortLabel>
                            <SortLabel {sort} column="bulk" class="column-label">{columns.bulk}</SortLabel>
                        {/if}
                        <RowControls controls={headerControls(section.types)} subject={section.label} />
                    </ListHeader>
                    {#if !empty}
                        <ul>
                            {#each section.rows as row (row.uuid)}
                                <InventoryRow
                                    {row}
                                    {actions}
                                    {rowControls}
                                    showValue={section.showValue}
                                    {columns}
                                    {draggable}
                                    {containers}
                                />
                            {/each}
                        </ul>
                    {/if}
                </section>
            {/each}
        </div>
        <footer class="bulk-total">
            <img src="icons/containers/bags/pack-leather-white-tan.webp" alt="" />
            <span>{_loc("PF2E.Actor.Inventory.TotalBulk", { bulk: inventory.bulk })}</span>
        </footer>
    </div>
</div>

<style>
    .inventory-list {
        --frame-radius: 4px;
        --row-control-gap: 0px;
        --row-control-icon-size: var(--font-size-12);
        display: flex;
        flex-direction: column;
        flex: 1;
        gap: var(--spacer-6);
        min-height: 0;

        > :global(.search input) {
            height: var(--spacer-28);
        }
    }

    /* Sections and total bulk share the space under the search */
    .body {
        display: flex;
        flex-direction: column;
        flex: 1;
        gap: var(--spacer-8);
        min-height: 0;
    }

    /* Shrinks to fit but never grows past its content */
    .sections {
        display: flex;
        flex-direction: column;
        flex: 0 1 auto;
        min-height: 0;
        overflow-y: auto;
        /* Space before the scrollbar */
        margin-inline-end: calc(-1 * var(--spacer-4));
        padding-inline-end: var(--spacer-4);
        /* Keeps a stuck header's top line a pixel off the clipping edge, or it can disappear when zoomed */
        margin-block-start: -1px;
        padding-block-start: 1px;
        /* Rounds the top corners like a stuck header's, so rows don't show past them. Clockwise from the bottom left,
           with a step up at the end to leave the scrollbar whole. */
        --corner: calc(var(--frame-radius) + 1px);
        --scrollbar: calc(100% - var(--scrollbar-size, 0px));
        --end: calc(var(--scrollbar) - var(--spacer-4));
        clip-path: shape(
            from 0 100%,
            vline to var(--corner),
            arc to var(--corner) 0.5px of var(--corner) cw,
            hline to calc(var(--end) - var(--corner)),
            arc to var(--end) var(--corner) of var(--corner) cw,
            hline to var(--scrollbar),
            vline to 0,
            hline to 100%,
            vline to 100%
        );

        > section + section {
            margin-block-start: var(--spacer-8);
        }
    }

    /* Name, value, quantity, bulk, controls: the template the rows and the shared header read */
    section {
        --list-columns: minmax(0, 1fr) 4.5rem 4rem 2.75rem var(--controls-width);
        --list-row-image-size: 1.375rem;
        --list-row-name-gap: var(--spacer-6);
        --list-row-summary-size: var(--font-size-12);
        --list-header-padding-block: 0px;
        /* The rows' padding, minus the header's border */
        --list-header-padding-inline: calc(var(--spacer-4) - 1px);
        --list-row-padding-inline-start: 0px;
        --list-row-padding-block: 0px;
        --list-row-font-size: var(--font-size-12);
        --list-row-name-size: var(--font-size-12);
        /* V1's indent for container contents and attachments */
        --list-row-indent: var(--spacer-10);
        color: var(--color-text-primary);

        &.no-value {
            --list-columns: minmax(0, 1fr) 4rem 2.75rem var(--controls-width);
        }

        /* The header and the list have separate borders, so the header can slide over the list */
        > :global(.list-header) {
            min-height: 1.625rem;
            border: 1px solid var(--table-header-border-color);
        }

        /* The padding keeps the bottom line of a header pushed to the end from being clipped when zoomed */
        &:not(.empty) {
            margin-block-end: -1px;
            border-radius: var(--frame-radius) var(--frame-radius) 0 0;
            padding-block-end: 1px;
            overflow: clip;
        }

        /* Square under its rounded border, so rows don't show in the corners while it's stuck. The outer shadow covers
           the rows just above it. */
        > :global(.list-header.sticky) {
            --list-header-inset: 0px;
            border-color: transparent;
            box-shadow:
                inset 0 0 0 100vmax var(--table-header-bg-color, transparent),
                0 -2px 0 var(--table-header-border-color);
        }

        > :global(.list-header.sticky)::before {
            content: "";
            position: absolute;
            inset: -1px;
            border: 1px solid var(--table-header-border-color);
            border-radius: var(--frame-radius) var(--frame-radius) 0 0;
            pointer-events: none;
        }

        &.empty {
            --list-columns: minmax(0, 1fr) var(--controls-width);

            > :global(.list-header) {
                border-radius: var(--frame-radius);
                background: var(--table-header-bg-color);
            }

            /* Lines up with the sort buttons' inline padding */
            .section-label {
                padding-inline-start: var(--spacer-4);
                color: var(--color-text-secondary);
                text-box: trim-both cap alphabetic;
            }
        }
    }

    /* An empty section takes items of its types out of their containers */
    section.empty :global(.list-header.drop-into) {
        outline: 2px solid var(--color-warm-2);
        outline-offset: -2px;
    }

    /* Truncates rather than running under the column labels, with room for the sort button's focus ring */
    .label-cell {
        display: flex;
        align-items: center;
        align-self: stretch;
        gap: var(--spacer-8);
        min-width: 0;
        overflow: clip;
        overflow-clip-margin: var(--spacer-4);
        white-space: nowrap;

        /* Semantic only: no box, and no heading font inherited into the button */
        h2 {
            display: contents;
            font: inherit;
        }

        .section-label,
        :global(.section-label) {
            font-family: var(--serif);
            font-size: var(--font-size-14);
            font-weight: 700;
        }
    }

    section :global(.column-label) {
        justify-self: center;
        color: var(--color-text-secondary);
    }

    /* Clipped so the last row's image follows the rounded corner */
    ul {
        margin: 0;
        padding: 0;
        border: 1px solid var(--table-header-border-color);
        border-block-start: none;
        border-radius: 0 0 var(--frame-radius) var(--frame-radius);
        overflow: clip;
    }

    /* A bar like the section headers, as in V1: the inventory's closing line. It stops short of the sections'
       scrollbar, like the sections do. */
    .bulk-total {
        display: flex;
        align-items: center;
        gap: var(--spacer-8);
        margin-inline-end: var(--scrollbar-size, 0px);
        border: 1px solid var(--table-header-border-color);
        border-radius: var(--frame-radius);
        overflow: clip;
        background: var(--table-header-bg-color);
        font-size: var(--font-size-11);
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;

        span {
            text-box: trim-both cap alphabetic;
        }

        img {
            width: var(--spacer-24);
            height: var(--spacer-24);
            border: none;
        }
    }
</style>
