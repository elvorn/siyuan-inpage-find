import type {
    DocBlockEntry,
    KernelPostFn,
    KernelRawFileFn,
    ReplaceAllResult,
    SearchMatch,
    SearchOptions,
} from "../types.ts";
import { loadDocumentBlocks } from "./astIndex.ts";
import { DocumentHighlighter, findRenderedBlockElement } from "./highlighter.ts";
import { searchDocumentBlocks } from "./matcher.ts";
import { ensureMatchVisible, scrollTargetIntoView } from "./navigator.ts";
import { executeReplaceAll } from "./replacer.ts";

export interface ActiveProtyleAdapter {
    rootId: string;
    notebookId: string;
    docPath: string;
    zoomBlockId?: string;
    containerEl: HTMLElement;
    contentEl: HTMLElement | null;
    wysiwygEl: HTMLElement | null;
    flushPending?: () => Promise<void> | void;
    reload?: () => Promise<void> | void;
    focusEditor?: () => void;
    openBlockContext: (blockId: string) => Promise<void> | void;
}

export interface ControllerState {
    query: string;
    replacement: string;
    options: SearchOptions;
    matches: SearchMatch[];
    currentIndex: number;
    searching: boolean;
    replacing: boolean;
    lastUnfolded: boolean;
}

export interface ControllerDeps {
    post: KernelPostFn;
    getFile: KernelRawFileFn;
    onStateChange?: (state: ControllerState) => void;
    waitMs?: (ms: number) => Promise<void>;
    waitForBlockTimeoutMs?: number;
}

export class FindController {
    private deps: ControllerDeps;
    private highlighter = new DocumentHighlighter();
    private protyle: ActiveProtyleAdapter | null = null;
    private cachedBlocks: DocBlockEntry[] | null = null;
    private cachedDocKey = "";
    private searchSeq = 0;
    private navSeq = 0;

    private state: ControllerState = {
        query: "",
        replacement: "",
        options: { matchCase: false, wholeWord: false },
        matches: [],
        currentIndex: -1,
        searching: false,
        replacing: false,
        lastUnfolded: false,
    };

    constructor(deps: ControllerDeps) {
        this.deps = deps;
    }

    getState(): Readonly<ControllerState> {
        return this.state;
    }

    getActiveProtyle(): ActiveProtyleAdapter | null {
        return this.protyle;
    }

    bindProtyle(adapter: ActiveProtyleAdapter): void {
        const key = this.docKey(adapter);
        if (this.cachedDocKey !== key) {
            this.cachedBlocks = null;
            this.cachedDocKey = key;
        }
        this.protyle = adapter;
    }

    invalidateCache(): void {
        this.cachedBlocks = null;
    }

    clear(): void {
        this.searchSeq++;
        this.navSeq++;
        this.highlighter.clear();
        this.state = {
            ...this.state,
            matches: [],
            currentIndex: -1,
            searching: false,
            lastUnfolded: false,
        };
        this.emit();
    }

    setReplacement(replacement: string): void {
        this.state = { ...this.state, replacement };
        this.emit();
    }

    async setOptions(partial: Partial<SearchOptions>, jumpToFirst = true): Promise<void> {
        this.state = {
            ...this.state,
            options: { ...this.state.options, ...partial },
        };
        this.emit();
        if (this.state.query) {
            await this.search(this.state.query, { forceReload: false, jump: jumpToFirst });
        }
    }

    async search(
        query: string,
        opts: { forceReload?: boolean; jump?: boolean; preserveMatch?: boolean } = {},
    ): Promise<SearchMatch[]> {
        const seq = ++this.searchSeq;
        this.state = { ...this.state, query, lastUnfolded: false };

        if (!query || !this.protyle) {
            this.highlighter.clear();
            this.state = {
                ...this.state,
                matches: [],
                currentIndex: -1,
                searching: false,
            };
            this.emit();
            return [];
        }

        const prevMatch =
            opts.preserveMatch && this.state.currentIndex >= 0
                ? this.state.matches[this.state.currentIndex] ?? null
                : null;

        this.state = { ...this.state, searching: true };
        this.emit();

        const blocks = await this.getBlocks(Boolean(opts.forceReload));
        if (seq !== this.searchSeq) {
            return this.state.matches;
        }

        const matches = searchDocumentBlocks(blocks, query, this.state.options);
        let nextIndex = -1;
        if (matches.length > 0) {
            if (prevMatch) {
                const same = matches.findIndex(
                    (m) =>
                        m.blockId === prevMatch.blockId &&
                        m.embedBlockId === prevMatch.embedBlockId &&
                        m.matchIndexInBlock === prevMatch.matchIndexInBlock,
                );
                nextIndex = same >= 0 ? same : Math.min(this.state.currentIndex, matches.length - 1);
            } else {
                nextIndex = this.pickInitialMatchIndex(matches);
            }
        }

        this.state = {
            ...this.state,
            matches,
            currentIndex: nextIndex,
            searching: false,
        };
        this.emit();

        if (nextIndex >= 0 && opts.jump !== false) {
            await this.goToIndex(nextIndex);
        } else {
            this.refreshHighlights();
        }
        return matches;
    }

    async next(): Promise<void> {
        const total = this.state.matches.length;
        if (total === 0) {
            return;
        }
        const nextIdx = (this.state.currentIndex + 1 + total) % total;
        await this.goToIndex(nextIdx);
    }

    async prev(): Promise<void> {
        const total = this.state.matches.length;
        if (total === 0) {
            return;
        }
        const prevIdx = (this.state.currentIndex - 1 + total) % total;
        await this.goToIndex(prevIdx);
    }

