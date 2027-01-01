import { ActorPF2e } from "@actor";
import { getHpAdjustment } from "@actor/creature/helpers.ts";
import type { ActorUUID, ItemUUID } from "@common/documents/_module.d.mts";
import { ItemPF2e } from "@item";
import type { ChatMessagePF2e } from "@module/chat-message/index.ts";
import type { UserPF2e } from "@module/user/document.ts";
import { ErrorPF2e } from "@util";
import * as R from "remeda";
import type { ScenePF2e } from "./document.ts";
import { createSummonedEffect } from "./summon.ts";
import type { TokenDocumentPF2e } from "./token-document/document.ts";

const SPAWN_QUERY = `${SYSTEM_ID}.spawn`;

/** Create the world actor backing every spawned token. Recreating it under the same ID restores orphaned tokens. */
async function createSpawnHost(): Promise<void> {
    if (!game.user.isActiveGM || game.actors.has(CONFIG.PF2E.spawnHostId)) return;
    await ActorPF2e.create(
        {
            _id: CONFIG.PF2E.spawnHostId,
            type: "npc",
            name: _loc("PF2E.Token.Spawn.HostName"),
            ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        },
        { keepId: true },
    );
}

/**
 * Place tokens of an actor without importing it into the world. Each token carries its own copy of the actor and
 * belongs to whoever owns the origin token's actor.
 * @returns The created tokens, empty if none were placed
 */
async function spawnTokens({
    actor,
    origin,
    count = 1,
    summoned = false,
    item = null,
    message = null,
}: SpawnTokensParams): Promise<TokenDocumentPF2e<ScenePF2e>[]> {
    if (!canvas.ready) throw ErrorPF2e("No canvas");
    const scene = origin.parent;
    if (scene !== canvas.scene || !origin.object) throw ErrorPF2e("The origin token must be on the viewed scene");
    if (!origin.actor?.isOwner) {
        ui.notifications.warn(_loc("PF2E.Token.Spawn.NotOwner", { origin: origin.name }));
        return [];
    }
    if (game.paused && !game.user.isGM) {
        ui.notifications.warn("GAME.PausedWarning", { localize: true });
        return [];
    }

    // Users who can't create tokens go through a GM
    const canCreate = game.user.can("TOKEN_CREATE");
    if (!(canCreate || game.users.activeGM) || !game.actors.has(CONFIG.PF2E.spawnHostId)) {
        ui.notifications.warn(_loc("PF2E.Token.Spawn.NoGM"));
        return [];
    }
    const source = typeof actor === "string" ? await fromUuid(actor) : actor;
    if (!(source instanceof ActorPF2e)) throw ErrorPF2e("Unexpected failure retrieving actor");

    // As when an actor is dropped on the canvas, tokens start at the base elevation of the viewed level
    const level = canvas.level;
    const data = {
        ...(await createSpawnData(source, origin, { summoned, item })),
        ...(level ? { elevation: level.elevation.base, level: level.id } : {}),
    };
    const placed = await canvas.tokens.placeTokens(
        Array.from({ length: count }, () => data),
        { create: false, allowRotation: false },
    );
    if (placed.length === 0) return [];
    const placements = placed.map((t): SpawnPlacement => R.pick(t, ["x", "y", "elevation", "level"]));
    if (canCreate) {
        const created = await scene.createEmbeddedDocuments(
            "Token",
            placements.map((p) => ({ ...data, ...p })),
        );
        return created as TokenDocumentPF2e<ScenePF2e>[];
    }

    // Send only positions and references, since the GM rebuilds the token data
    const query: SpawnQueryData = {
        action: "create",
        scene: scene.id,
        origin: origin.id,
        actor: source.uuid,
        placements,
        summoned,
        item: item?.uuid ?? null,
        message: message?.id ?? null,
    };
    const ids = await queryGamemaster(query);
    return ids.flatMap((id) => scene.tokens.get(id) ?? []);
}

