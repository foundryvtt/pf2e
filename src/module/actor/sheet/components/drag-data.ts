import type { ActorPF2e } from "@actor";

/** The actor fields V1's `_onDragStart` puts in every row's drag payload */
function actorDragData(actor: ActorPF2e): {
    actorId: string;
    actorUUID: string;
    sceneId: string | null;
    tokenId: string | null;
} {
    return {
        actorId: actor.id,
        actorUUID: actor.uuid,
        sceneId: canvas.scene?.id ?? null,
        tokenId: actor.token?.id ?? null,
    };
}

export { actorDragData };
