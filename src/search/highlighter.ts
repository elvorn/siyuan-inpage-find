import { findKeywordMatches } from "./matcher.ts";
import type { SearchMatch, SearchOptions } from "../types.ts";

export const HIGHLIGHT_ALL_NAME = "linear-find-all";
export const HIGHLIGHT_CURRENT_NAME = "linear-find-current";
export const ACTIVE_BLOCK_CLASS = "linear-find-active-block";

const LEAF_DATA_TYPES = new Set<string>([
    "NodeParagraph",
    "NodeHeading",
    "NodeCodeBlock",
    "NodeMathBlock",
    "NodeHTMLBlock",
    "NodeTable",
    "NodeYamlFrontMatter",
]);

const SKIP_SELECTOR = [
    ".protyle-action",
    ".protyle-attr",
    ".protyle-icons",
    ".protyle-linenumber__rows",
    ".protyle-gutters",
    ".hljs-ln-numbers",
    ".protyle-breadcrumb",
    ".fn__none",
    "style",
    "script",
].join(", ");

interface CharPos {
    node: Text;
    offset: number;
}

export interface BlockDomMatches {
    blockEl: HTMLElement;
    ranges: Range[];
}

export interface HighlightRenderResult {
    allCount: number;
    activeRange: Range | null;
    activeBlockEl: HTMLElement | null;
}

export function isInsideEmbed(el: Element, root: Element): boolean {
    let cur: Element | null = el;
    while (cur && cur !== root) {
        if (cur.classList?.contains("protyle-wysiwyg__embed")) {
            return true;
        }
        cur = cur.parentElement;
    }
    return false;
}

export function getEnclosingEmbedBlockId(el: Element, root: Element): string | null {
    let seenEmbedWrapper = false;
    let cur: Element | null = el;
    while (cur && cur !== root) {
        if (cur.classList?.contains("protyle-wysiwyg__embed")) {
            seenEmbedWrapper = true;
        } else if (seenEmbedWrapper && cur.getAttribute("data-type") === "NodeBlockQueryEmbed") {
            return cur.getAttribute("data-node-id") || null;
        }
        cur = cur.parentElement;
    }
    return null;
}

