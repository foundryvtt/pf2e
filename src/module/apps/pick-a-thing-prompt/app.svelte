<script lang="ts">
    import type { ActorUUID, ItemUUID } from "@common/documents/_module.mjs";
    import ItemTraits from "@module/sheet/components/item-traits.svelte";
    import ListHeader from "@module/sheet/components/list/list-header.svelte";
    import RowControls from "@module/sheet/components/row-controls.svelte";
    import SearchInput from "@module/sheet/components/search-input.svelte";
    import SvelectePf2e from "@module/sheet/components/svelecte-pf2e.svelte";
    import { dropTarget, type DropData } from "@module/sheet/drop-target.ts";
    import type { SvelteAppProps } from "@module/sheet/mixin.svelte.ts";
    import type { PickableThing, PickAThingRenderContext, PickedThing } from "./app.ts";
    import { htmlQuery } from "@util";
    import { UUIDUtils } from "@util/uuid.ts";
    import { ItemPF2e } from "@item";
    import { rowNameNav } from "@module/sheet/components/list/row-nav.ts";
    import { sluggify } from "@util/misc.ts";
    import * as R from "remeda";
    import type { Attachment } from "svelte/attachments";
    import { on } from "svelte/events";

    const { getState, search, updateSelection, resolve, testAllowedDrop }: SvelteAppProps<PickAThingRenderContext> =
        $props();
    const data = $derived(getState());
    const { containsItems, selectMenu, list, allowNoSelection, includeDropZone, allowCustom } = $derived(data);
    const uid = $props.id();
    let droppedOption: PickableThing | null = $state(null);

    // Select specific options, unused for buttons
    let selectedIndex: string | number | null = $state(null);
    let selectWrapper: HTMLElement | null = $state(null);
    const selectedChoice: PickedThing | null = $derived.by(() => {
        if (selectedIndex === null) return null;
        if (selectedIndex === "bonus") return droppedOption;
        if (typeof selectedIndex === "string" && selectedIndex.startsWith("custom:")) {
            const label = selectedIndex.slice("custom:".length);
            return { value: label, label, custom: true };
        }
        return data.choices[Number(selectedIndex)];
    });

    const customProps = $derived(
        allowCustom
            ? {
                  creatable: true,
                  // Default "," delimiter would commit the entry mid-typing
                  delimiter: "",
                  // Keep typed text in the input when focus moves to Save
                  resetOnBlur: false,
                  createHandler: ({ inputValue }: { inputValue: string }) => {
                      const text = inputValue.trim();
                      return { value: `custom:${text}`, label: text };
                  },
                  i18n: {
                      createRowLabel: (value: string) => _loc("PF2E.UI.RuleElements.ChoiceSet.AddCustom", { value }),
                  },
              }
            : {},
    );

    // The select cannot handle complex value objects, so we use index or bonus instead
    const selectChoices = $derived.by(() => {
        if (!selectMenu) return [];
        const allOptions = data.choices.map((c, index) => ({ value: index, label: c.label, group: c.group }));

        type SelectOption = { value: number | "bonus"; label: string } | { label: string; options: SelectOption[] };
        const groups = R.groupBy(allOptions, (c) => c.group ?? "");
        const options: SelectOption[] = groups[""] ?? [];
        for (const [key, value] of Object.entries(groups)) {
            if (key === "") continue;
            options.push({ label: key, options: value });
        }
        if (droppedOption) options.push({ value: "bonus", label: droppedOption.label });
        return options;
    });

    function save(): void {
        if (allowCustom && !selectedChoice) {
            const input = selectWrapper ? htmlQuery<HTMLInputElement>(selectWrapper, "input.sv-input--text") : null;
            const text = input?.value.trim().replace(/\s+/g, " ");
            if (text) return resolve({ value: text, label: text, custom: true });
        }
        resolve(selectedChoice);
    }

    // Ungrouped choices first, then each group in the order it first appears
    const listGroups = $derived.by(() => {
        if (!list) return [];
        const matches = search.matches;
        const groups = new Map<string, { index: number; choice: PickableThing }[]>([["", []]]);
        for (const [index, choice] of data.choices.entries()) {
            const key = choice.group ?? "";
            const rows = groups.get(key) ?? [];
            groups.set(key, rows);
            if (!matches || matches.has(String(index))) rows.push({ index, choice });
        }
        return [...groups].filter(([, rows]) => rows.length > 0).map(([label, rows]) => ({ label, rows }));
    });
    const matchCount = $derived(search.matches?.size ?? data.choices.length);

    // Reflect selection to main window in case its closed early
    $effect(() => updateSelection(selectedChoice));

    async function viewItem(selection: unknown) {
        if (!UUIDUtils.isItemUUID(selection)) return;
        const item = await fromUuid(selection);
        item?.sheet.render(true);
    }

    function isSheetUUID(value: unknown): value is ActorUUID | ItemUUID {
        if (typeof value !== "string") return false;
        try {
            const type = fu.parseUuid(value)?.type;
            return type === "Actor" || type === "Item";
        } catch {
            return false;
        }
    }

    async function viewSheet(uuid: ActorUUID | ItemUUID) {
        const doc = await fromUuid<Actor | Item>(uuid);
        doc?.sheet?.render(true);
    }

    const arrowNav: Attachment<HTMLElement> = (node) =>
        on(node, "keydown", (event) => {
            const field = node.querySelector<HTMLElement>("search input");
            const first = node.querySelector<HTMLElement>("[data-row-name]");
            const [from, to] =
                event.key === "ArrowDown" ? [field, first] : event.key === "ArrowUp" ? [first, field] : [];
            if (from && to && event.target === from) {
                event.preventDefault();
                to.focus();
            } else {
                rowNameNav(event);
            }
        });

    // Mounting runs before the app inserts its element into the page, so focus a frame later
    const focusSearch: Attachment<HTMLElement> = (node) => {
        const frame = requestAnimationFrame(() => node.querySelector("input")?.focus());
        return () => cancelAnimationFrame(frame);
    };

    async function handleDrop(dropped: DropData) {
        if (dropped.type !== "Item") {
            ui.notifications.error("Only an item can be dropped here.");
            return;
        }
        const droppedItem = await ItemPF2e.fromDropData(dropped);
        if (!droppedItem || !testAllowedDrop(droppedItem)) return;

        // Drop accepted: Add to button list or select menu
        const slugsAsValues =
            containsItems && data.choices.length > 0 && data.choices.every((c) => !UUIDUtils.isItemUUID(c.value));

        droppedOption = {
            value: slugsAsValues ? (droppedItem.slug ?? sluggify(droppedItem.id)) : droppedItem.uuid,
            label: droppedItem.name,
        };
    }
