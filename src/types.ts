export interface SearchOptions {
    matchCase: boolean;
    wholeWord: boolean;
}

export interface DocBlockEntry {
    id: string;
    type: string;
    text: string;
    foldedAncestors: string[];
    embedBlockId?: string;
}

export interface TextMatchSpan {
    start: number;
    end: number;
}

export interface SearchMatch {
    globalIndex: number;
    blockId: string;
    blockType: string;
    matchIndexInBlock: number;
    startOffset: number;
    endOffset: number;
    foldedAncestors: string[];
    embedBlockId?: string;
}

export interface SyAstNode {
    ID?: string;
    Type: string;
    Data?: string;
    HeadingLevel?: number;
    Properties?: Record<string, string>;
    TextMarkType?: string;
    TextMarkTextContent?: string;
    TextMarkInlineMathContent?: string;
    Children?: SyAstNode[];
}

export interface ReplaceAllResult {
    ok: boolean;
    noop?: boolean;
    beforeCount: number;
    replacedCount: number;
    remainingCount: number;
    error?: string;
}

export interface KernelApiResponse<T = unknown> {
    code: number;
    msg: string;
    data: T;
}

export type KernelPostFn = (url: string, body?: Record<string, unknown>) => Promise<KernelApiResponse<unknown>>;
export type KernelRawFileFn = (path: string) => Promise<unknown>;
