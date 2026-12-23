import type { Attachment } from "svelte/attachments";

interface DragAutoscrollOptions {
    /** The element to scroll, found inside the attached element */
    scroller: (root: HTMLElement) => HTMLElement | null;
    /** How far inside the scroller's edges the zone reaches, in px (covers sticky headers) */
    inside?: number;
    /** How far outside its edges, in px, clamped to the attached element (covers fixed bars beside it) */
    outside?: number;
    /** Scroll speed at the zone's outer edge, in px per second */
    maxSpeed?: number;
}

/**
 * Scroll an element while a drag hovers near its top or bottom edge, faster nearer the edge. Browsers give overflow
 * boxes little or no drag autoscroll of their own, and the wheel doesn't reach the page during a drag on macOS.
 * Attach to an ancestor that receives the drag's `dragover` events.
 */
function dragAutoscroll({
    scroller: findScroller,
    inside = 40,
    outside = 32,
    maxSpeed = 800,
}: DragAutoscrollOptions): Attachment<HTMLElement> {
    const minSpeed = 80;
    return (root) => {
        // Follows the element: detaching a sheet moves it to another window without a re-render
        let win = root.ownerDocument.defaultView ?? window;
        let pointerY: number | null = null;
        let lastDragover = 0;
        let lastFrame = 0;
        let frame: number | null = null;
        // Sub-pixel steps carried between frames, since scroll offsets may round
        let carry = 0;

        const stop = (): void => {
            if (frame !== null) win.cancelAnimationFrame(frame);
            frame = null;
            pointerY = null;
            carry = 0;
        };

        const step = (time: number): void => {
            const scroller = findScroller(root);
            // Without a recent dragover the drag ended somewhere that told us nothing (e.g. Escape on a foreign drag)
            if (!scroller || pointerY === null || time - lastDragover > 1000) return stop();
            const elapsed = Math.min(time - lastFrame, 50) / 1000;
            lastFrame = time;

            const box = scroller.getBoundingClientRect();
            const bounds = root.getBoundingClientRect();
            const top = Math.max(box.top - outside, bounds.top);
            const bottom = Math.min(box.bottom + outside, bounds.bottom);
            const upward = (box.top + inside - pointerY) / (box.top + inside - top);
            const downward = (pointerY - (box.bottom - inside)) / (bottom - (box.bottom - inside));
            const strength = Math.min(Math.max(upward, downward, 0), 1);
            if (strength > 0) {
                const speed = minSpeed + (maxSpeed - minSpeed) * strength ** 2;
                carry += (upward > 0 ? -1 : 1) * speed * elapsed;
                const pixels = Math.trunc(carry);
                carry -= pixels;
                // Instant, since core makes the document scroll smoothly
                if (pixels !== 0) scroller.scrollBy({ top: pixels, behavior: "instant" });
            } else {
                carry = 0;
            }
            frame = win.requestAnimationFrame(step);
        };

        const bind = (): void => {
            win.addEventListener("drop", stop, { capture: true });
            win.addEventListener("dragend", stop, { capture: true });
            win.addEventListener("blur", stop);
        };
        const unbind = (): void => {
            win.removeEventListener("drop", stop, { capture: true });
            win.removeEventListener("dragend", stop, { capture: true });
            win.removeEventListener("blur", stop);
        };

        const onDragOver = (event: DragEvent): void => {
            const current = root.ownerDocument.defaultView ?? window;
            if (current !== win) {
                stop();
                unbind();
                win = current;
                bind();
            }
            pointerY = event.clientY;
            lastDragover = event.timeStamp;
            if (frame === null) {
                lastFrame = win.performance.now();
                frame = win.requestAnimationFrame(step);
            }
        };
        const onDragLeave = (event: DragEvent): void => {
            const entered = event.relatedTarget ?? root.ownerDocument.elementFromPoint(event.clientX, event.clientY);
            if (!(entered && fu.isElementInstanceOf(entered, Node) && root.contains(entered))) stop();
        };

        root.addEventListener("dragover", onDragOver, { capture: true });
        root.addEventListener("dragleave", onDragLeave);
        bind();
        return () => {
            stop();
            root.removeEventListener("dragover", onDragOver, { capture: true });
            root.removeEventListener("dragleave", onDragLeave);
            unbind();
        };
    };
}

export { dragAutoscroll };
export type { DragAutoscrollOptions };
