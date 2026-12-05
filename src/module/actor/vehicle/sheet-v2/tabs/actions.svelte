<script lang="ts">
    import AbilityList from "@actor/sheet/components/abilities/ability-list.svelte";
    import { createAbilityActions } from "@actor/sheet/components/abilities/actions.ts";
    import { buildAbilities } from "@actor/sheet/components/abilities/build.ts";
    import { createRollOptionToggleActions } from "@actor/sheet/components/toggles/actions.ts";
    import { buildToggles } from "@actor/sheet/components/toggles/build.ts";
    import RollOptionToggles from "@actor/sheet/components/toggles/roll-option-toggles.svelte";
    import type { VehicleSheetState, VehicleSheetV2 } from "../sheet.ts";

    interface ActionsProps {
        sheet: VehicleSheetV2;
        data: VehicleSheetState;
    }

    const { sheet, data }: ActionsProps = $props();
    const editable = $derived(data.permissions.editable);

    // The state is replaced on every render, so these rebuild then
    const sections = $derived(buildAbilities(data.actor));
    const toggles = $derived(buildToggles(data.actor, "actions"));
    const actions = $derived(createAbilityActions(sheet, data.permissions));
    const toggleActions = $derived(createRollOptionToggleActions(sheet, data.permissions));
</script>

<AbilityList {sections} {actions} draggable={editable}>
    {#snippet header()}
        <RollOptionToggles {toggles} actions={toggleActions} draggable={editable} />
    {/snippet}
</AbilityList>
