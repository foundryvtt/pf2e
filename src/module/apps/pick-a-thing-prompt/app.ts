import type { ApplicationV2 } from "@client/applications/api/_module.mjs";
import { ItemPF2e } from "@item";
import { SvelteApplicationMixin, SvelteApplicationRenderContext } from "@module/sheet/mixin.svelte.ts";
import { Predicate } from "@system/predication.ts";
import Root from "./app.svelte";

class PickAThingPrompt<TThing extends ThingValue> extends SvelteApplicationMixin<
    AbstractConstructorOf<ApplicationV2> & { DEFAULT_OPTIONS: DeepPartial<PickAThingPromptConfiguration> }
>(fa.api.ApplicationV2) {
    constructor(data: PickAThingPromptConfiguration<TThing>) {
        super(data);
        this.item = data.item;
        this.prompt = data.prompt;
        this.choices = data.choices ?? [];
        this.containsItems = !!data.containsItems;
        this.allowedDrops = this.containsItems ? (data.allowedDrops ?? null) : null;
        this.allowNoSelection = !!data.allowNoSelection;
        this.allowCustom = !!data.allowCustom;
        this.options.window.title = data.title;
    }

    static override DEFAULT_OPTIONS = {
        window: {
            icon: "fa-solid fa-question-circle",
        },
    };

    protected root = Root;

    #resolve?: SelectionCallback<TThing>;

    item: ItemPF2e;

    /** The prompt statement to present the user in this application's window */
    prompt: string;

    choices: PickableThing<TThing>[];

    /** Does this choice set contain items? If true, an item-drop zone may be added */
    containsItems: boolean;

    /** A predicate validating a dragged & dropped item selection */
    allowedDrops: AllowedDrops | null;

    allowNoSelection: boolean;

    /** Whether the user can type in their own choice */
    allowCustom: boolean;

    /** The current value, which is used in the resolve when it closes */
    selection: PickedThing<TThing> | null = null;

    protected override async _prepareContext(): Promise<PickAThingRenderContext<TThing>> {
        return {
            foundryApp: this,
            updateSelection: (result) => {
                this.selection = result;
            },
            resolve: (result) => {
                this.selection = result;
                this.close();
            },
            testAllowedDrop: (droppedItem) => {
                if (!this.allowedDrops) return false;
                const { label, predicate } = this.allowedDrops;

                const isAllowed = !!predicate.test(droppedItem.getRollOptions("item"));
                if (!isAllowed) {
                    ui.notifications.error(
                        _loc("PF2E.Item.ABC.InvalidDrop", {
                            badType: droppedItem.name,
                            goodType: _loc(label ?? ""),
                        }),
                    );
                }
                return isAllowed;
            },
            state: {
                prompt: this.prompt,
                includeDropZone: !!this.allowedDrops,
                allowNoSelection: this.allowNoSelection,
                allowCustom: this.allowCustom,
                selectMenu: this.allowCustom || this.choices.length > 9,
                containsItems: this.containsItems,
                choices: this.choices,
            },
        };
    }

    /** Return early if there is only one choice */
    async resolveSelection(): Promise<PickedThing<TThing> | null> {
        const firstChoice = this.choices.at(0);
        if (!this.allowedDrops && !this.allowCustom && firstChoice && this.choices.length === 1) {
            return firstChoice;
        }

        this.render(true);
        return new Promise((resolve) => {
            this.#resolve = resolve;
        });
    }

    protected override _onClose(options: fa.ApplicationClosingOptions): void {
        this.#resolve?.(this.selection);
        super._onClose(options);
    }
}

type ThingValue = string | number | object;

/** A predicate validating a dragged & dropped item selection, with a label naming what is allowed */
interface AllowedDrops {
    label: string | null;
    predicate: Predicate;
}

interface PickAThingPromptConfiguration<
    TThing extends ThingValue = ThingValue,
> extends DeepPartial<fa.ApplicationConfiguration> {
    prompt: string;
    item: ItemPF2e;
    title: string;
    containsItems?: boolean;
    choices: PickableThing<TThing>[];
    allowedDrops?: AllowedDrops | null;
    allowNoSelection?: boolean;
    allowCustom?: boolean;
}

interface PickableThing<T extends ThingValue = ThingValue> {
    value: T;
    label: string;
    img?: string;
    predicate?: Predicate;
    /** The select option group to put this under if the control used is a select */
    group?: string;
}

/** A resolved selection, which may be an entry the user typed in */
interface PickedThing<T extends ThingValue = ThingValue> extends PickableThing<T> {
    custom?: boolean;
}

type SelectionCallback<T extends ThingValue> = (selection: PickedThing<T> | null) => void;

interface PickAThingState<T extends ThingValue = ThingValue> {
    prompt: string;
    includeDropZone: boolean;
    allowNoSelection: boolean;
    allowCustom: boolean;
    selectMenu: boolean;
    containsItems: boolean;
    choices: PickableThing<T>[];
}

interface PickAThingRenderContext<T extends ThingValue = ThingValue> extends SvelteApplicationRenderContext {
    foundryApp: PickAThingPrompt<T>;
    updateSelection: SelectionCallback<T>;
    resolve: SelectionCallback<T>;
    testAllowedDrop: (option: ItemPF2e) => boolean;
    state: PickAThingState<T>;
}

export { PickAThingPrompt };
export type { PickableThing, PickAThingRenderContext, PickAThingState, PickedThing };
