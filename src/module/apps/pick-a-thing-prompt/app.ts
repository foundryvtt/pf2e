import type { ApplicationV2 } from "@client/applications/api/_module.mjs";
import type { ActorPF2e } from "@actor";
import type { ActorUUID, ItemUUID } from "@common/documents/_module.mjs";
import { ItemPF2e } from "@item";
import type { TraitChatData } from "@item/base/data/index.ts";
import type { Rarity, Size } from "@module/data.ts";
import { TextSearch } from "@module/sheet/components/text-search.svelte.ts";
import { SvelteApplicationMixin, SvelteApplicationRenderContext } from "@module/sheet/mixin.svelte.ts";
import { Predicate } from "@system/predication.ts";
import Root from "./app.svelte";

class PickAThingPrompt<TThing extends ThingValue> extends SvelteApplicationMixin<
    AbstractConstructorOf<ApplicationV2> & { DEFAULT_OPTIONS: DeepPartial<PickAThingPromptConfiguration> }
>(fa.api.ApplicationV2) {
    constructor(data: PickAThingPromptConfiguration<TThing>) {
        super(data);
        this.item = data.item ?? null;
        this.prompt = data.prompt;
        this.choices = data.choices ?? [];
        this.containsItems = !!data.containsItems;
        this.allowedDrops = this.containsItems ? (data.allowedDrops ?? null) : null;
        this.allowNoSelection = !!data.allowNoSelection;
        this.allowCustom = !!data.allowCustom;
        this.list = data.layout === "list";
        this.loadDocument = data.loadDocument ?? ((uuid) => fromUuid<ActorPF2e | ItemPF2e>(uuid));
        this.options.window.title = data.title;
    }

    static override DEFAULT_OPTIONS = {
        window: {
            icon: "fa-solid fa-question-circle",
        },
    };

    protected root = Root;

    #resolve?: SelectionCallback<TThing>;

    item: ItemPF2e | null;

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

    list: boolean;

    /** Loads a choice's document to open its sheet in the list layout */
    loadDocument: DocumentLoader;

    #search = new TextSearch<PickAThingSearchDoc>({
        fields: ["label", "originalName", "detail", "tags"],
        matcher: "substring",
        minLength: 1,
    });

    /** The current value, which is used in the resolve when it closes */
    selection: PickedThing<TThing> | null = null;

    protected override _initializeApplicationOptions(
        options: Partial<PickAThingPromptConfiguration>,
    ): fa.ApplicationConfiguration {
        const initialized = super._initializeApplicationOptions(options);
        // A fixed size, as auto height would grow the window to fit every choice
        if (options.layout === "list") {
            initialized.position.width = options.position?.width ?? 400;
            initialized.position.height = options.position?.height ?? 600;
            initialized.window.contentClasses = [...(initialized.window.contentClasses ?? []), "compact"];
        }
        return initialized;
    }

    protected override async _prepareContext(): Promise<PickAThingRenderContext<TThing>> {
        this.#search.index(
            this.choices.map((choice, index) => ({
                id: String(index),
                label: choice.label,
                originalName: choice.originalName ?? "",
                detail: choice.detail ?? "",
                tags: tagLabels(choice).join(" "),
            })),
        );
        return {
            foundryApp: this,
            search: this.#search,
            updateSelection: (result) => {
                this.selection = result;
            },
            resolve: (result) => {
                this.selection = result;
                this.close();
            },
            loadDocument: this.loadDocument,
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
                selectMenu: !this.list && (this.allowCustom || this.choices.length > 9),
                list: this.list,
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

function tagLabels(choice: PickableThing): string[] {
    const rarity = choice.rarity && choice.rarity !== "common" ? [_loc(CONFIG.PF2E.rarityTraits[choice.rarity])] : [];
    const size = choice.size ? [_loc(CONFIG.PF2E.actorSizes[choice.size])] : [];
    return [...rarity, ...size, ...(choice.traits ?? []).filter((t) => !t.mystified).map((t) => t.label)];
}

type DocumentLoader = (uuid: ActorUUID | ItemUUID) => Promise<ActorPF2e | ItemPF2e | null>;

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
    item?: ItemPF2e | null;
    title: string;
    containsItems?: boolean;
    choices: PickableThing<TThing>[];
    allowedDrops?: AllowedDrops | null;
    allowNoSelection?: boolean;
    allowCustom?: boolean;
    /** Present the choices as a searchable, grouped, scrolling list instead of buttons or a select menu */
    layout?: "list";
    loadDocument?: DocumentLoader;
}

interface PickableThing<T extends ThingValue = ThingValue> {
    value: T;
    label: string;
    /** The untranslated label, which Babele provides, for searching in the list layout */
    originalName?: string;
    img?: string;
    predicate?: Predicate;
    /** The group to put this under in the select menu or list layout */
    group?: string;
    /** Secondary text under the label, shown only in the list layout */
    detail?: string;
    traits?: TraitChatData[];
    rarity?: Rarity;
    size?: Size;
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
    list: boolean;
    containsItems: boolean;
    choices: PickableThing<T>[];
}

interface PickAThingSearchDoc {
    id: string;
    label: string;
    originalName: string;
    detail: string;
    tags: string;
}

interface PickAThingRenderContext<T extends ThingValue = ThingValue> extends SvelteApplicationRenderContext {
    foundryApp: PickAThingPrompt<T>;
    search: TextSearch<PickAThingSearchDoc>;
    updateSelection: SelectionCallback<T>;
    resolve: SelectionCallback<T>;
    loadDocument: DocumentLoader;
    testAllowedDrop: (option: ItemPF2e) => boolean;
    state: PickAThingState<T>;
}

export { PickAThingPrompt };
export type { PickableThing, PickAThingRenderContext, PickAThingState, PickedThing };
