import type { ProseMirrorMenu } from "@common/prosemirror/_module.d.mts";
import type { ProseMirrorMenuItem } from "@common/prosemirror/_types.d.mts";
import type { Mark, NodeType, ResolvedPos } from "prosemirror-model";
import * as R from "remeda";

function monkeyPatchFoundry(): void {
    foundry.prosemirror.ProseMirrorMenu.prototype._isMarkActive = isMarkActive;
    foundry.prosemirror.ProseMirrorMenu.prototype._isNodeActive = isNodeActive;
    foundry.prosemirror.ProseMirrorMenu.prototype._toggleTextBlock = toggleTextBlock;
}

// ProseMirrorMenu functions, invoked with `call` below
/* oxlint-disable typescript/unbound-method */
const superIsMarkActive = foundry.prosemirror.ProseMirrorMenu.prototype._isMarkActive;
const superIsNodeActive = foundry.prosemirror.ProseMirrorMenu.prototype._isNodeActive;
/* oxlint-enable typescript/unbound-method */

function isMarkActive(this: ProseMirrorMenu, item: ProseMirrorMenuItem): boolean {
    if (!item.action.startsWith("pf2e-")) superIsMarkActive.call(this, item);

    // This is the same as the super method except the `attr._preserve` property
    // is not removed from marks
    const state = this.view.state;
    const { from, $from, to, empty } = state.selection;
    const markCompare = (mark: Mark) => {
        if (mark.type !== item.mark) return false;
        // R.isDeepEqual returns false here so we use the foundry helper
        return item.attrs ? fu.equals(mark.attrs, item.attrs) : true;
    };
    if (empty) return $from.marks().some(markCompare);
    let active = false;
    state.doc.nodesBetween(from, to, (node) => {
        if (node.marks.some(markCompare)) active = true;
        return !active;
    });
    return active;
}

function isNodeActive(this: ProseMirrorMenu, item: ProseMirrorMenuItem): boolean {
    if (!item.action.startsWith("pf2e-")) return superIsNodeActive.call(this, item);

    // Same as the super method except the call to `hasAncestor`
    const state = this.view.state;
    const { $from, $to, empty } = state.selection;
    const sameParent = empty || $from.sameParent($to);
    if (!sameParent) return false;
    return state.doc.nodeAt($from.pos)?.type === item.node || hasAncestor($from, item.node, item.attrs);
}

function toggleTextBlock(
    this: ProseMirrorMenu,
    node: NodeType,
    options?: {
        attrs?: Record<string, unknown> | null;
    },
): void {
    const state = this.view.state;
    const { $from, $to } = state.selection;
    const range = $from.blockRange($to);
    if (!range) return;
    const attrs = options?.attrs ?? null;
    const inBlock = hasAncestor($from, node, attrs);
    if (inBlock) {
        node = this.schema.nodes.paragraph;
        // Remove the preserved class property that was added by the pf2e system
        if (R.isPlainObject(attrs?._preserve) && attrs._preserve?.class) {
            delete attrs._preserve;
        }
    }
    this.view.dispatch(state.tr.setBlockType(range.start, range.end, node, attrs));
}

/**
 * A reimplementation of Foundry's `ResolvedPos.prototype.hasAncestor` extension that keeps the
 * `attrs._preserve` property when comparing nodes
 */
function hasAncestor(pos: ResolvedPos, other?: NodeType, attrs?: Record<string, unknown> | null): boolean {
    if (!pos.depth || !other) return false;
    for (let i = pos.depth; i > 0; i--) {
        // Depth 0 is the root document, so we don't need to test that.
        const node = pos.node(i);
        if (node.type === other) {
            if (attrs) return fu.equals(node.attrs, attrs);
            return true;
        }
    }
    return false;
}

export { monkeyPatchFoundry };
