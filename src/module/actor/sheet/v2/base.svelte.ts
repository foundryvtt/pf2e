import type { ActorPF2e } from "@actor";
import { iterateAllItems } from "@actor/helpers.ts";
import { InventorySearch } from "@actor/sheet/components/inventory/search.svelte.ts";
import { moveItemBetweenActors } from "@actor/sheet/components/inventory/transfer.ts";
import type { ImageFilePath } from "@common/constants.d.mts";
import type { Folder } from "@client/documents/_module.d.mts";
import { ItemPF2e, SpellPF2e } from "@item";
import type { EffectTrait } from "@item/abstract-effect/types.ts";
import { SpellcastingItemCreator } from "@item/consumable/apps/spellcasting-item-creator/app.ts";
import { spellConsumableCategoriesFor } from "@item/consumable/spell-consumables.ts";
import { itemIsOfType } from "@item/helpers.ts";
import { sizeItemForActor } from "@item/physical/helpers.ts";
import type { DropCanvasItemData } from "@module/canvas/drop-canvas-data.ts";
import { isDropHandled } from "@module/sheet/drop-target.ts";
import { eventToRollParams } from "@module/sheet/helpers.ts";
import { SvelteApplicationMixin, type SvelteApplicationRenderContext } from "@module/sheet/mixin.svelte.ts";
import { DamageRoll } from "@system/damage/roll.ts";
import { TagSelectorBasic, type SelectableTagField } from "@system/tag-selector/index.ts";
import { TextEditorPF2e } from "@system/text-editor.ts";
import { ErrorPF2e, tupleHasValue } from "@util";
import * as R from "remeda";
import { IWREditor } from "../popups/iwr-editor.ts";

/** A tab in the sheet's navigation */
interface SheetTabData {
    id: string;
    label: string;
    /** A Font Awesome icon class, or `action-glyph` for the one-action glyph */
    icon?: string;
}

interface SheetTabsConfiguration extends fa.ApplicationTabsConfiguration {
    tabs: SheetTabData[];
}

/** What the current user may do on this sheet. Components read these, never `game.user`. */
interface SheetPermissions {
    /** The sheet allows edits (core `isEditable`: owner, not in a locked compendium) */
    editable: boolean;
    owner: boolean;
    /** Limited permission and nothing higher */
    limited: boolean;
    /** Not an owner, but may take and deposit items */
    lootable: boolean;
    observer: boolean;
}

interface ActorSheetStateV2 {
    /** The same actor each render. Reading it from the state reruns whatever is built from it. */
    actor: ActorPF2e;
    permissions: SheetPermissions;
    tabs: SheetTabData[];
    activeTab: string;
    name: string;
    img: ImageFilePath;
}

interface ActorSheetContextV2<TActor extends ActorPF2e = ActorPF2e>
    extends fa.api.DocumentSheetRenderContext, SvelteApplicationRenderContext {
    foundryApp: ActorSheetPF2eV2<TActor>;
    state: ActorSheetStateV2;
}

/** Where on the sheet something was dropped. Drop zones supply it, so no DOM is read. */
interface SheetDropContext {
    /** A container to place a physical item in */
    containerId?: string | null;
    /** The drop landed on the inventory, which turns a dropped spell into a consumable */
    inventory?: boolean;
}

const IWR_CATEGORIES = ["immunities", "weaknesses", "resistances"] as const;

type IWRCategory = (typeof IWR_CATEGORIES)[number];

/** Base class for AppV2 actor sheets. Writes go through public methods, never the core form pipeline. */
abstract class ActorSheetPF2eV2<TActor extends ActorPF2e> extends SvelteApplicationMixin<
    AbstractConstructorOf<fa.sheets.ActorSheetV2<ActorPF2e>> & {
        DEFAULT_OPTIONS: DeepPartial<fa.api.DocumentSheetConfiguration>;
        TABS: Record<string, fa.ApplicationTabsConfiguration>;
    }
