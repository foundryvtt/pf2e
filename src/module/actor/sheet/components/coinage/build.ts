import type { ActorPF2e } from "@actor";
import { Coins } from "@item/physical/helpers.ts";
import type { CurrencyDenomination } from "@item/physical/types.ts";
import { COIN_DENOMINATIONS } from "@item/physical/values.ts";
import * as R from "remeda";

interface CurrencyData {
    units: { denomination: CurrencyDenomination; label: string; abbreviation: string; value: number }[];
    totalCurrency: string;
    totalWealth: string;
}

/** Coins to show: pf2e, sf2e, or gold plus credits when an actor holds both */
function buildCurrency(actor: ActorPF2e): CurrencyData {
    const currency = actor.inventory.currency;
    const coins = new Coins(R.pick(currency, COIN_DENOMINATIONS));
    const showPF2e = SYSTEM_ID === "pf2e" || COIN_DENOMINATIONS.some((d) => currency[d] > 0);
    const showSF2e = SYSTEM_ID === "sf2e" || !!currency.credits || !!currency.upb;
    const denominations: readonly CurrencyDenomination[] =
        showPF2e && showSF2e ? ["gp", "credits", "upb"] : showPF2e ? COIN_DENOMINATIONS : ["credits", "upb"];
    const values: Record<CurrencyDenomination, number> = { ...currency };
    if (showPF2e && showSF2e) values.gp = coins.goldValue;

    return {
        units: denominations.map((d) => ({
            denomination: d,
            label: _loc(CONFIG.PF2E.currencies[d]),
            abbreviation: _loc(`PF2E.CurrencyAbbreviations.${d}`),
            value: values[d],
        })),
        totalCurrency: coins.plus({ sp: currency.credits + currency.upb }).toString({ decimal: true }),
        totalWealth: actor.inventory.totalWealth.toString({ decimal: true }),
    };
}

export { buildCurrency };
export type { CurrencyData };
