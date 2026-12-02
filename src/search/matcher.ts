import type { DocBlockEntry, SearchMatch, SearchOptions, TextMatchSpan } from "../types.ts";

const ASCII_WORD_RE = /^[A-Za-z0-9_]$/;

export function isAsciiWordChar(ch: string | undefined): boolean {
    return ch !== undefined && ASCII_WORD_RE.test(ch);
}

/**
 * Finds all non-overlapping keyword matches in `text`.
 * Whole-word boundaries follow Go RE2 `\b` ASCII word semantics on each edge
 * where the query begins/ends with an ASCII word character so search and
 * kernel Replace All stay 100% consistent.
 */
export function findKeywordMatches(
    text: string,
    query: string,
    options: SearchOptions,
): TextMatchSpan[] {
    if (!query || !text) {
        return [];
    }
    const haystack = options.matchCase ? text : text.toLowerCase();
    const needle = options.matchCase ? query : query.toLowerCase();
    const needleLen = needle.length;
    if (needleLen === 0 || needleLen > haystack.length) {
        return [];
    }

    const checkStartBoundary = options.wholeWord && isAsciiWordChar(query[0]);
    const checkEndBoundary = options.wholeWord && isAsciiWordChar(query[query.length - 1]);

    const results: TextMatchSpan[] = [];
    let pos = 0;
    while (pos <= haystack.length - needleLen) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) {
            break;
        }
        const end = idx + needleLen;
        const startOk = !checkStartBoundary || !isAsciiWordChar(text[idx - 1]);
        const endOk = !checkEndBoundary || !isAsciiWordChar(text[end]);
        if (startOk && endOk) {
            results.push({ start: idx, end });
            pos = end;
        } else {
            pos = idx + 1;
        }
    }
    return results;
}

export function searchDocumentBlocks(
    blocks: readonly DocBlockEntry[],
    query: string,
    options: SearchOptions,
): SearchMatch[] {
    if (!query) {
        return [];
    }
    const matches: SearchMatch[] = [];
    for (const block of blocks) {
        const spans = findKeywordMatches(block.text, query, options);
        for (let i = 0; i < spans.length; i++) {
            matches.push({
                globalIndex: matches.length,
                blockId: block.id,
                blockType: block.type,
                matchIndexInBlock: i,
                startOffset: spans[i].start,
                endOffset: spans[i].end,
                foldedAncestors: block.foldedAncestors,
                ...(block.embedBlockId ? { embedBlockId: block.embedBlockId } : {}),
            });
        }
    }
    return matches;
}

export function escapeGoRegex(literal: string): string {
    return literal.replace(/[\\.+*?()|[\]{}^$]/g, "\\$&");
}

export function buildGoRegexForKeyword(query: string, options: SearchOptions): string {
    let pattern = escapeGoRegex(query);
    if (options.wholeWord) {
        if (isAsciiWordChar(query[0])) {
            pattern = `\\b${pattern}`;
        }
        if (isAsciiWordChar(query[query.length - 1])) {
            pattern = `${pattern}\\b`;
        }
    }
    if (!options.matchCase) {
        pattern = `(?i)${pattern}`;
    }
    return pattern;
}

/**
 * Escapes `$` -> `$$` so Go regexp.ReplaceAllString treats replacement strictly as literal text.
 */
export function escapeGoReplacement(literal: string): string {
    return literal.replace(/\$/g, "$$$$");
}