    async goToIndex(index: number): Promise<void> {
        const protyle = this.protyle;
        const match = this.state.matches[index];
        if (!protyle || !match) {
            return;
        }

        const seq = ++this.navSeq;
        this.state = { ...this.state, currentIndex: index, lastUnfolded: false };
        this.emit();

        const wysiwygEl = protyle.wysiwygEl;
        if (!wysiwygEl) {
            return;
        }

        const outcome = await ensureMatchVisible(wysiwygEl, match, {
            post: this.deps.post,
            openBlockContext: protyle.openBlockContext,
            waitMs: this.deps.waitMs,
            waitForBlockTimeoutMs: this.deps.waitForBlockTimeoutMs,
        });
        if (seq !== this.navSeq) {
            return;
        }

        if (outcome.unfoldedIds.length > 0 && this.cachedBlocks) {
            const unfoldedSet = new Set(outcome.unfoldedIds);
            this.cachedBlocks = this.cachedBlocks.map((b) =>
                b.foldedAncestors.some((id) => unfoldedSet.has(id))
                    ? { ...b, foldedAncestors: b.foldedAncestors.filter((id) => !unfoldedSet.has(id)) }
                    : b,
            );
            this.state = {
                ...this.state,
                matches: this.state.matches.map((m) =>
                    m.foldedAncestors.some((id) => unfoldedSet.has(id))
                        ? { ...m, foldedAncestors: m.foldedAncestors.filter((id) => !unfoldedSet.has(id)) }
                        : m,
                ),
                lastUnfolded: true,
            };
            this.emit();
        }

        const renderRes = this.highlighter.render(
            protyle.wysiwygEl,
            this.state.query,
            this.state.options,
            this.state.matches[this.state.currentIndex] ?? null,
        );
        scrollTargetIntoView(
            protyle.contentEl,
            renderRes.activeRange,
            renderRes.activeBlockEl ?? outcome.blockEl,
        );
    }

    refreshHighlights(): void {
        if (!this.protyle || !this.state.query) {
            this.highlighter.clear();
            return;
        }
        const current =
            this.state.currentIndex >= 0
                ? this.state.matches[this.state.currentIndex] ?? null
                : null;
        this.highlighter.render(
            this.protyle.wysiwygEl,
            this.state.query,
            this.state.options,
            current,
        );
    }

    async replaceAll(): Promise<ReplaceAllResult> {
        const protyle = this.protyle;
        if (!protyle || this.state.replacing) {
            return { ok: true, noop: true, beforeCount: 0, replacedCount: 0, remainingCount: 0 };
        }
        this.state = { ...this.state, replacing: true };
        this.emit();

        try {
            const result = await executeReplaceAll(
                this.state.query,
                this.state.replacement,
                this.state.options,
                {
                    notebookId: protyle.notebookId,
                    docPath: protyle.docPath,
                    flushPending: protyle.flushPending,
                    loadBlocks: () => this.fetchBlocksFresh(protyle),
                    reloadProtyle: protyle.reload,
                    post: this.deps.post,
                    waitMs: this.deps.waitMs,
                },
            );
            this.cachedBlocks = null;
            this.state = { ...this.state, replacing: false };
            this.emit();
            if (result.ok && !result.noop) {
                await this.search(this.state.query, { forceReload: true, jump: false });
            }
            return result;
        } catch (err) {
            this.state = { ...this.state, replacing: false };
            this.emit();
            return {
                ok: false,
                beforeCount: this.state.matches.length,
                replacedCount: 0,
                remainingCount: this.state.matches.length,
                error: err instanceof Error ? err.message : String(err),
            };
        }
    }

    private docKey(adapter: ActiveProtyleAdapter): string {
        return `${adapter.notebookId}:${adapter.rootId}:${adapter.zoomBlockId ?? ""}`;
    }

    private async getBlocks(forceReload: boolean): Promise<DocBlockEntry[]> {
        const protyle = this.protyle;
        if (!protyle) {
            return [];
        }
        const key = this.docKey(protyle);
        if (!forceReload && this.cachedBlocks && this.cachedDocKey === key) {
            return this.cachedBlocks;
        }
        const blocks = await this.fetchBlocksFresh(protyle);
        this.cachedBlocks = blocks;
        this.cachedDocKey = key;
        return blocks;
    }

    private async fetchBlocksFresh(protyle: ActiveProtyleAdapter): Promise<DocBlockEntry[]> {
        await protyle.flushPending?.();
        return loadDocumentBlocks({
            rootId: protyle.rootId,
            notebookId: protyle.notebookId,
            docPath: protyle.docPath,
            zoomBlockId: protyle.zoomBlockId,
            post: this.deps.post,
            getFile: this.deps.getFile,
            wysiwygEl: protyle.wysiwygEl,
        });
    }

    /**
     * Picks the first match inside (or after) the currently visible viewport if one exists,
     * otherwise picks index 0 — mirroring VS Code\x27s natural initial match selection.
     */
    private pickInitialMatchIndex(matches: readonly SearchMatch[]): number {
        const protyle = this.protyle;
        if (!protyle?.wysiwygEl || !protyle.contentEl) {
            return 0;
        }
        const viewportTop = protyle.contentEl.getBoundingClientRect().top;
        for (let i = 0; i < matches.length; i++) {
            const el = findRenderedBlockElement(protyle.wysiwygEl, matches[i].blockId);
            if (!el) {
                continue;
            }
            const rect = el.getBoundingClientRect();
            if (rect.height > 0 && rect.bottom >= viewportTop) {
                return i;
            }
        }
        return 0;
    }

    private emit(): void {
        this.deps.onStateChange?.(this.state);
    }
}
