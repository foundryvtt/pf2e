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

export { deleteRowKeepingFocus };
