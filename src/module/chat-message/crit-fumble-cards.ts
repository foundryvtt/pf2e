import type CompendiumCollection from "@client/documents/collections/compendium-collection.d.mts";
import { ChatMessagePF2e } from "./index.ts";

export class CriticalHitAndFumbleCards {
    static #rollTypes = ["attack-roll", "spell-attack-roll"];
    static #diceSoNice: boolean;
    static #setting: boolean;

    static handleDraw(message: ChatMessagePF2e): void {
        if (message.isAuthor && message.isContentVisible) {
            const type = message.flags[SYSTEM_ID].context?.type ?? "";
            const firstDie = message.rolls.at(0)?.dice[0];
            if (firstDie && firstDie.faces === 20 && this.#rollTypes.includes(type)) {
                if (firstDie.total === 20) {
                    this.#automaticDraw("critTable");
                } else if (firstDie.total === 1) {
                    this.#automaticDraw("fumbleTable");
                }
            }
        }
    }

    static #automaticDraw(table: "critTable" | "fumbleTable"): void {
        this.#diceSoNice ??= !!game.modules.get("dice-so-nice")?.active;
        if (this.#diceSoNice) {
            // Wait for the Dice So Nice roll to complete
            Hooks.once("diceSoNiceRollComplete", () => {
                void this.#drawFromTable(table, true);
            });
        } else {
            void this.#drawFromTable(table, true);
        }
    }

    static async #drawFromTable(table: "critTable" | "fumbleTable", automatic = false): Promise<void> {
        const tableId = table === "critTable" ? "FTEpsIWWVrDj0jNG" : "WzMGWMIrrPvSp75D";
        const rollTable = await game.packs
            .get<CompendiumCollection<RollTable>>("pf2e.rollable-tables", { strict: true })
            .getDocument(tableId);
        if (!rollTable) return;

        const draw = await rollTable.draw({ displayChat: false });
        const data: { roll: Roll; messageData: Partial<foundry.documents.ChatMessageSource> } = {
            roll: draw.roll,
            messageData: {},
        };
        if (automatic && !this.#diceSoNice) {
            data.messageData.sound = undefined;
        }
        await rollTable.toMessage(draw.results, data);
    }

    static appendButtons(message: ChatMessagePF2e, html: HTMLElement): void {
        this.#setting ??= game.pf2e.settings.critFumble.buttons;
        if (!this.#setting || !(message.isAuthor || game.user.isGM) || !message.isContentVisible) return;
        const type = message.flags[SYSTEM_ID].context?.type ?? "";
        if (!this.#rollTypes.includes(type)) return;

        const $critButton = $(
            `<button class="dice-total-fullDamage-btn" style="width: 22px; height:22px; font-size:10px;line-height:1px"><i class="fa-solid fa-thumbs-up" title="${_loc(
                "PF2E.CriticalHitCardButtonTitle",
            )}"></i></button>`,
        );
        const $fumbleButton = $(
            `<button class="dice-total-fullDamage-btn" style="width: 22px; height:22px; font-size:10px;line-height:1px"><i class="fa-solid fa-thumbs-down" title="${_loc(
                "PF2E.CriticalFumbleCardButtonTitle",
            )}"></i></button>`,
        );
        const $container = $(`<span class="dmgBtn-container" style="position:absolute; right:0; bottom:1px;"></span>`);
        $container.append($critButton);
        $container.append($fumbleButton);

        $critButton.on("click", (event) => {
            event.stopPropagation();
            void this.#drawFromTable("critTable");
            event.currentTarget.blur();
        });

        $fumbleButton.on("click", (event) => {
            event.stopPropagation();
            void this.#drawFromTable("fumbleTable");
            event.currentTarget.blur();
        });

        $(html).find(".dice-total").wrapInner('<span id="value"></span>').append($container);
    }
}
