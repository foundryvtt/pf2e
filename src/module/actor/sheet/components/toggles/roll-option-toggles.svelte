<script lang="ts">
    import SheetSection from "../layout/sheet-section.svelte";
    import type { RollOptionToggleActions, RollOptionToggleData } from "./types.ts";

    interface RollOptionTogglesProps {
        toggles: RollOptionToggleData[];
        /** Omitted when the user can't change toggles */
        actions?: RollOptionToggleActions;
        /** Toggles can be dragged to the hotbar */
        draggable: boolean;
    }

    const { toggles, actions, draggable }: RollOptionTogglesProps = $props();
    const uid = $props.id();

    const selected = (toggle: RollOptionToggleData) => toggle.suboptions.find((s) => s.selected)?.value ?? null;

    /** Inputs show the stored state afterward, in case the change was rejected */
    async function change(
        toggle: RollOptionToggleData,
        checked: boolean,
        suboption: string | null,
        row: HTMLElement,
    ): Promise<void> {
        if (!actions) return;
        const state = await actions.toggle(toggle, checked, suboption);
        const checkbox = row.querySelector<HTMLInputElement>("input[type=checkbox]");
        const select = row.querySelector<HTMLSelectElement>("select");
        if (checkbox) checkbox.checked = state.checked;
        if (select && state.suboption) select.value = state.suboption;
    }

    function onDragStart(event: DragEvent, toggle: RollOptionToggleData): void {
        event.stopPropagation();
        event.dataTransfer?.setData("text/plain", JSON.stringify(toggle.dragData));
    }
</script>

{#if toggles.length > 0}
    <SheetSection label={_loc("PF2E.TogglesLabel")} hideHeading>
        <ul class="roll-option-toggles">
            {#each toggles as toggle, index (toggle.key)}
                {const canDrag = $derived(draggable && !!toggle.dragData)}
                <li
                    draggable={canDrag ? true : undefined}
                    ondragstart={canDrag ? (event) => onDragStart(event, toggle) : undefined}
                >
                    {#if toggle.alwaysActive}
                        <span class="label">{toggle.label}</span>
                    {:else}
                        <label class={{ "unchecked-disabled": !toggle.checked && !toggle.enabled }}>
                            <input
                                type="checkbox"
                                id="{uid}-{index}-checked"
                                checked={toggle.checked}
                                disabled={!actions || !toggle.enabled}
                                onchange={(event) =>
                                    change(
                                        toggle,
                                        event.currentTarget.checked,
                                        selected(toggle),
                                        event.currentTarget.closest("li") ?? event.currentTarget,
                                    )
                                }
                            />
                            <span>{toggle.label}</span>
                        </label>
                    {/if}
                    {#if toggle.suboptions.length > 0}
                        <select
                            id="{uid}-{index}-suboption"
                            aria-label={toggle.label}
                            disabled={!actions || toggle.suboptions.length === 1}
                            value={selected(toggle)}
                            onchange={(event) =>
                                change(
                                    toggle,
                                    toggle.checked,
                                    event.currentTarget.value,
                                    event.currentTarget.closest("li") ?? event.currentTarget,
                                )
                            }
                        >
                            {#each toggle.suboptions as suboption (suboption.value)}
                                <option value={suboption.value}>{suboption.label}</option>
                            {/each}
                        </select>
                    {/if}
                </li>
            {/each}
        </ul>
    </SheetSection>
{/if}

<style>
    ul {
        display: flex;
        flex-direction: column;
        gap: var(--spacer-2);
        margin: 0;
        border: 1px solid var(--table-header-border-color);
        border-radius: 4px;
        padding: var(--spacer-4) var(--spacer-8);
    }

    li {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--spacer-4) var(--spacer-8);
        margin: 0;
        list-style: none;
    }

    label {
        display: flex;
        align-items: center;
        gap: var(--spacer-4);

        &.unchecked-disabled {
            color: var(--color-text-secondary);
        }

        input {
            margin: 0;
        }
    }

    /* As tall as a list row's small buttons, and only as wide as its longest option */
    select {
        width: auto;
        height: var(--spacer-20);
        min-height: 0;
        padding-block: 0;
        padding-inline: var(--spacer-4) var(--spacer-17);
        font-size: var(--font-size-13);
    }
</style>
