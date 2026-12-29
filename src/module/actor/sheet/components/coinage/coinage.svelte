<script lang="ts">
    import InlineIconButton from "@module/sheet/components/inline-icon-button.svelte";
    import type { CurrencyDenomination } from "@item/physical/types.ts";
    import type { CurrencyData } from "./build.ts";

    interface CoinageProps {
        currency: CurrencyData;
        /** Omitted actions hide their buttons */
        onAdd?: () => void;
        onRemove?: () => void;
    }

    const { currency, onAdd, onRemove }: CoinageProps = $props();
    const uid = $props.id();

    const currencyIcons = `systems/${SYSTEM_ID}/icons/equipment/treasure/currency`;
    const images: Record<CurrencyDenomination, string> = {
        pp: `${currencyIcons}/platinum-pieces.webp`,
        gp: `${currencyIcons}/gold-pieces.webp`,
        sp: `${currencyIcons}/silver-pieces.webp`,
        cp: `${currencyIcons}/copper-pieces.webp`,
        credits: "icons/sundries/gaming/playing-cards-grey.webp",
        upb: `${currencyIcons}/upb.webp`,
    };
</script>

<section class="coin-summary" aria-labelledby="{uid}-label">
    <div class="denominations">
        <h2 id="{uid}-label">{_loc("PF2E.CurrencyLabel")}</h2>
        <ul>
            {#each currency.units as unit (unit.denomination)}
                <li data-tooltip={unit.label}>
                    <img src={images[unit.denomination]} alt="" />
                    <span class="value">{unit.value}</span>
                    <span class="unit" aria-hidden="true">{unit.abbreviation}</span>
                    <span class="sr-only">{unit.label}</span>
                </li>
            {/each}
        </ul>
        <div class="actions">
            {#if onAdd}
                <InlineIconButton
                    icon="fa-solid fa-plus"
                    data-tooltip="PF2E.AddCoinsTitle"
                    aria-label={_loc("PF2E.AddCoinsTitle")}
                    onclick={onAdd}
                />
            {/if}
            {#if onRemove}
                <InlineIconButton
                    icon="fa-solid fa-minus"
                    data-tooltip="PF2E.RemoveCoinsTitle"
                    aria-label={_loc("PF2E.RemoveCoinsTitle")}
                    onclick={onRemove}
                />
            {/if}
        </div>
    </div>
    <dl class="totals">
        <div>
            <dt>{_loc("PF2E.TotalCurrency")}</dt>
            <dd>{currency.totalCurrency}</dd>
        </div>
        <div>
            <dt>{_loc("PF2E.TotalWealth")}</dt>
            <dd>{currency.totalWealth}</dd>
        </div>
    </dl>
</section>

<style>
    .coin-summary {
        border: 1px solid var(--table-header-border-color);
        border-radius: 4px;
        padding-inline: var(--spacer-8);
    }

    .denominations {
        display: flex;
        align-items: center;
        gap: var(--spacer-12);
        padding-block: var(--spacer-2);

        h2 {
            margin: 0;
            border: none;
            font-size: var(--font-size-14);
        }

        ul {
            display: flex;
            gap: var(--spacer-12);
            margin: 0;
            padding: 0;
            list-style: none;
        }

        /* Core gives every li but the last a bottom margin */
        li {
            display: flex;
            align-items: center;
            gap: var(--spacer-4);
            margin: 0;
        }

        img {
            width: var(--spacer-24);
            height: var(--spacer-24);
            border: none;
        }

        .value {
            font-weight: bold;
            font-variant-numeric: tabular-nums;
        }

        .unit {
            font-size: var(--font-size-10);
            text-transform: uppercase;
            color: var(--color-text-secondary);
        }

        .actions {
            display: flex;
            gap: var(--spacer-4);
            margin-inline-start: auto;
        }
    }

    /* On a narrow sheet the two totals wrap as whole units rather than breaking their labels */
    .totals {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: var(--spacer-2) var(--spacer-12);
        margin: 0;
        border-block-start: 1px solid var(--table-header-border-color);
        padding-block: var(--spacer-2);

        div {
            display: flex;
            align-items: baseline;
            gap: var(--spacer-6);
            white-space: nowrap;
        }

        /* Core gives every dt a text shadow */
        dt {
            font-size: var(--font-size-11);
            line-height: 1;
            font-weight: normal;
            text-shadow: none;
            text-transform: uppercase;
            color: var(--color-text-secondary);
        }

        dd {
            margin: 0;
            line-height: var(--spacer-20);
            font-weight: bold;
            font-variant-numeric: tabular-nums;
        }
    }
</style>