function escapeAttrValue(val: string): string {
    return typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(val)
        : val.replace(/"/g, '\\"');
}

export function findRenderedBlockElement(
    wysiwygEl: HTMLElement,
    blockId: string,
    embedBlockId?: string,
): HTMLElement | null {
    const escaped = escapeAttrValue(blockId);
    if (embedBlockId) {
        const escapedEmbed = escapeAttrValue(embedBlockId);
        const embedEl = wysiwygEl.querySelector<HTMLElement>(
            `[data-node-id="${escapedEmbed}"][data-type="NodeBlockQueryEmbed"]`,
        );
        if (!embedEl) {
            return null;
        }
        return embedEl.querySelector<HTMLElement>(`.protyle-wysiwyg__embed [data-node-id="${escaped}"]`);
    }
    const candidates = wysiwygEl.querySelectorAll<HTMLElement>(`[data-node-id="${escaped}"]`);
    for (const el of Array.from(candidates)) {
        if (!isInsideEmbed(el, wysiwygEl)) {
            return el;
        }
    }
    return null;
}

export function collectBlockTextRanges(
    blockEl: HTMLElement,
    query: string,
    options: SearchOptions,
    doc: Document = blockEl.ownerDocument,
): Range[] {
    if (!query || !doc || typeof doc.createTreeWalker !== "function") {
        return [];
    }
    const chars: string[] = [];
    const positions: Array<CharPos | null> = [];
    let lastCell: Element | null = null;

    const walker = doc.createTreeWalker(blockEl, 4 /* NodeFilter.SHOW_TEXT */);
    let current = walker.nextNode();
    while (current) {
        const textNode = current as Text;
        const parent = textNode.parentElement;
        if (!parent || !shouldSkipElement(parent, blockEl)) {
            const cell = parent?.closest?.("td, th") ?? null;
            if (lastCell && cell && cell !== lastCell) {
                chars.push("\n");
                positions.push(null);
            }
            if (cell) {
                lastCell = cell;
            }
            const raw = textNode.nodeValue || "";
            for (let i = 0; i < raw.length; i++) {
                const ch = raw[i];
                if (ch === "\u200b") {
                    continue;
                }
                chars.push(ch);
                positions.push({ node: textNode, offset: i });
            }
        }
        current = walker.nextNode();
    }

    const visibleText = chars.join("");
    if (!visibleText) {
        return [];
    }

    const spans = findKeywordMatches(visibleText, query, options);
    const ranges: Range[] = [];
    for (const span of spans) {
        const startPos = positions[span.start];
        const endPos = positions[span.end - 1];
        if (!startPos || !endPos) {
            continue;
        }
        try {
            const range = doc.createRange();
            range.setStart(startPos.node, startPos.offset);
            range.setEnd(endPos.node, endPos.offset + 1);
            ranges.push(range);
        } catch {
            // Skip detached or invalid text offset
        }
    }
    return ranges;
}

function shouldSkipElement(el: Element, stopAt: Element): boolean {
    let cur: Element | null = el;
    while (cur && cur !== stopAt) {
        if (cur.matches?.(SKIP_SELECTOR)) {
            return true;
        }
        cur = cur.parentElement;
    }
    return false;
}

function getCssHighlights(): {
    set(name: string, hl: unknown): void;
    delete(name: string): void;
} | null {
    const cssObj = (globalThis as { CSS?: { highlights?: { set(name: string, hl: unknown): void; delete(name: string): void } } }).CSS;
    return cssObj?.highlights ?? null;
}

function createHighlight(ranges: Range[]): unknown {
    const HighlightCtor = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    if (!HighlightCtor) {
        return null;
    }
    return new HighlightCtor(...ranges);
}

export class DocumentHighlighter {
    private lastActiveBlockEl: HTMLElement | null = null;

    clear(): void {
        const registry = getCssHighlights();
        if (registry) {
            registry.delete(HIGHLIGHT_ALL_NAME);
            registry.delete(HIGHLIGHT_CURRENT_NAME);
        }
        if (this.lastActiveBlockEl) {
            this.lastActiveBlockEl.classList.remove(ACTIVE_BLOCK_CLASS);
            this.lastActiveBlockEl = null;
        }
    }

    render(
        wysiwygEl: HTMLElement | null,
        query: string,
        options: SearchOptions,
        currentMatch: SearchMatch | null,
    ): HighlightRenderResult {
        this.clear();
        if (!wysiwygEl || !query) {
            return { allCount: 0, activeRange: null, activeBlockEl: null };
        }

        const allRanges: Range[] = [];
        let activeRange: Range | null = null;
        let activeBlockEl: HTMLElement | null = null;

        const blockEls = wysiwygEl.querySelectorAll<HTMLElement>("[data-node-id]");
        for (const el of Array.from(blockEls)) {
            const nodeType = el.getAttribute("data-type") || "";
            if (!LEAF_DATA_TYPES.has(nodeType)) {
                continue;
            }
            const elEmbedId = getEnclosingEmbedBlockId(el, wysiwygEl);
            const nodeId = el.getAttribute("data-node-id") || "";
            const isCurrentBlock = Boolean(
                currentMatch &&
                nodeId === currentMatch.blockId &&
                (elEmbedId ?? undefined) === (currentMatch.embedBlockId ?? undefined),
            );
            if (isCurrentBlock) {
                activeBlockEl = el;
            }
            const ranges = collectBlockTextRanges(el, query, options);
            for (let i = 0; i < ranges.length; i++) {
                if (isCurrentBlock && currentMatch && i === currentMatch.matchIndexInBlock) {
                    activeRange = ranges[i];
                } else {
                    allRanges.push(ranges[i]);
                }
            }
        }

        if (!activeBlockEl && currentMatch) {
            activeBlockEl = findRenderedBlockElement(wysiwygEl, currentMatch.blockId, currentMatch.embedBlockId);
        }

        const registry = getCssHighlights();
        if (registry) {
            if (allRanges.length > 0) {
                const hlAll = createHighlight(allRanges);
                if (hlAll) {
                    registry.set(HIGHLIGHT_ALL_NAME, hlAll);
                }
            }
            if (activeRange) {
                const hlCur = createHighlight([activeRange]);
                if (hlCur) {
                    registry.set(HIGHLIGHT_CURRENT_NAME, hlCur);
                }
            }
        }

        // For blocks whose visible DOM doesn\x27t contain literal source text (e.g. KaTeX math blocks),
        // or when CSS.highlights is unavailable, show a clean Linear accent outline on the block.
        if (activeBlockEl && (!activeRange || !registry)) {
            activeBlockEl.classList.add(ACTIVE_BLOCK_CLASS);
            this.lastActiveBlockEl = activeBlockEl;
        }

        return {
            allCount: allRanges.length + (activeRange ? 1 : 0),
            activeRange,
            activeBlockEl,
        };
    }
}
