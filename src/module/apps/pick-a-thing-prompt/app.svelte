<script lang="ts">
    import SvelectePf2e from "@module/sheet/components/svelecte-pf2e.svelte";
    import { dropTarget, type DropData } from "@module/sheet/drop-target.ts";
    import type { SvelteAppProps } from "@module/sheet/mixin.svelte.ts";
    import type { PickableThing, PickAThingRenderContext, PickedThing } from "./app.ts";
    import { htmlQuery } from "@util";
    import { UUIDUtils } from "@util/uuid.ts";
    import { ItemPF2e } from "@item";
    import { sluggify } from "@util/misc.ts";
    import * as R from "remeda";

    const { getState, updateSelection, resolve, testAllowedDrop }: SvelteAppProps<PickAThingRenderContext> = $props();
    const data = $derived(getState());
    const { containsItems, selectMenu, allowNoSelection, includeDropZone, allowCustom } = $derived(data);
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

    // Reflect selection to main window in case its closed early
    $effect(() => updateSelection(selectedChoice));

    async function viewItem(selection: unknown) {
        if (!UUIDUtils.isItemUUID(selection)) return;
        const item = await fromUuid(selection);
        item?.sheet.render(true);
    }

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

<div class="standard-form" {@attach dropTarget({ onDrop: handleDrop, disabled: !includeDropZone })} role="form">
    <header>{data.prompt}</header>
    <section class="contents">
        {#if selectMenu}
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
                {#each data.choices as choice}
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

    {#if selectMenu || allowNoSelection}
        <div class="form-footer">
            {#if selectMenu}
                <button type="button" onclick={save}>
                    {_loc("PF2E.UI.RuleElements.ChoiceSet.SaveLabel")}
                </button>
            {/if}
            {#if allowNoSelection}
                <button type="button" onclick={() => resolve(null)}>
                    <span>{_loc("PF2E.UI.RuleElements.ChoiceSet.Decline")}</span>
                </button>
            {/if}
        </div>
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

        .contents {
            display: flex;
            flex-direction: column;
            gap: var(--spacer-8);
        }

        .form-footer {
            display: flex;
            gap: var(--spacer-8);

            button {
                flex: 1;
            }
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
