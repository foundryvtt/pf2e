<script lang="ts">
    import type { ActorPF2e } from "@actor";
    import type { ActorSheetPF2eV2, ActorSheetStateV2 } from "../../v2/base.svelte.ts";
    import { createEffectActions } from "./actions.ts";
    import { buildEffects } from "./build.ts";
    import EffectList from "./effect-list.svelte";

    interface EffectsTabProps {
        sheet: ActorSheetPF2eV2<ActorPF2e>;
        data: ActorSheetStateV2;
        /** Show an afflictions section when the actor has any */
        afflictions?: boolean;
    }

    const { sheet, data, afflictions = false }: EffectsTabProps = $props();

    // Built here so only the open tab pays for it. The state is replaced on every render, so these rebuild then.
    const sections = $derived(buildEffects(data.actor, { afflictions }));
    const actions = $derived(createEffectActions(sheet, data.permissions));
</script>

<EffectList {sections} {actions} draggable={data.permissions.editable} />
