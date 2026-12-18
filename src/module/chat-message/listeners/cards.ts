import { ActorPF2e } from "@actor";
import { craftItem, craftSpellConsumable } from "@actor/character/crafting/helpers.ts";
import type { CharacterStrike } from "@actor/character/data.ts";
import { ElementalBlast } from "@actor/character/elemental-blast.ts";
import type { AttackAction } from "@actor/data/base.ts";
import { SaveType } from "@actor/types.ts";
import { SAVE_TYPES } from "@actor/values.ts";
import type { Rolled } from "@client/dice/roll.d.mts";
import { PhysicalItemPF2e, type ItemPF2e } from "@item";
import { isSpellConsumableUUID } from "@item/consumable/spell-consumables.ts";
import { placeRegionFromItem } from "@item/helpers.ts";
import { Coins } from "@item/physical/helpers.ts";
import { CAST_A_SPELL_OPTION } from "@item/spell/values.ts";
import { isCombinationFirearmLoaded } from "@item/weapon/helpers.ts";
import { eventToRollParams } from "@module/sheet/helpers.ts";
import { effectTraits } from "@scripts/config/traits.ts";
import { onRepairChatCardEvent } from "@system/action-macros/crafting/repair.ts";
import { CheckRoll } from "@system/check/index.ts";
import { CheckDC, DEGREE_OF_SUCCESS } from "@system/degree-of-success.ts";
import { CheckDCReference } from "@system/statistic/index.ts";
import {
    ErrorPF2e,
    createHTMLElement,
    htmlClosest,
    htmlQuery,
    htmlQueryAll,
    objectHasKey,
    sluggify,
    tupleHasValue,
} from "@util";
import { ChatMessagePF2e, CheckContextChatFlag } from "../index.ts";

function isCharacterStrike(attack: AttackAction): attack is CharacterStrike {
    return "combinationUsage" in attack;
}

class ChatCards {
    static #lastClick = 0;

