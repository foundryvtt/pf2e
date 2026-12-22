<script lang="ts">
    import type { ActorPF2e } from "@actor";
    import type { ActorSheetPF2eV2, ActorSheetStateV2 } from "../../v2/base.svelte.ts";
    import { buildCurrency } from "../coinage/build.ts";
    import Coinage from "../coinage/coinage.svelte";
    import { UpdateCurrencyDialog } from "../../popups/update-currency-dialog.ts";
    import { createInventoryActions } from "./actions.ts";
    import { buildInventory } from "./build.ts";
    import InventoryList from "./inventory-list.svelte";

    interface InventoryTabProps {
        sheet: ActorSheetPF2eV2<ActorPF2e>;
        data: ActorSheetStateV2;
    }

    const { sheet, data }: InventoryTabProps = $props();
    const editable = $derived(data.permissions.editable);
    const updateCoins = (mode: "add" | "remove") =>
        void new UpdateCurrencyDialog({ actor: sheet.actor, mode }).render({ force: true });

    // Built here so only the open tab pays for it. The state is replaced on every render, so these rebuild then.
    const inventory = $derived(buildInventory(data.actor));
    const currency = $derived(buildCurrency(data.actor));
    const actions = $derived(createInventoryActions(sheet, data.permissions));
</script>

<div class="inventory-tab">
    <Coinage
        {currency}
        onAdd={editable ? () => updateCoins("add") : undefined}
        onRemove={editable ? () => updateCoins("remove") : undefined}
    />
    <InventoryList
        {inventory}
        search={sheet.inventorySearch}
        {actions}
        draggable={editable || data.permissions.lootable}
    />
</div>

<style>
    /* Fills the panel so the list scrolls inside it, keeping the coins in view */
    .inventory-tab {
        display: flex;
        flex-direction: column;
        flex: 1;
        gap: var(--spacer-6);
        min-height: 0;
    }
</style>
