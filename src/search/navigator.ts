import type { KernelPostFn, SearchMatch } from "../types.ts";
import { findRenderedBlockElement } from "./highlighter.ts";

export interface NavigateDeps {
    post: KernelPostFn;
    openBlockContext: (blockId: string) => Promise<void> | void;
    waitMs?: (ms: number) => Promise<void>;
    waitForBlockTimeoutMs?: number;
}

export interface NavigateOutcome {
    unfoldedIds: string[];
    loadedViaContext: boolean;
    blockEl: HTMLElement | null;
}

const defaultWaitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function collectFoldedDomAncestors(
    wysiwygEl: HTMLElement,
    blockId: string,
): string[] {
    const el = findRenderedBlockElement(wysiwygEl, blockId);
    if (!el) {
        return [];
    }
    const folded: string[] = [];
    let cur: HTMLElement | null = el.parentElement;
    while (cur && cur !== wysiwygEl) {
        const nid = cur.getAttribute("data-node-id");
        if (nid && cur.getAttribute("fold") === "1") {
            folded.unshift(nid);
        }
        cur = cur.parentElement;
    }
    return folded;
}

function isBlockVisibleInDom(el: HTMLElement | null): boolean {
    if (!el || !el.isConnected) {
        return false;
    }
    // In headless/jsdom-like mocks where clientHeight is always 0, check style/attribute fallback
    if (typeof el.getBoundingClientRect === "function") {
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 || rect.width > 0) {
            return true;
        }
    }
    return el.clientHeight > 0;
}

async function waitForBlockElement(
    wysiwygEl: HTMLElement,
    blockId: string,
    timeoutMs: number,
    waitMs: (ms: number) => Promise<void>,
    embedBlockId?: string,
): Promise<HTMLElement | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
        const el = findRenderedBlockElement(wysiwygEl, blockId, embedBlockId);
        if (el && isBlockVisibleInDom(el)) {
            return el;
        }
        await waitMs(40);
    }
    return findRenderedBlockElement(wysiwygEl, blockId, embedBlockId);
}

export async function ensureMatchVisible(
    wysiwygEl: HTMLElement,
    match: SearchMatch,
    deps: NavigateDeps,
): Promise<NavigateOutcome> {
    const waitMs = deps.waitMs ?? defaultWaitMs;
    const timeoutMs = deps.waitForBlockTimeoutMs ?? 2400;

    // 1. Unfold folded ancestors (AST-discovered + live DOM folded ancestors) outermost -> innermost
    const domFolded = collectFoldedDomAncestors(wysiwygEl, match.embedBlockId ?? match.blockId);
    const toUnfold = Array.from(new Set([...match.foldedAncestors, ...domFolded]));
    const unfoldedIds: string[] = [];

    for (const ancestorId of toUnfold) {
        try {
            const res = await deps.post("/api/block/unfoldBlock", { id: ancestorId });
            if (res.code === 0) {
                unfoldedIds.push(ancestorId);
            }
        } catch {
            // Continue attempting remaining ancestors / context load
        }
    }

    if (unfoldedIds.length > 0) {
        await waitMs(80);
    }

    // 2. Check if target block is already rendered and visible
    let blockEl = findRenderedBlockElement(wysiwygEl, match.blockId, match.embedBlockId);
    let loadedViaContext = false;

    if (!blockEl || !isBlockVisibleInDom(blockEl)) {
        loadedViaContext = true;
        await deps.openBlockContext(match.embedBlockId ?? match.blockId);
        blockEl = await waitForBlockElement(wysiwygEl, match.blockId, timeoutMs, waitMs, match.embedBlockId);
    }

    return {
        unfoldedIds,
        loadedViaContext,
        blockEl,
    };
}

export function scrollTargetIntoView(
    contentEl: HTMLElement | null,
    activeRange: Range | null,
    activeBlockEl: HTMLElement | null,
    topClearancePx = 72,
): void {
    if (!contentEl) {
        return;
    }
    let targetRect: DOMRect | null = null;
    if (activeRange && typeof activeRange.getBoundingClientRect === "function") {
        const r = activeRange.getBoundingClientRect();
        if (r.height > 0 || r.width > 0) {
            targetRect = r;
        }
    }
    if (!targetRect && activeBlockEl && typeof activeBlockEl.getBoundingClientRect === "function") {
        const r = activeBlockEl.getBoundingClientRect();
        if (r.height > 0 || r.width > 0) {
            targetRect = r;
        }
    }
    if (!targetRect) {
        activeBlockEl?.scrollIntoView?.({ block: "center", behavior: "instant" as ScrollBehavior });
        return;
    }

    const containerRect = contentEl.getBoundingClientRect();
    const visibleTop = containerRect.top + topClearancePx;
    const visibleBottom = containerRect.bottom - 24;

    if (targetRect.top >= visibleTop && targetRect.bottom <= visibleBottom) {
        return;
    }

    const relativeTop = targetRect.top - containerRect.top + contentEl.scrollTop;
    const desiredScrollTop = Math.max(
        0,
        relativeTop - Math.max(topClearancePx, (containerRect.height - targetRect.height) / 2),
    );
    contentEl.scrollTo({
        top: desiredScrollTop,
        behavior: "instant" as ScrollBehavior,
    });
}
