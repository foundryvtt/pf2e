/**
 * Run a row deletion, then move focus to the row that took its place (or the one before it) so focus doesn't drop
 * to the body. Rows are elements with `data-uuid` inside the same tab panel. The sheet re-renders after the deletion
 * resolves, so this waits for the row to leave the DOM.
 * @param trigger An element inside the row, such as its delete button
 */
async function deleteRowKeepingFocus(trigger: HTMLElement, uuid: string, run: () => Promise<unknown>): Promise<void> {
    const scope = trigger.closest<HTMLElement>("[role=tabpanel]") ?? trigger.closest("ul");
    if (!scope) {
        await run();
        return;
    }
    const doc = scope.ownerDocument;
    const rows = () => [...scope.querySelectorAll<HTMLElement>("[data-uuid]")];
    const index = rows().findIndex((r) => r.dataset.uuid === uuid);
    await run();
    // Cancelled from the confirmation dialog
    if (fromUuidSync(uuid)) return;

    const restore = (): boolean => {
        const current = rows();
        if (current.some((r) => r.dataset.uuid === uuid)) return false;
        // Leave focus alone if the user has moved on
        const active = doc.activeElement;
        if (active && active !== doc.body && !scope.contains(active)) return true;
        const target = current.at(Math.min(index, current.length - 1));
        const button = target?.querySelector<HTMLElement>(".name-button") ?? target?.querySelector("button");
        (button ?? scope).focus();
        return true;
    };
    if (restore()) return;
    const observer = new MutationObserver(() => {
        if (restore()) observer.disconnect();
    });
    observer.observe(scope, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 2000);
}

/**
 * Run a row move, then focus the row's name button where it re-renders (e.g. inside a container), so focus doesn't
 * drop to the body. Falls back to the tab panel if the row doesn't reappear, such as in a collapsed container.
 * @param trigger An element inside the row, such as a menu item
 */
async function moveRowKeepingFocus(trigger: HTMLElement, uuid: string, run: () => Promise<unknown>): Promise<void> {
    const scope = trigger.closest<HTMLElement>("[role=tabpanel]");
    const before = scope?.querySelector(`[data-uuid="${uuid}"]`);
    await run();
    if (!scope) return;
    const doc = scope.ownerDocument;
    const restore = (): boolean => {
        const row = scope.querySelector<HTMLElement>(`[data-uuid="${uuid}"]`);
        if (!row || row === before) return false;
        const active = doc.activeElement;
        if (active && active !== doc.body && !scope.contains(active)) return true;
        (row.querySelector<HTMLElement>("[data-row-name]") ?? scope).focus();
        return true;
    };
    if (restore()) return;
    const observer = new MutationObserver(() => {
        if (restore()) observer.disconnect();
    });
    observer.observe(scope, { childList: true, subtree: true });
    setTimeout(() => {
        observer.disconnect();
        if (!doc.activeElement || doc.activeElement === doc.body) scope.focus();
    }, 2000);
}

export { deleteRowKeepingFocus, moveRowKeepingFocus };