async function deleteSpawnedTokens(tokens: TokenDocumentPF2e[]): Promise<void> {
    const owned = tokens.filter((t) => t.flags[SYSTEM_ID].spawned && t.isOwner);
    const scene = owned.at(0)?.parent;
    if (!scene) return;
    const ids = owned.filter((t) => t.parent === scene).map((t) => t.id);
    if (game.user.can("TOKEN_DELETE")) {
        await scene.deleteEmbeddedDocuments("Token", ids);
    } else {
        await queryGamemaster({ action: "delete", scene: scene.id, tokens: ids });
    }
}

/** Ask the active GM to create or delete tokens, resolving to the IDs of those tokens */
async function queryGamemaster(query: SpawnQueryData): Promise<string[]> {
    const gamemaster = game.users.activeGM;
    if (!gamemaster) {
        ui.notifications.warn(_loc("PF2E.Token.Spawn.NoGM"));
        return [];
    }
    try {
        const ids = await gamemaster.query(SPAWN_QUERY, query, { timeout: 10_000 });
        return Array.isArray(ids) ? ids.map((id) => String(id)) : [];
    } catch (error) {
        if (error instanceof Error) ui.notifications.error(error.message);
        return [];
    }
}

/** Whether a token is backed by the spawn host. Only these get around core's delete permission. */
function isSpawned(token: Maybe<TokenDocumentPF2e>): token is TokenDocumentPF2e {
    return !!token?.flags[SYSTEM_ID].spawned && token.actorId === CONFIG.PF2E.spawnHostId && !token.actorLink;
}

/** Create or delete spawned tokens for a user who lacks the permission to */
async function handleSpawnQuery(data: unknown, { user }: { user: UserPF2e }): Promise<string[]> {
    if (!game.user.isGM) throw ErrorPF2e("Unauthorized token spawn");
    if (!isSpawnQueryData(data)) throw ErrorPF2e("Malformed token-spawn request");
    const scene = game.scenes.get(data.scene);
    if (game.paused && !user.isGM) throw ErrorPF2e("Token spawn refused while paused");

    if (data.action === "delete") {
        const tokens = data.tokens.map((id) => scene?.tokens.get(id));
        if (!scene || tokens.some((t) => !isSpawned(t) || !t.actor?.testUserPermission(user, "OWNER"))) {
            throw ErrorPF2e("Failed sanity check during token spawn");
        }
        console.debug(`${SYSTEM_NAME} System | Deleting spawned tokens for ${user.name}`);
        const deleted = await scene.deleteEmbeddedDocuments("Token", data.tokens);
        return deleted.map((t) => t.id);
    }
    const origin = scene?.tokens.get(data.origin);
    const source = await fromUuid(data.actor);
    if (
        !scene ||
        !origin?.actor?.testUserPermission(user, "OWNER") ||
        !(source instanceof ActorPF2e) ||
        !source.isOfType("npc") ||
        !source.testUserPermission(user, source.inCompendium ? "LIMITED" : "OBSERVER") ||
        data.placements.some((p) => !scene.levels.has(p.level))
    ) {
        throw ErrorPF2e("Failed sanity check during token spawn");
    }
    // The message's item has the cast rank, and is still there after a scroll is used up
    const message = game.messages.get(data.message ?? "");
    const found = message?.item ?? (data.item ? await fromUuid(data.item) : null);
    // Ignore an item that isn't the summoner's
    const item = found instanceof ItemPF2e && found.actor?.id === origin.actor.id ? found : null;
    console.debug(`${SYSTEM_NAME} System | Spawning tokens for ${user.name}`);
    const tokenData = await createSpawnData(source, origin, { summoned: data.summoned, item });
    const created = await scene.createEmbeddedDocuments(
        "Token",
        data.placements.map((p) => ({ ...tokenData, ...R.pick(p, ["x", "y", "elevation", "level"]) })),
    );
    return created.map((t) => t.id);
}

