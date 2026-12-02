import type {
    DocBlockEntry,
    KernelPostFn,
    ReplaceAllResult,
    SearchOptions,
} from "../types.ts";
import {
    buildGoRegexForKeyword,
    escapeGoReplacement,
    findKeywordMatches,
    searchDocumentBlocks,
} from "./matcher.ts";

export const BODY_REPLACE_TYPES: Record<string, boolean> = {
    text: true,
    strong: true,
    em: true,
    u: true,
    s: true,
    mark: true,
    sup: true,
    sub: true,
    tag: true,
    code: true,
    kbd: true,
    inlineMath: true,
    inlineMemo: true,
    aText: true,
    blockRef: true,
    codeBlock: true,
    mathBlock: true,
    htmlBlock: true,
    docTitle: false,
    imgSrc: false,
    imgText: false,
    imgTitle: false,
    aHref: false,
    aTitle: false,
    fileAnnotationRef: false,
};

export interface ReplaceAllDeps {
    notebookId: string;
    docPath?: string;
    flushPending?: () => Promise<void> | void;
    loadBlocks: () => Promise<DocBlockEntry[]>;
    reloadProtyle?: () => Promise<void> | void;
    post: KernelPostFn;
    waitMs?: (ms: number) => Promise<void>;
}

const defaultWaitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function executeReplaceAll(
    query: string,
    replacement: string,
    options: SearchOptions,
    deps: ReplaceAllDeps,
): Promise<ReplaceAllResult> {
    if (!query) {
        return { ok: true, noop: true, beforeCount: 0, replacedCount: 0, remainingCount: 0 };
    }
    if (options.matchCase && query === replacement) {
        return { ok: true, noop: true, beforeCount: 0, replacedCount: 0, remainingCount: 0 };
    }

    await deps.flushPending?.();

    const beforeBlocks = await deps.loadBlocks();
    const beforeMatches = searchDocumentBlocks(beforeBlocks, query, options);
    if (beforeMatches.length === 0) {
        return { ok: true, noop: true, beforeCount: 0, replacedCount: 0, remainingCount: 0 };
    }

    // Check if every matched slice already equals replacement literally
    const blockMap = new Map(beforeBlocks.map((b) => [b.id, b.text]));
    const allIdentical = beforeMatches.every((m) => {
        const text = blockMap.get(m.blockId) ?? "";
        return text.slice(m.startOffset, m.endOffset) === replacement;
    });
    if (allIdentical) {
        return {
            ok: true,
            noop: true,
            beforeCount: beforeMatches.length,
            replacedCount: 0,
            remainingCount: beforeMatches.length,
        };
    }

    const uniqueIds = Array.from(new Set(beforeMatches.map((m) => m.blockId)));
    const goPattern = buildGoRegexForKeyword(query, options);
    const goReplacement = escapeGoReplacement(replacement);

    const hasEmbedMatches = beforeMatches.some((m) => Boolean(m.embedBlockId));
    const docScopePath = deps.notebookId && deps.docPath
        ? `${deps.notebookId}${deps.docPath.startsWith("/") ? deps.docPath : `/${deps.docPath}`}`
        : "";
    const payload: Record<string, unknown> = {
        k: goPattern,
        r: goReplacement,
        method: 3,
        ids: uniqueIds,
        paths: !hasEmbedMatches && docScopePath ? [docScopePath] : [],
        replaceTypes: { ...BODY_REPLACE_TYPES },
    };

    const res = await deps.post("/api/search/findReplace", payload);
    if (res.code !== 0) {
        return {
            ok: false,
            beforeCount: beforeMatches.length,
            replacedCount: 0,
            remainingCount: beforeMatches.length,
            error: res.msg || `code=${res.code}`,
        };
    }

    const waitMs = deps.waitMs ?? defaultWaitMs;
    await waitMs(120);
    await deps.reloadProtyle?.();
    await waitMs(60);

    const afterBlocks = await deps.loadBlocks();
    const afterMatches = searchDocumentBlocks(afterBlocks, query, options);
    const replacementMatchesQuery = findKeywordMatches(replacement, query, options).length > 0;
    const remainingCount = afterMatches.length;
    const replacedCount = replacementMatchesQuery
        ? beforeMatches.length
        : Math.max(0, beforeMatches.length - remainingCount);

    return {
        ok: true,
        beforeCount: beforeMatches.length,
        replacedCount,
        remainingCount: replacementMatchesQuery ? 0 : remainingCount,
    };
}
