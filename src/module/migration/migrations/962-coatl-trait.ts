import type { ActorSourcePF2e } from "@actor/data/index.ts";
import type { ItemSourcePF2e } from "@item/base/data/index.ts";
import { recursiveReplaceString } from "@util";
import { MigrationBase } from "../base.ts";

/** Rename the `couatl` trait to `coatl` */
export class Migration962CoatlTrait extends MigrationBase {
    static override version = 0.962;

    override async updateActor(source: ActorSourcePF2e): Promise<void> {
        source.system = this.#replaceStrings(source.system);
        source.flags[SYSTEM_ID] &&= this.#replaceStrings(source.flags[SYSTEM_ID]);
    }

    override async updateItem(source: ItemSourcePF2e): Promise<void> {
        source.system = this.#replaceStrings(source.system);
        source.flags ??= {};
        source.flags[SYSTEM_ID] &&= this.#replaceStrings(source.flags[SYSTEM_ID]);
    }

    #replaceStrings<T extends object>(data: T): T {
        return recursiveReplaceString(data, (s) =>
            s
                .replace(/^couatl$/, "coatl")
                .replace(/\btrait:couatl(?![\w-])/g, "trait:coatl")
                .replace(/\bPF2E\.TraitCouatl\b/g, "PF2E.TraitCoatl"),
        );
    }
}