</script>

<div
    class={["standard-form", { "list-layout": list }]}
    {@attach dropTarget({ onDrop: handleDrop, disabled: !includeDropZone })}
    {@attach list ? arrowNav : undefined}
    role="form"
    data-tooltip-class={list ? "pf2e" : undefined}
>
    <header>{data.prompt}</header>
    {#if list}
        <hr />
        <search {@attach focusSearch}>
            <SearchInput
                {search}
                label={_loc("PF2E.UI.RuleElements.ChoiceSet.Search")}
                resultsLabel={_loc("PF2E.UI.RuleElements.ChoiceSet.SearchResults", { count: matchCount })}
            />
        </search>
    {/if}
    <section class="contents">
        {#if list}
            {#if search.active && matchCount === 0}
                <p class="no-matches">{_loc("PF2E.UI.RuleElements.ChoiceSet.NoMatches")}</p>
            {/if}
            <ul class="choice-list">
                {#each listGroups as group, groupIndex (group.label)}
                    {#if group.label}
                        <li class="choice-group">
                            <ListHeader>
                                <!-- A heading so screen readers can jump between groups -->
                                <h3 id="{uid}-group-{groupIndex}">{group.label}</h3>
                            </ListHeader>
                            <ul aria-labelledby="{uid}-group-{groupIndex}">
                                {#each group.rows as row (row.index)}
                                    {@render choiceRow(row.choice)}
                                {/each}
                            </ul>
                        </li>
                    {:else}
                        {#each group.rows as row (row.index)}
                            {@render choiceRow(row.choice)}
                        {/each}
                    {/if}
                {/each}
                {#if droppedOption}
                    {@render choiceRow(droppedOption)}
                {/if}
            </ul>
        {:else if selectMenu}
            <div class="choice choice-select" bind:this={selectWrapper}>
                <SvelectePf2e options={selectChoices} labelField="label" bind:value={selectedIndex} {...customProps} />
                {#if containsItems}
                    <button
                        type="button"
                        class="item-info icon fa-solid fa-info-circle"
                        disabled={!selectedIndex}
                        data-tooltip
                        aria-label={_loc(
                            `PF2E.UI.RuleElements.ChoiceSet.ViewItem.${selectedIndex ? "Tooltip" : "Disabled"}`,
                        )}
                        onclick={() => viewItem(selectedChoice?.value)}
                    ></button>
                {/if}
            </div>
        {:else}
            <section class="choice-buttons">
                {#each data.choices as choice, index (index)}
                    {@render choiceButton(choice)}
                {/each}
                {#if droppedOption}
                    {@render choiceButton(droppedOption)}
                {/if}
            </section>
        {/if}
        {#if includeDropZone && !droppedOption}
            <div class="drop-zone with-image">
                <i
                    class="fa-solid fa-fw fa-info-circle"
                    inert
                    data-tooltip
                    aria-label={_loc("PF2E.UI.RuleElements.ChoiceSet.DragHomebrewItem")}
                ></i>
                <span>{_loc("PF2E.UI.RuleElements.ChoiceSet.HomebrewItem")}</span>
            </div>
        {/if}
    </section>

    {#if selectMenu}
        <button type="button" onclick={save}>
            {_loc("PF2E.UI.RuleElements.ChoiceSet.SaveLabel")}
        </button>
    {:else if allowNoSelection}
        <button type="button" data-action="close">
            <span>{_loc("PF2E.UI.RuleElements.ChoiceSet.Decline")}</span>
        </button>
    {/if}
</div>

{#snippet choiceButton(choice: PickableThing)}
    {const value = $derived(choice.value)}
    <div class="choice">
        <button class="select-button" type="button" onclick={() => resolve(choice)}>
            {#if choice.img}<img src={choice.img} alt="" />{/if}
            <span>{choice.label}</span>
        </button>
        {#if UUIDUtils.isItemUUID(value)}
            <button
                type="button"
                class="item-info icon fa-solid fa-info-circle"
                data-tooltip
                aria-label={_loc("PF2E.UI.RuleElements.ChoiceSet.ViewItem.Tooltip")}
                onclick={() => viewItem(value)}
            ></button>
        {/if}
    </div>
{/snippet}

{#snippet choiceRow(choice: PickableThing)}
    {const value = $derived(choice.value)}
    <li class="choice-row">
        <button
            class="flat choice-button"
            type="button"
            data-row-name
            data-keyboard-focus="true"
            onclick={() => resolve(choice)}
        >
            {#if choice.img}<img src={choice.img} alt="" loading="lazy" />{/if}
            <span class="choice-text">
                <span class="choice-heading">
                    <span class="choice-label">{choice.label}</span>
                    {#if choice.detail}<span class="choice-detail">{choice.detail}</span>{/if}
                </span>
                <ItemTraits rarity={choice.rarity} size={choice.size} traits={choice.traits} />
            </span>
        </button>
        {#if isSheetUUID(value)}
            <RowControls
                controls={[
                    {
                        icon: "fa-solid fa-info-circle",
                        label: "PF2E.UI.RuleElements.ChoiceSet.ViewSheet",
                        onClick: () => viewSheet(value),
                    },
                ]}
                subject={choice.label}
            />
        {/if}
    </li>
{/snippet}

<style>
    .standard-form {
        --border-color: var(--sub);

        header {
            border-bottom: 1px solid var(--color-tabs-border);
            text-align: center;
            font-size: var(--font-size-18);
        }

        .choice-select {
            min-width: 16rem;
        }

        &.list-layout {
            flex: 1;
            gap: var(--spacer-8);
            min-height: 0;
            padding-block-start: var(--spacer-8);

            > :not(.contents),
            .contents > :not(.choice-list) {
                margin-inline: var(--spacer-8);
            }

            > :last-child:not(.contents),
            .contents:last-child > .drop-zone {
                margin-block-end: var(--spacer-8);
            }

            header {
                border-bottom: none;
                text-wrap: balance;
            }

            hr {
                margin-block: 0;
            }

            .contents {
                flex: 1;
                min-height: 0;
            }
        }

        search {
            display: flex;
            flex-direction: column;
            gap: var(--spacer-4);
        }

        .no-matches {
            color: var(--color-text-secondary);
            font-style: italic;
            margin-block: 0;
            padding-block: var(--spacer-4);
        }

        /* ListHeader typography */
        .choice-list {
            --list-header-font-family: var(--sans-serif);
            --list-header-font-weight: 500;
            --list-header-line-height: 1.75;
            --list-header-padding-block: var(--spacer-4);
            --list-header-padding-inline: var(--spacer-8);
            flex: 1;
            list-style: none;
            margin: 0;
            min-height: 0;
            overflow-y: auto;
            padding: 0;
            scrollbar-gutter: stable;
            /* Rows focused from below scroll in under the sticky group heading rather than behind it */
            scroll-padding-block-start: calc(
                var(--font-size-12) * var(--list-header-line-height) + 2 * var(--list-header-padding-block) + 1px
            );

            ul {
                list-style: none;
                margin: 0;
                padding: 0;
            }
        }

        /* Semantic only, ListHeader supplies the typography */
        .choice-group h3 {
            border: none;
            font: inherit;
            font-weight: 700;
            margin: 0;
            padding: 0;
            text-wrap: balance;
        }

        /* Off-screen rows skip layout and keep their measured height */
        .choice-row {
            align-items: center;
            contain-intrinsic-size: auto calc(2rem + 2 * var(--spacer-4));
            content-visibility: auto;
            display: flex;
            gap: var(--spacer-4);
            padding-inline-end: var(--spacer-8);

            /* Zero specificity so the hover highlight overrides the stripe */
            &:where(:nth-child(even of .choice-row)) {
                background-color: var(--table-row-color-even);
            }

            &:hover,
            &:has(:global(:focus-visible)) {
                background-color: var(--table-row-color-highlight);
            }

            /* Drawn inside the row, as content-visibility clips anything outside it */
            &:has(> .choice-button:focus-visible) {
                outline: 2px solid var(--color-warm-2);
                outline-offset: -2px;
            }
        }

        .choice-button {
            align-items: center;
            display: flex;
            flex: 1;
            gap: var(--spacer-8);
            min-height: calc(2rem + 2 * var(--spacer-4));
            min-width: 0;
            padding-block: var(--spacer-4);
            padding-inline: var(--spacer-8);
            text-align: start;
            transition-property: color, text-shadow, box-shadow, outline;

            &:hover,
            &:focus,
            &:active {
                background: none;
            }

            &:focus-visible {
                box-shadow: none;
                outline: none;
            }

            img {
                flex-shrink: 0;
                height: auto;
                width: 2rem;
            }
        }

        .choice-text {
            display: flex;
            flex-direction: column;
            gap: var(--spacer-2);
            min-width: 0;

            /* Core turns off pointer events inside buttons, which the tag tooltips need */
            :global {
                .tags {
                    margin: 0;
                    row-gap: var(--spacer-2);
                }

                .tag {
                    height: var(--spacer-17);
                    line-height: 95%;
                    pointer-events: auto;
                }
            }
        }

        .choice-heading {
            align-items: baseline;
            display: flex;
            flex-wrap: wrap;
            gap: 0 var(--spacer-4);
        }

        .choice-label {
            overflow-wrap: anywhere;
        }

        .choice-detail {
            color: var(--color-text-secondary);
            font-size: var(--font-size-12);
        }

        .contents {
            display: flex;
            flex-direction: column;
            gap: var(--spacer-8);
        }

        .choice {
            align-items: center;
            display: flex;
            gap: var(--spacer-8);
            width: 100%;
        }

        .choice-buttons {
            align-items: center;
            display: flex;
            flex-direction: column;
            gap: var(--spacer-8);

            .select-button {
                display: flex;
                justify-content: flex-start;
                width: 100%;
                img {
                    border: 1px solid #444;
                    height: 1.6em;
                    margin-right: 0.5em;
                }
            }
        }

        .item-info {
            --button-size: var(--font-size-24);
            border: 1px solid var(--border-color);
            justify-content: center;
            width: var(--font-size-24);
            min-width: unset;
        }

        .drop-zone {
            align-items: center;
            border: 1px solid var(--border-color);
            border-radius: 3px;
            color: var(--color-text-secondary);
            cursor: default;
            display: flex;
            line-height: 1.75rem;
            padding: var(--spacer-1) var(--spacer-6);

            i {
                align-items: center;
                border: 1px solid var(--border-color);
                border-radius: 2px;
                display: flex;
                height: 1.6em;
                justify-content: center;
                margin-right: 0.5em;
                width: 1.6em;

                &:after {
                    font-size: var(--font-size-20);
                }
            }

            span {
                flex: 1;
            }
        }
    }
</style>