/** Token data carrying a complete copy of an actor in its delta */
async function createSpawnData(
    source: ActorPF2e,
    origin: TokenDocumentPF2e<ScenePF2e>,
    { summoned, item = null }: { summoned: boolean; item?: ItemPF2e | null },
): Promise<DeepPartial<foundry.documents.TokenSource>> {
    const token = await source.getTokenDocument({}, { parent: origin.parent });
    const actor = source.toObject();
    if (summoned && actor.type === "npc") {
        const traits = actor.system.traits.value;
        for (const trait of ["minion", "summoned"] as const) {
            if (!traits.includes(trait)) traits.push(trait);
        }
        actor.system.details.alliance = origin.actor?.alliance ?? null;
        const summon = item?.isOfType("action", "feat", "spell") ? item.system.summon : null;
        if (summon && "uuids" in summon && summon.adjustment) {
            const { attributes, details } = actor.system;
            // Data preparation adjusts only the maximum
            attributes.hp.value +=
                getHpAdjustment(details.level.value, summon.adjustment) -
                getHpAdjustment(details.level.value, attributes.adjustment);
            attributes.adjustment = summon.adjustment;
        }
        if (origin.actor) actor.items.push(createSummonedEffect(origin.actor, origin.uuid, item));
    }
    const tokenSource = R.omit(token.toObject(), ["_id"]);
    return {
        ...tokenSource,
        actorId: CONFIG.PF2E.spawnHostId,
        actorLink: false,
        flags: fu.mergeObject(
            tokenSource.flags,
            { [SYSTEM_ID]: { spawned: source.sourceId ?? source.uuid } },
            { inplace: false },
        ),
        delta: {
            ...R.pick(actor, ["name", "type", "img", "system", "items", "effects", "flags"]),
            ownership: fu.deepClone(origin.actor?._source.ownership ?? {}),
        },
    };
}

function isSpawnQueryData(data: unknown): data is SpawnQueryData {
    if (!R.isPlainObject(data) || typeof data.scene !== "string") return false;
    if (data.action === "delete") {
        return Array.isArray(data.tokens) && data.tokens.length > 0 && data.tokens.every((t) => typeof t === "string");
    }
    return (
        data.action === "create" &&
        typeof data.summoned === "boolean" &&
        (data.item === null || typeof data.item === "string") &&
        (data.message === null || typeof data.message === "string") &&
        typeof data.origin === "string" &&
        typeof data.actor === "string" &&
        Array.isArray(data.placements) &&
        data.placements.length > 0 &&
        data.placements.every(
            (p: unknown) =>
                R.isPlainObject(p) &&
                Number.isFinite(p.x) &&
                Number.isFinite(p.y) &&
                Number.isFinite(p.elevation) &&
                typeof p.level === "string",
        )
    );
}

interface SpawnTokensParams {
    /** The actor to spawn, or its UUID, which may point into a compendium */
    actor: ActorPF2e | ActorUUID;
    /** The token of the creature responsible, on the viewed scene */
    origin: TokenDocumentPF2e<ScenePF2e>;
    count?: number;
    /** Whether to add the summoned effect, the minion and summoned traits, and the origin's alliance */
    summoned?: boolean;
    /** The item doing the summoning, for the elite/weak adjustment and the effect's origin and duration */
    item?: ItemPF2e | null;
    /** The chat message the item was used from */
    message?: ChatMessagePF2e | null;
}

type SpawnPlacement = Pick<foundry.documents.TokenSource, "x" | "y" | "elevation" | "level">;

type SpawnQueryData =
    | {
          action: "create";
          scene: string;
          origin: string;
          actor: ActorUUID;
          placements: SpawnPlacement[];
          summoned: boolean;
          item: ItemUUID | null;
          message: string | null;
      }
    | { action: "delete"; scene: string; tokens: string[] };

export { createSpawnHost, deleteSpawnedTokens, handleSpawnQuery, SPAWN_QUERY, spawnTokens };
