import "../build/lib/foundry-utils.ts";
import { MockActor } from "./mocks/actor.ts";
import { MockItem } from "./mocks/item.ts";
import { MockToken } from "./mocks/token.ts";

// oxlint-disable-next-line typescript/ban-ts-comment
// @ts-ignore
global.game = Object.freeze({
    settings: Object.freeze({
        get: (_module: string, settingKey: string) => {
            switch (settingKey) {
                /* Proficiency Modifiers */
                case "proficiencyUntrainedModifier":
                    return -2;
                case "proficiencyTrainedModifier":
                    return 2;
                case "proficiencyExpertModifier":
                    return 4;
                case "proficiencyMasterModifier":
                    return 6;
                case "proficiencyLegendaryModifier":
                    return 8;

                /* Variant rules */
                case "proficiencyVariant":
                    return false;
                case "automaticBonusVariant":
                    return "noABP";
                default:
                    throw new Error("Undefined setting.");
            }
        },
    }),
    pf2e: { settings: { variants: { pwol: false } } },
    user: {},
    i18n: {
        localize: (path: string) => path,
    },
});

const foundryNamespaces = {
    fa: "applications",
    fav1: "appv1",
    fc: "canvas",
    fd: "documents",
    fh: "helpers",
    fu: "utils",
} as const;
for (const [shorthand, namespace] of Object.entries(foundryNamespaces)) {
    const container: Record<string, unknown> = foundry;
    container[namespace] ??= {};
    Object.defineProperty(globalThis, shorthand, { get: () => container[namespace], configurable: true });
}

Object.assign(globalThis, {
    CONFIG: {
        PF2E: {
            skills: {},
            damageTypes: new Proxy({}, { get: (_target, type) => String(type), has: () => true }),
            immunityTypes: new Proxy({}, { get: (_target, type) => String(type) }),
            resistanceTypes: new Proxy({}, { get: (_target, type) => String(type) }),
        },
    },
    Actor: MockActor,
    Item: MockItem,
    Token: MockToken,
    FormApplication: class {},
    Roll: class {
        total = 0;
        async evaluate() {
            this.total = (globalThis as { pf2eTestHealingDice?: number }).pf2eTestHealingDice ?? 0;
            return this;
        }
        async toMessage() {}
    },
    ChatMessage: { getSpeaker: () => ({}) },
    Application: class {},
    Hooks: class {
        static on(..._args: unknown[]) {}
    },
    _loc: (path: string) => path,
});

Math.clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
