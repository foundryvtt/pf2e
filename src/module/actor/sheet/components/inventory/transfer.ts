import type { ActorPF2e } from "@actor";
import type { PhysicalItemPF2e } from "@item";
import { transferCredits } from "@item/physical/helpers.ts";
import { TradeDialog } from "@module/apps/trade-dialog/app.svelte.ts";
import { ErrorPF2e } from "@util";
import { ItemTransferDialog } from "../../popups/item-transfer-dialog.ts";

/** Move a physical item to another actor, trading or purchasing where that applies */
async function moveItemBetweenActors(
    event: DragEvent,
    item: PhysicalItemPF2e,
    recipient: ActorPF2e,
    context: { containerId?: string | null } = {},
): Promise<void> {
    const sourceActor = item.actor;
    if (!sourceActor) throw ErrorPF2e("Unexpected missing actor");
    if (await attemptTrade(event, item, recipient)) return;

    const containerId = context.containerId ?? undefined;
    const stackable = !!recipient.inventory.findStackableItem(item._source, { containerId });
    const mode = sourceActor.isOfType("loot") && sourceActor.isMerchant ? "purchase" : "move";
    if (mode === "purchase" && item.isOfType("backpack") && item.contents.size) {
        ui.notifications.error("PF2E.ErrorMessage.CantPurchaseContainerWithItems", { localize: true });
        return;
    }

    const result = await ItemTransferDialog.wait({ item, recipient, lockStack: !stackable, mode });
    if (!result) return;

    // Moving all of a non-credstick's credits moves the item instead
    const [resultMode, quantity] =
        result.mode === "credits" &&
        item.system.slug !== "credstick" &&
        result.quantity >= item.system.price.value.credits
            ? ["move", 1]
            : [result.mode, result.quantity];

    if (resultMode === "credits") {
        await transferCredits({ targetActor: recipient, item, quantity });
    } else {
        await sourceActor.transferItemToActor(
            recipient,
            item as PhysicalItemPF2e<ActorPF2e>,
            quantity,
            containerId,
            result.newStack,
            resultMode === "purchase",
        );
    }
}

/** Returns whether a trade request was sent, or the trade is blocked by reach */
async function attemptTrade(event: DragEvent, item: PhysicalItemPF2e, recipient: ActorPF2e): Promise<boolean> {
    if (game.user.isGM || recipient.isLootableBy(game.user)) return false;
    const selfActor = item.actor;
    if (!selfActor?.isOfType("character", "npc")) return false;
    const traderUser = game.users
        .filter((u) => u.active && !u.isSelf && recipient.testUserPermission(u, "OWNER"))
        .sort((a, b) => Number(a.isGM) - Number(b.isGM))[0];

    const args = {
        self: { actor: selfActor, item, gift: event.shiftKey },
        trader: { user: traderUser, actor: recipient },
    };
    if (!TradeDialog.canTrade(args)) return false;
    if (game.pf2e.settings.automation.reachEnforcement.has("merchants")) {
        const traderTokens = recipient.getActiveTokens(true, false);
        const selfReach = selfActor.system.attributes.reach.manipulate;
        const traderReach = args.trader.actor.system.attributes.reach.manipulate;
        const inReach = selfActor.getActiveTokens(true, false).some((selfToken) =>
            traderTokens.some((traderToken) => {
                const distance = selfToken.distanceTo(traderToken);
                return selfReach >= distance && traderReach >= distance;
            }),
        );
        if (!inReach) return true;
    }
    void TradeDialog.requestTrade(args);
    return true;
}

export { moveItemBetweenActors };
