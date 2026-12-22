<script lang="ts">
    import NumberInput from "./number-input.svelte";

    interface StepperProps {
        value: string | number;
        /** Localized name of the stepped field, e.g. "Quantity" */
        field: string;
        /** Localized name of the field's owner, e.g. the item, completing the button labels */
        subject: string;
        /** Omitted when the value can't be edited */
        onStep?: (delta: number) => unknown;
        /** Makes the value a typed number input, storing the new value and resolving to what's stored */
        onSet?: (value: number) => Promise<unknown>;
        /** The typed input's lower bound */
        min?: number;
    }

    const { value, field, subject, onStep, onSet, min }: StepperProps = $props();

    // Shift steps by 5, Ctrl/Cmd by 10. The hint is a native title: a styled tooltip on two buttons in every row is
    // too much.
    const controlKey = fh.interaction.KeyboardManager.CONTROL_KEY_STRING;
    const stepSize = (event: MouseEvent) => (event.ctrlKey || event.metaKey ? 10 : event.shiftKey ? 5 : 1);
    const hint = (direction: "Decrease" | "Increase") =>
        ["Click", "ShiftClick", "ControlClick"]
            // Command on a Mac, where Control-click is a right-click
            .map((k) => _loc(`PF2E.Actor.Inventory.ItemQuantity.${direction}.${k}`, { key: controlKey }))
            .join("\n");
</script>

<span class="stepper">
    {#if onStep}
        <button
            type="button"
            class="flat"
            aria-label="{_loc('PF2E.Actor.Inventory.ItemQuantity.Decrease.Label')} {field}: {subject}"
            title={hint("Decrease")}
            onclick={(event) => onStep(-stepSize(event))}
        >
            <i class="fa-solid fa-minus" aria-hidden="true"></i>
        </button>
    {/if}
    {#if onSet && typeof value === "number"}
        <NumberInput class="value" {value} {min} aria-label="{field}: {subject}" onCommit={onSet} />
    {:else}
        <span class="value">
            <span class="sr-only">{field}:</span>
            {value}
        </span>
    {/if}
    {#if onStep}
        <button
            type="button"
            class="flat"
            aria-label="{_loc('PF2E.Actor.Inventory.ItemQuantity.Increase.Label')} {field}: {subject}"
            title={hint("Increase")}
            onclick={(event) => onStep(stepSize(event))}
        >
            <i class="fa-solid fa-plus" aria-hidden="true"></i>
        </button>
    {/if}
</span>

<style>
    .stepper {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: var(--spacer-2);

        .value,
        :global(input.value) {
            min-width: 1.5em;
            text-align: center;
        }

        /* Grows with its digits. Plain text until hovered or focused, when it takes core's field look, so the row
           stays quiet but the value still shows it can be typed in. */
        :global(input.value) {
            /* Content sizing adds about 1ch of caret room on top of this, so two digits fit */
            field-sizing: content;
            min-inline-size: 2.5ch;
            height: auto;
            padding: 0;
            border-color: transparent;
            background: none;
            font: inherit;

            /* The border follows the text color: core's field fill alone is lost on a striped row */
            &:hover,
            &:focus {
                border-color: alpha(from currentColor / 0.5);
                background: var(--input-background-color);
            }
        }

        button {
            padding: 0;
            width: var(--spacer-16);
            font-size: var(--font-size-10);
            color: var(--color-text-secondary);
        }
    }
</style>