>(fa.sheets.ActorSheetV2) {
    static override DEFAULT_OPTIONS: DeepPartial<fa.api.DocumentSheetConfiguration> = {
        classes: ["actor"],
        window: { resizable: true },
        actions: {
            editImage: ActorSheetPF2eV2.#onEditImage,
            rollStatistic: ActorSheetPF2eV2.#onRollStatistic,
            openIWREditor: ActorSheetPF2eV2.#onOpenIWREditor,
        },
    };

    /** Subclasses define their navigation in the `primary` group */
    static override TABS: Record<string, SheetTabsConfiguration> = {};

    /** Kept on the sheet so the query survives re-renders and tab switches */
    readonly inventorySearch = new InventorySearch();

    /** The tab showing the inventory, so other tabs skip indexing it. Null when the inventory is always shown. */
    protected inventoryTab: string | null = "inventory";

    /** Item ids and names last indexed, to skip unchanged re-indexing */
    #inventorySearchKey = "";

    /** Mark unlinked token sheets, which otherwise share the world actor's title */
    override get title(): string {
        const title = super.title;
        return this.actor.isToken ? `[${_loc(foundry.documents.TokenDocument.metadata.label)}] ${title}` : title;
    }

    protected get sheetTabs(): SheetTabData[] {
        return (this.constructor as typeof ActorSheetPF2eV2).TABS.primary?.tabs ?? [];
    }

    /** The active primary tab, falling back to the first for an unknown id from `render({ tab })` */
    protected get activeTab(): string {
        const tabs = this.sheetTabs;
        const active = this.tabGroups.primary;
        return tabs.some((t) => t.id === active) ? active : (tabs.at(0)?.id ?? "");
    }

    /** Is the user not an owner, but able to take and deposit items? */
    get isLootSheet(): boolean {
        return !this.actor.isOwner && this.actor.isLootableBy(game.user);
    }

    /** Sets the active tab and re-renders, leaving the DOM to Svelte */
    override changeTab(tab: string, group: string): void {
        if (this.tabGroups[group] === tab || !this._getTabsConfig(group)?.tabs.some((t) => t.id === tab)) return;
        this.tabGroups[group] = tab;
        this.render();
    }

    protected override async _prepareContext(
        options: fa.api.DocumentSheetRenderOptions,
    ): Promise<ActorSheetContextV2<TActor>> {
        const context = (await super._prepareContext(options)) as fa.api.DocumentSheetRenderContext;
        const actor = this.actor;
        if (this.inventoryTab === null || this.activeTab === this.inventoryTab) this.#indexInventorySearch();
        const permissions: SheetPermissions = {
            editable: this.isEditable,
            owner: actor.isOwner,
            limited: actor.limited,
            lootable: this.isLootSheet,
            observer: actor.testUserPermission(game.user, "OBSERVER"),
        };
        return {
            ...context,
            foundryApp: this,
            state: {
                actor,
                permissions,
                tabs: this.sheetTabs,
                activeTab: this.activeTab,
                name: actor.name,
                img: actor.img,
            },
        };
    }

    #indexInventorySearch(): void {
        const entries = [...iterateAllItems(this.actor)]
            .filter((i) => i.isOfType("physical"))
            .map((i) => ({ id: i.uuid, name: i.name }));
        const key = entries.map((e) => `${e.id}:${e.name}`).join("|");
        if (key === this.#inventorySearchKey) return;
        this.#inventorySearchKey = key;
        this.inventorySearch.index(entries);
    }

    /** Writes go through sheet methods, a submit does nothing */
    protected override async _onSubmitForm(_config: fa.ApplicationFormConfiguration, event: Event): Promise<void> {
        event.preventDefault();
    }

    /** Components disable their own inputs: core's DOM walk after render misses anything Svelte mounts later */
    protected override _toggleDisabled(): void {}

    protected override _canDragDrop(selector: string): boolean {
        return this.isLootSheet || super._canDragDrop(selector);
    }

    /* -------------------------------------------- */
    /*  Writes                                      */
    /* -------------------------------------------- */

    /** Update an actor field and return its stored value, for inputs to reset from */
    async updateField(path: string, value: unknown): Promise<unknown> {
        try {
            if (this.isEditable) await this.actor.update({ [path]: value });
        } catch (error) {
            this.reportError(error);
        }
        return fu.getProperty(this.actor._source, path);
    }

    /** Notify and log a failed write, like core's form handler, rather than leave an unhandled rejection */
    reportError(error: unknown): void {
        ui.notifications.error(error instanceof Error ? error.message : String(error), { console: true });
    }

    protected openTagSelector(objectProperty: string, configTypes: SelectableTagField[]): void {
        new TagSelectorBasic(this.actor, { objectProperty, configTypes }).render(true);
    }

    /* -------------------------------------------- */
    /*  Click Actions                               */
    /* -------------------------------------------- */

    /** Replaces core's version, which needs an `<img data-edit>` and a form submit */
    static async #onEditImage(this: ActorSheetPF2eV2<ActorPF2e>): Promise<void> {
        if (!this.isEditable) return;
        const actor = this.actor;
        const defaultImage = (actor.constructor as typeof fd.Actor).getDefaultArtwork(actor._source).img;
        await new fa.apps.FilePicker.implementation({
            type: "image",
            current: actor._source.img,
            redirectToRoot: defaultImage ? [defaultImage] : [],
            callback: (path: string) => actor.update({ img: path }),
            position: { top: this.position.top + 40, left: this.position.left + 10 },
            document: actor,
        }).browse();
    }

    /** `data-statistic` holds the statistic slug */
    static #onRollStatistic(this: ActorSheetPF2eV2<ActorPF2e>, event: PointerEvent, target: HTMLElement): void {
        const slug = target.dataset.statistic;
        if (slug) void this.actor.getStatistic(slug)?.roll(eventToRollParams(event, { type: "check" }));
    }

    /** `data-category` holds the IWR category */
    static #onOpenIWREditor(this: ActorSheetPF2eV2<ActorPF2e>, _event: PointerEvent, target: HTMLElement): void {
        const category = target.dataset.category;
        if (!tupleHasValue(IWR_CATEGORIES, category)) return;
        new IWREditor(this.actor, { category }).render(true);
    }

    /* -------------------------------------------- */
    /*  Drops                                       */
    /* -------------------------------------------- */

    /** Core reads the drop data too late for uncached compendium items and doesn't pass drop zone context */
    protected override async _onDrop(event: DragEvent): Promise<void> {
        // A list inside the sheet already took it
        if (isDropHandled(event)) return;
        const data = TextEditorPF2e.getDragEventData(event);
        await this.handleDrop(R.isPlainObject(data) ? data : {}, event);
    }

    /** Handle drop data, from the root drop target or a zone inside the sheet */
    async handleDrop(data: Record<string, unknown>, event: DragEvent, context: SheetDropContext = {}): Promise<void> {
        try {
            await this.#onDropData(data, event, context);
        } catch (error) {
            this.reportError(error);
        }
    }

    async #onDropData(data: Record<string, unknown>, event: DragEvent, context: SheetDropContext): Promise<void> {
        const actor = this.actor;
        if (Hooks.call("dropActorSheetData", actor, this, data) === false) return;

        if (data.type === "PersistentDamage" && typeof data.formula === "string") {
            await this.#createPersistentDamage(data.formula);
        } else if (data.type === "Item") {
            const item = await ItemPF2e.fromDropData(data);
            if (item) await this.handleDroppedItem(event, item, data as Partial<DropCanvasItemData>, context);
        } else if (data.type === "Folder") {
            const folder = await fd.Folder.fromDropData(data);
            if (folder) await this.#onDropFolder(folder);
        }
    }

    async #createPersistentDamage(formula: string): Promise<void> {
        const roll = new DamageRoll(formula);
        if (roll.instances.length === 0 || roll.instances.some((i) => !i.persistent)) {
            throw ErrorPF2e("Unexpected error adding persistent damage: all instances must be persistent");
        }
        if (!this.actor.isOwner) return;
        const baseConditionSource = game.pf2e.ConditionManager.getCondition("persistent-damage").toObject();
        const conditions = roll.instances.map((i) =>
            fu.mergeObject(
                baseConditionSource,
                { system: { persistent: { formula: i.head.expression, damageType: i.type, dc: 15 } } },
                { inplace: false },
            ),
        );
        await this.actor.createEmbeddedDocuments("Item", conditions);
    }

    /** Stands in for core's `_onDropItem`, which only receives the document */
    protected async handleDroppedItem(
        event: DragEvent,
        item: ItemPF2e<ActorPF2e | null>,
        data: Partial<DropCanvasItemData>,
        context: SheetDropContext,
    ): Promise<void> {
        // Reordering needs a drop zone with row positions
        if (item.actor?.uuid === this.actor.uuid) return;

        if (item.actor && item.isOfType("physical")) {
            return moveItemBetweenActors(event, item, this.actor, context);
        }

        const actor = this.actor;
        const fromCompendium =
            !!data.uuid?.startsWith("Compendium.") || !!event.dataTransfer?.types.includes("from-browser");
        const itemSource = (
            item.isOfType("physical") && fromCompendium ? sizeItemForActor(item, actor) : item
        ).toObject();

        const mystified = game.user.isGM && event.altKey;
        if (mystified && itemSource.type === "effect") {
            itemSource.system.unidentified = true;
        }
        if (mystified && item.isOfType("physical") && itemIsOfType(itemSource, "physical")) {
            itemSource.system.identification.unidentified = item.getMystifiedData("unidentified");
            itemSource.system.identification.status = "unidentified";
        }

        if (item.isOfType("spell") && itemSource.type === "spell") {
            if (item.isRitual) return this.#createItems([item.clone().toObject()]);
            if (context.inventory && itemSource.system.level.value > 0) {
                if (Object.keys(spellConsumableCategoriesFor(item)).length === 0) return;
                new SpellcastingItemCreator({ actor, spell: item, mystified }).render({ force: true });
            }
            return;
        } else if (itemSource.type === "spellcastingEntry") {
            return;
        } else if (itemSource.type === "condition") {
            const value = data.value;
            if (typeof value === "number" && itemSource.system.value.isValued) {
                itemSource.system.value.value = value;
            }
            if (!actor.canUserModify(game.user, "update")) {
                ui.notifications.error("PF2E.ErrorMessage.NoUpdatePermission", { localize: true });
                return;
            }
            await actor.increaseCondition(itemSource.system.slug, { value });
            return;
        } else if (itemIsOfType(itemSource, "affliction", "effect")) {
            // Pass along level, badge value, and traits to an effect dragged from a spell
            const { level, value, context: effectContext } = data;
            if (typeof level === "number" && level >= 0) {
                itemSource.system.level.value = Math.floor(level);
            }
            if (
                itemSource.type === "effect" &&
                itemSource.system.badge?.type === "counter" &&
                typeof value === "number"
            ) {
                itemSource.system.badge.value = value;
            }
            itemSource.system.context = effectContext ?? null;
            const originItem = fromUuidSync(effectContext?.origin.item ?? "");
            if (itemSource.system.traits?.value.length === 0 && originItem instanceof SpellPF2e) {
                const spellTraits: string[] = originItem.system.traits.value;
                const effectTraits = spellTraits.filter((t): t is EffectTrait => t in CONFIG.PF2E.effectTraits);
                itemSource.system.traits.value.push(...effectTraits);
            }
        }

        if (item.isOfType("physical") && itemIsOfType(itemSource, "physical")) {
            const container = actor.itemTypes.backpack.find((c) => c.id === context.containerId);
            itemSource.system.containerId = container?.id ?? null;
            itemSource.system.equipped.carryType = container ? "stowed" : "worn";
        }

        // Cloning clears the _id
        await this.#createItems([new Item.implementation(itemSource).clone().toObject()]);
    }

    async #onDropFolder(folder: Folder): Promise<void> {
        if (folder.type !== "Item") return;
        const folders = [folder, ...folder.getSubfolders()] as Folder<ItemPF2e<null>>[];
        await this.#createItems(folders.flatMap((f) => f.contents).map((i) => i.toObject()));
    }

    async #createItems(sources: foundry.documents.ItemSource[]): Promise<void> {
        if (!this.actor.isOwner || sources.length === 0) return;
        await this.actor.createEmbeddedDocuments("Item", sources);
    }
}

interface ActorSheetPF2eV2<TActor extends ActorPF2e> {
    get actor(): TActor;
}

export { ActorSheetPF2eV2 };
export type {
    ActorSheetContextV2,
    ActorSheetStateV2,
    IWRCategory,
    SheetDropContext,
    SheetPermissions,
    SheetTabData,
    SheetTabsConfiguration,
};
