interface RollOptionToggleData {
    /** Unique per toggle: domain, option and item id */
    key: string;
    itemId: string;
    domain: string;
    option: string;
    label: string;
    checked: boolean;
    enabled: boolean;
    /** Only the suboption can be changed */
    alwaysActive: boolean;
    suboptions: { value: string; label: string; selected: boolean }[];
    /** V1's hotbar payload, null when the toggle can't be dragged */
    dragData: Record<string, unknown> | null;
}

/** The toggle's state after an update, for inputs to reset from */
interface RollOptionToggleState {
    checked: boolean;
    suboption: string | null;
}

/** Toggle operations. Omitted when the user can't change toggles. */
interface RollOptionToggleActions {
    toggle(toggle: RollOptionToggleData, checked: boolean, suboption: string | null): Promise<RollOptionToggleState>;
}

export type { RollOptionToggleActions, RollOptionToggleData, RollOptionToggleState };