    static listen(message: ChatMessagePF2e, html: HTMLElement): void {
        const selector = ["a[data-action], button[data-action], .collapsed[data-action=expand-description]"].join(",");
        for (const button of htmlQueryAll<HTMLButtonElement>(html, selector)) {
            button.addEventListener("click", async (event) => this.#onClickButton({ message, event, html, button }));
        }
    }

    /** Firearm follow-up strike and critical fusion picker on combination melee attack messages. */
    static appendCombinationActions(message: ChatMessagePF2e, html: HTMLElement): void {
        if (!(message.isAuthor || game.user.isGM) || !message.isContentVisible) return;

        const roll = message.rolls.find((r): r is Rolled<CheckRoll> => r instanceof CheckRoll);
        if (!roll || roll.options.action !== "strike") return;

        const attack = message._attack;
        if (!attack || !isCharacterStrike(attack) || !attack.item.isMelee) return;
        const ranged = attack.combinationUsage;
        if (!ranged) return;

        const buttons = htmlQuery(html, ".message-buttons");
        if (!buttons) return;

        const weapon = attack.item;
        const loaded = isCombinationFirearmLoaded(weapon);
        const degree = roll.degreeOfSuccess;
        const hit = degree === null || degree >= DEGREE_OF_SUCCESS.SUCCESS;

        if (loaded && hit) {
            const context = message.flags[SYSTEM_ID].context;
            const meleeMAP =
                context && "mapIncreases" in context && tupleHasValue([0, 1, 2], context.mapIncreases)
                    ? context.mapIncreases
                    : 0;
            const fireMAP = meleeMAP === 0 ? 1 : 2;
            const fire = document.createElement("button");
            fire.type = "button";
            fire.dataset.action = "strike-combination-fire";
            fire.textContent = `${_loc("PF2E.Item.Weapon.Combination.RangedStrike")} ${_loc(
                "PF2E.MAPAbbreviationLabel",
                {
                    penalty: ranged.variants[fireMAP].penalty,
                },
            )}`;
            buttons.after(createHTMLElement("div", { classes: ["message-buttons"], children: [fire] }));
        }

        if (!weapon.traits.has("critical-fusion")) return;
        const context = message.flags[SYSTEM_ID].context;
        const options = new Set(context && "options" in context ? (context.options ?? []) : []);
        if (!weapon.actor.synthetics.criticalSpecializations.standard.some((cs) => cs(weapon, options))) return;

        const heading = createHTMLElement("header", { children: [_loc("PF2E.Item.Weapon.CriticalFusion.Prompt")] });
        const select = document.createElement("select");
        select.addEventListener("click", (event) => event.stopPropagation());
        select.addEventListener("pointerdown", (event) => event.stopPropagation());
        const groupLabel = (group: string | null, fallback: string): string =>
            group && objectHasKey(CONFIG.PF2E.weaponGroups, group) ? _loc(CONFIG.PF2E.weaponGroups[group]) : fallback;
        for (const [value, label] of [
            ["", groupLabel(weapon.group, _loc("PF2E.Item.Weapon.MeleeUsage.Label"))],
            ["ranged", groupLabel(ranged.item.group, _loc("PF2E.Item.Weapon.RangedUsage.Label"))],
            ["momentum", _loc("PF2E.Item.Weapon.CriticalFusion.Momentum")],
        ]) {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            option.disabled = value !== "" && !loaded;
            select.append(option);
        }

        buttons.before(createHTMLElement("div", { classes: ["critical-fusion"], children: [heading, select] }));
    }

    static async #onClickButton({ message, event, html, button }: OnClickButtonParams): Promise<void> {
        const currentTime = Date.now();
        if (currentTime - this.#lastClick < 500) return;
        this.#lastClick = currentTime;

        // Extract card data
        const action = button.dataset.action ?? "";

        // Get the actor and item from the chat message
        const item = message.item;
        const actor = item?.actor ?? message.actor;
        if (!actor) return;

        // Confirm roll permission
        if (!actor.isOwner && !["spell-save", "expand-description", "roll-area-save"].includes(action)) {
            return;
        }

        // Handle attacks
        const attack = message._attack;
        if (attack?.type === "strike" && action?.startsWith("strike-")) {
            const context = (
                message.rolls.some((r) => r instanceof CheckRoll) ? (message.flags[SYSTEM_ID].context ?? null) : null
            ) as CheckContextChatFlag | null;
            const mapIncreases =
                context && "mapIncreases" in context && tupleHasValue([0, 1, 2], context.mapIncreases)
                    ? context.mapIncreases
                    : null;
            const altUsage = context && "altUsage" in context ? context.altUsage : null;
            const target = message.target?.token?.object ?? null;
            const rollArgs = { event, altUsage, mapIncreases, checkContext: context, target };

            switch (sluggify(action ?? "")) {
                case "strike-attack":
                    attack.variants[0].roll(rollArgs);
                    return;
                case "strike-attack2":
                    attack.variants[1].roll(rollArgs);
                    return;
                case "strike-attack3":
                    attack.variants[2].roll(rollArgs);
                    return;
                case "strike-damage": {
                    const method = button.dataset.outcome === "success" ? "damage" : "critical";
                    const fusionEl = htmlQuery(html, ".critical-fusion select");
                    const fusion =
                        fusionEl && fu.isElementInstanceOf(fusionEl, HTMLSelectElement) ? fusionEl.value : "";
                    const options =
                        method === "critical" && (fusion === "ranged" || fusion === "momentum")
                            ? [`critical-fusion:${fusion}`]
                            : [];
                    attack[method]?.({ ...rollArgs, options });
                    return;
                }
                case "strike-combination-fire": {
                    if (!isCharacterStrike(attack)) return;
                    const ranged = attack.combinationUsage;
                    if (!ranged) return;
                    if (!isCombinationFirearmLoaded(attack.item)) {
                        ui.notifications.warn(
                            _loc("PF2E.Strike.Ranged.NoAmmo", { weapon: attack.item.name, actor: actor.name }),
                        );
                        return;
                    }
                    const fireMAP = mapIncreases === 0 || mapIncreases === null ? 1 : 2;
                    ranged.variants[fireMAP].roll({ event, target });
                    return;
                }
            }
        }

        if (action === "expand-description") {
            const element = htmlClosest(button, ".description, .collapsed");
            if (element && "autoCollapse" in element.dataset) {
                element.classList.remove("collapsed");
                const shadow = element.nextElementSibling;
                if (shadow?.classList.contains("shadow")) {
                    shadow.remove();
                }
                delete button.dataset.tooltip;
                delete button.dataset.action;
                game.tooltip.deactivate();
                element.scrollIntoView({ behavior: "smooth", block: "center" });
            } else if (element && item) {
                // temporary support for the old way involving dom replacement
                // todo: remove in a future release
                element.innerHTML = (await item.getDescription()).value;
                element.scrollIntoView({ behavior: "smooth", block: "center" });
            }
            return;
        }

        // Handle everything else
        if (item) {
            const spell = item.isOfType("spell") ? item : item.isOfType("consumable") ? item.embeddedSpell : null;

            switch (action) {
                case "spell-attack":
                    await spell?.rollAttack(event);
                    return;
                case "spell-attack-2":
                    await spell?.rollAttack(event, 2);
                    return;
                case "spell-attack-3":
                    await spell?.rollAttack(event, 3);
                    return;
                case "spell-damage":
                    spell?.rollDamage(event);
                    return;
                case "spell-save": {
                    const saveType = button.dataset.save;
                    const dcValue = Number(button.dataset.dc ?? "NaN");
                    const dc = Number.isInteger(dcValue) ? { value: Number(dcValue) } : null;
                    if (!tupleHasValue(SAVE_TYPES, saveType)) {
                        throw ErrorPF2e(`"${saveType}" is not a recognized save type`);
                    }
                    return this.#rollActorSaves({ event, saveType, origin: actor, item, dc });
                }
                case "affliction-save":
                    if (item?.isOfType("affliction")) {
                        item.rollRecovery();
                    }
                    return;
                case "spell-counteract":
                    spell?.rollCounteract(event);
                    return;
                case "spell-template":
                    spell?.placeTemplate(message);
                    return;
                case "spell-template-clear": {
                    const regionIds = canvas.scene?.regions.filter((t) => t.message === message).map((t) => t.id) ?? [];
                    button.disabled = true;
                    await canvas.scene?.deleteEmbeddedDocuments("Region", regionIds);
                    button.disabled = false;
                    return;
                }
                case "spell-variant": {
                    const actualCast = !!message.flags[SYSTEM_ID].origin?.rollOptions?.includes(CAST_A_SPELL_OPTION);
                    const castRank = Number(htmlQuery(html, "div.chat-card")?.dataset.castRank) || 1;
                    const overlayIds = button.dataset.overlayIds?.split(",").map((id) => id.trim());
                    if (overlayIds) {
                        const variantSpell = spell?.loadVariant({ overlayIds, castRank });
                        if (variantSpell) {
                            const data = { castRank };
                            const variantMessage = await variantSpell.toMessage(null, {
                                actualCast,
                                data,
                                create: false,
                            });
                            if (variantMessage) {
                                const whisper = message._source.whisper;
                                const changes = variantMessage.clone({ whisper }).toObject();
                                await message.update(changes);
                            }
                        }
                    } else if (spell) {
                        const originalSpell = spell.loadBaseVariant();
                        const restoredMessage = await originalSpell.toMessage(null, { actualCast, create: false });
                        if (restoredMessage) {
                            const whisper = message._source.whisper;
                            const changes = restoredMessage.clone({ whisper }).toObject();
                            await message.update(changes);
                        }
                    }
                    return;
                }
                case "consume": {
                    // Consumable usage
                    if (item.isOfType("consumable")) {
                        item.consume();
                    } else if (item.isOfType("melee")) {
                        // Button is from an NPC attack effect
                        const consumable = actor.items.get(button.dataset.item ?? "");
                        if (consumable?.isOfType("consumable")) {
                            const oldQuant = consumable.quantity;
                            const consumableString = _loc("TYPES.Item.consumable");
                            const toReplace = `${consumable.name} - ${consumableString} (${oldQuant})`;
                            await consumable.consume();
                            const currentQuant = oldQuant === 1 ? 0 : consumable.quantity;
                            let flavor = message.flavor.replace(
                                toReplace,
                                `${consumable.name} - ${consumableString} (${currentQuant})`,
                            );
                            if (currentQuant === 0) {
                                const buttonStr = `>${_loc("PF2E.Item.Consumable.Uses.Use")}</button>`;
                                flavor = flavor?.replace(buttonStr, ` disabled${buttonStr}`);
                            }
                            await message.update({ flavor });
                            message.render(true);
                        }
                    }
                    return;
                }
                case "elemental-blast-damage": {
                    if (!actor.isOfType("character")) return;
                    const roll = message.rolls.find(
                        (r): r is Rolled<CheckRoll> => r instanceof CheckRoll && r.options.action === "elemental-blast",
                    );
                    const checkContext = (
                        roll ? (message.flags[SYSTEM_ID].context ?? null) : null
                    ) as CheckContextChatFlag | null;
                    const outcome = button.dataset.outcome === "success" ? "success" : "criticalSuccess";
                    const [element, damageType, meleeOrRanged, actionCost]: (string | undefined)[] =
                        roll?.options.identifier?.split(".") ?? [];
                    if (objectHasKey(effectTraits, element) && objectHasKey(CONFIG.PF2E.damageTypes, damageType)) {
                        await new ElementalBlast(actor).damage({
                            element,
                            damageType,
                            melee: meleeOrRanged === "melee",
                            actionCost: Number(actionCost) || 1,
                            checkContext,
                            outcome,
                            event,
                        });
                    }
                    return;
                }
                case "roll-area-save": {
                    const context = message.flags[SYSTEM_ID].context;
                    // Fall back to the live strike for messages created in 8.2.0 or earlier
                    const dc =
                        (tupleHasValue(["area-fire", "auto-fire"], context?.type) ? context.dc : null) ??
                        (attack && "statistic" in attack ? attack.statistic.dc : null);
                    return this.#rollActorSaves({ event, saveType: "reflex", origin: actor, item, dc });
                }
                case "roll-area-damage":
                    attack?.damage?.({ event });
                    return;
                case "place-area-template": {
                    const context = message.flags[SYSTEM_ID].context;
                    const area = tupleHasValue(["area-fire", "auto-fire"], context?.type) ? context.area : null;
                    if (area) placeRegionFromItem(area, { item, message });
                    return;
                }
            }
        } else if (action && actor.isOfType("character", "npc")) {
            const buttonGroup = htmlClosest(button, ".chat-card, .message-buttons");
            const physicalItem = await (async (): Promise<PhysicalItemPF2e | null> => {
                const itemUuid = buttonGroup?.dataset.itemUuid ?? "";
                const maybeItem = await fromUuid(itemUuid);
                return maybeItem instanceof PhysicalItemPF2e ? maybeItem : null;
            })();
            const quantity = Number(buttonGroup?.dataset.craftingQuantity) || 1;

            if (action === "repair-item" && buttonGroup) {
                await onRepairChatCardEvent(event, message, buttonGroup);
            } else if (physicalItem && action === "pay-crafting-costs") {
                const quantity = Number(buttonGroup?.dataset.craftingQuantity) || 1;
                const craftingCost = Coins.fromPrice(physicalItem.price, quantity);
                const coinsToRemove = button.classList.contains("full") ? craftingCost : craftingCost.scale(0.5);
                if (!(await actor.inventory.removeCoins(coinsToRemove))) {
                    ui.notifications.warn(_loc("PF2E.Actions.Craft.Warning.InsufficientCoins"));
                    return;
                }

                if (isSpellConsumableUUID(physicalItem.uuid) && physicalItem.isOfType("consumable")) {
                    craftSpellConsumable(physicalItem, quantity, actor);
                    ChatMessagePF2e.create({
                        author: game.user.id,
                        content: _loc("PF2E.Actions.Craft.Information.PayAndReceive", {
                            actorName: actor.name,
                            cost: coinsToRemove.toString(),
                            quantity: quantity,
                            itemName: physicalItem.name,
                        }),
                        speaker: { alias: actor.name },
                    });
                    return;
                }

                const itemObject = physicalItem.toObject();
                itemObject.system.quantity = quantity;

                const result = await actor.addToInventory(itemObject, undefined);
                if (!result) {
                    ui.notifications.warn(_loc("PF2E.Actions.Craft.Warning.CantAddItem"));
                    return;
                }

                ChatMessagePF2e.create({
                    author: game.user.id,
                    content: _loc("PF2E.Actions.Craft.Information.LoseMaterials", {
                        actorName: actor.name,
                        cost: coinsToRemove.toString(),
                        quantity: quantity,
                        itemName: physicalItem.name,
                    }),
                    speaker: { alias: actor.name },
                });
            } else if (physicalItem && action === "lose-materials") {
                const craftingCost = Coins.fromPrice(physicalItem.price, quantity);
                const materialCosts = craftingCost.scale(0.5);
                const coinsToRemove = materialCosts.scale(0.1);
                if (!(await actor.inventory.removeCoins(coinsToRemove))) {
                    ui.notifications.warn(_loc("PF2E.Actions.Craft.Warning.InsufficientCoins"));
                } else {
                    ChatMessagePF2e.create({
                        author: game.user.id,
                        content: _loc("PF2E.Actions.Craft.Information.PayAndReceive", {
                            actorName: actor.name,
                            cost: coinsToRemove.toString(),
                        }),
                        speaker: { alias: actor.name },
                    });
                }
            } else if (action === "receieve-crafting-item" && physicalItem) {
                if (isSpellConsumableUUID(physicalItem.uuid) && physicalItem.isOfType("consumable")) {
                    return craftSpellConsumable(physicalItem, quantity, actor);
                } else {
                    return craftItem(physicalItem, quantity, actor);
                }
            }
        } else if (action === "army-strike-damage" && actor.isOfType("army")) {
            // todo: remove when StrikeData is a more generalized structure that supports non-items,
            // and we can do army strikes via actor.system.actions
            const roll = message.rolls.find(
                (r): r is Rolled<CheckRoll> => r instanceof CheckRoll && r.options.action === "army-strike",
            );
            const checkContext = (
                roll ? (message.flags[SYSTEM_ID].context ?? null) : null
            ) as CheckContextChatFlag | null;
            const action = button.dataset.outcome === "success" ? "damage" : "critical";
            const strike = actor.strikes[roll?.options.identifier ?? ""];
            strike?.[action]({ checkContext, event });
        }
    }

    /**
     * Apply rolled dice damage to the token or tokens which are currently controlled.
     * This allows for damage to be scaled by a multiplier to account for healing, critical hits, or resistance
     */
    static async #rollActorSaves({ event, saveType, origin, item, dc }: RollActorSavesParams): Promise<void> {
        const tokens = game.user.getActiveTokens();
        if (tokens.length === 0) {
            ui.notifications.error("PF2E.ErrorMessage.NoTokenSelected", { localize: true });
            return;
        }

        for (const token of tokens) {
            const save = token.actor?.saves?.[saveType];
            if (!save) return;

            save.check.roll({ ...eventToRollParams(event, { type: "check" }), dc, item, origin });
        }
    }
}

interface OnClickButtonParams {
    message: ChatMessagePF2e;
    event: PointerEvent;
    html: HTMLElement;
    button: HTMLButtonElement;
}

interface RollActorSavesParams {
    event: PointerEvent;
    saveType: SaveType;
    origin: ActorPF2e;
    item: ItemPF2e<ActorPF2e>;
    dc: CheckDC | CheckDCReference | null;
}

export { ChatCards };
