import type { DocBlockEntry, KernelPostFn, KernelRawFileFn, SyAstNode } from "../types.ts";

const LEAF_BLOCK_TYPES = new Set<string>([
    "NodeParagraph",
    "NodeHeading",
    "NodeCodeBlock",
    "NodeMathBlock",
    "NodeHTMLBlock",
    "NodeTable",
    "NodeYamlFrontMatter",
]);

const SKIP_BLOCK_TYPES = new Set<string>([
    "NodeKramdownBlockIAL",
    "NodeThematicBreak",
    "NodeIFrame",
    "NodeWidget",
    "NodeAudio",
    "NodeVideo",
    "NodeAttributeView",
]);

const ZWSP_RE = /\u200b/g;

export interface EmbedBlockRef {
    embedBlockId: string;
    stmt: string;
    headingMode: number;
    foldedAncestors: string[];
}

export type DocIndexItem =
    | { kind: "block"; entry: DocBlockEntry }
    | { kind: "embed"; embed: EmbedBlockRef };

function extractEmbedScript(node: SyAstNode): string {
    if (node.Children) {
        for (const child of node.Children) {
            if (child.Type === "NodeBlockQueryEmbedScript" && typeof child.Data === "string") {
                return child.Data.trim();
            }
        }
    }
    return "";
}

export function decodeHtmlEntities(input: string): string {
    if (!input || !input.includes("&")) {
        return input;
    }
    return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (match, entity: string) => {
        switch (entity) {
            case "amp": return "&";
            case "lt": return "<";
            case "gt": return ">";
            case "quot": return "\"";
            case "apos": return "\x27";
            case "nbsp": return " ";
            default:
                if (entity.startsWith("#x") || entity.startsWith("#X")) {
                    const code = Number.parseInt(entity.slice(2), 16);
                    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
                }
                if (entity.startsWith("#")) {
                    const code = Number.parseInt(entity.slice(1), 10);
                    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
                }
                return match;
        }
    });
}

function collectInlineText(node: SyAstNode, out: string[]): void {
    switch (node.Type) {
        case "NodeText":
        case "NodeBackslashContent":
        case "NodeCodeBlockCode":
        case "NodeMathBlockContent":
        case "NodeHTMLBlock":
        case "NodeYamlFrontMatterContent":
            if (node.Data) {
                out.push(node.Data);
            }
            return;
        case "NodeTextMark": {
            const types = (node.TextMarkType || "").split(/\s+/);
            if (types.includes("inline-math")) {
                if (node.TextMarkInlineMathContent) {
                    out.push(node.TextMarkInlineMathContent);
                }
            } else if (node.TextMarkTextContent) {
                out.push(decodeHtmlEntities(node.TextMarkTextContent));
            }
            return;
        }
        case "NodeSoftBreak":
        case "NodeHardBreak":
        case "NodeBr":
            out.push("\n");
            return;
        case "NodeKramdownSpanIAL":
        case "NodeKramdownBlockIAL":
        case "NodeCodeBlockFenceOpenMarker":
        case "NodeCodeBlockFenceCloseMarker":
        case "NodeCodeBlockFenceInfoMarker":
        case "NodeMathBlockOpenMarker":
        case "NodeMathBlockCloseMarker":
        case "NodeYamlFrontMatterOpenMarker":
        case "NodeYamlFrontMatterCloseMarker":
        case "NodeHeadingC8hMarker":
        case "NodeTaskListItemMarker":
        case "NodeLinkDest":
        case "NodeLinkTitle":
            return;
        case "NodeTableRow":
            if (node.Children) {
                for (let i = 0; i < node.Children.length; i++) {
                    if (i > 0) {
                        out.push("\t");
                    }
                    collectInlineText(node.Children[i], out);
                }
            }
            out.push("\n");
            return;
        default:
            if (node.Children) {
                for (const child of node.Children) {
                    collectInlineText(child, out);
                }
            }
    }
}

export function extractBlockText(node: SyAstNode): string {
    const parts: string[] = [];
    collectInlineText(node, parts);
    return parts.join("").replace(ZWSP_RE, "");
}

function findSubtreeAndSiblings(
    root: SyAstNode,
    targetId: string,
): { siblings: SyAstNode[]; index: number } | null {
    const children = root.Children;
    if (!children) {
        return null;
    }
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.ID === targetId) {
            return { siblings: children, index: i };
        }
        const nested = findSubtreeAndSiblings(child, targetId);
        if (nested) {
            return nested;
        }
    }
    return null;
}

function getZoomScopeNodes(docRoot: SyAstNode, zoomBlockId: string): SyAstNode[] | null {
    const found = findSubtreeAndSiblings(docRoot, zoomBlockId);
    if (!found) {
        return null;
    }
    const target = found.siblings[found.index];
    if (target.Type === "NodeHeading") {
        const level = target.HeadingLevel || 1;
        const slice: SyAstNode[] = [target];
        for (let i = found.index + 1; i < found.siblings.length; i++) {
            const sib = found.siblings[i];
            if (sib.Type === "NodeHeading" && (sib.HeadingLevel || 1) <= level) {
                break;
            }
            slice.push(sib);
        }
        return slice;
    }
    return [target];
}

export function extractDocItems(
    docRoot: SyAstNode,
    options?: { zoomBlockId?: string },
): DocIndexItem[] {
    const items: DocIndexItem[] = [];

    const walkChildren = (
        children: SyAstNode[] | undefined,
        containerFolds: readonly string[],
        listItemFoldId?: string,
    ): void => {
        if (!children || children.length === 0) {
            return;
        }
        const headingFoldStack: Array<{ id: string; level: number }> = [];
        let seenFirstListItemContent = false;

        for (const node of children) {
            if (SKIP_BLOCK_TYPES.has(node.Type)) {
                continue;
            }
            if (node.Type === "NodeTaskListItemMarker") {
                continue;
            }

            // For a folded NodeListItem, its first content child stays visible while
            // subsequent children are hidden by the list item fold.
            const effectiveContainerFolds =
                listItemFoldId && seenFirstListItemContent
                    ? [...containerFolds, listItemFoldId]
                    : containerFolds;
            if (listItemFoldId && !seenFirstListItemContent) {
                seenFirstListItemContent = true;
            }

            if (node.Type === "NodeHeading") {
                const level = node.HeadingLevel || 1;
                while (
                    headingFoldStack.length > 0 &&
                    headingFoldStack[headingFoldStack.length - 1].level >= level
                ) {
                    headingFoldStack.pop();
                }
                const foldedAncestors = [
                    ...effectiveContainerFolds,
                    ...headingFoldStack.map((h) => h.id),
                ];
                if (node.ID) {
                    items.push({
                        kind: "block",
                        entry: {
                            id: node.ID,
                            type: node.Type,
                            text: extractBlockText(node),
                            foldedAncestors,
                        },
                    });
                }
                if (node.Properties?.fold === "1" && node.ID) {
                    headingFoldStack.push({ id: node.ID, level });
                }
                continue;
            }

            const foldedAncestors = [
                ...effectiveContainerFolds,
                ...headingFoldStack.map((h) => h.id),
            ];

            if (node.Type === "NodeBlockQueryEmbed") {
                if (node.ID) {
                    const headingMode = Number.parseInt(
                        node.Properties?.["custom-sy-embed-heading-mode"] || "0",
                        10,
                    ) || 0;
                    items.push({
                        kind: "embed",
                        embed: {
                            embedBlockId: node.ID,
                            stmt: extractEmbedScript(node),
                            headingMode,
                            foldedAncestors,
                        },
                    });
                }
                continue;
            }

            if (LEAF_BLOCK_TYPES.has(node.Type)) {
                if (node.ID) {
                    items.push({
                        kind: "block",
                        entry: {
                            id: node.ID,
                            type: node.Type,
                            text: extractBlockText(node),
                            foldedAncestors,
                        },
                    });
                }
                continue;
            }

            const isFoldedContainer = node.Properties?.fold === "1" && Boolean(node.ID);
            if (node.Type === "NodeListItem") {
                walkChildren(
                    node.Children,
                    foldedAncestors,
                    isFoldedContainer ? node.ID : undefined,
                );
            } else {
                const nextContainerFolds = isFoldedContainer && node.ID
                    ? [...foldedAncestors, node.ID]
                    : foldedAncestors;
                walkChildren(node.Children, nextContainerFolds);
            }
        }
    };

    const zoomId = options?.zoomBlockId;
    if (zoomId && zoomId !== docRoot.ID) {
        const scoped = getZoomScopeNodes(docRoot, zoomId);
        if (scoped) {
            walkChildren(scoped, []);
            return items;
        }
    }

    walkChildren(docRoot.Children, []);
    return items;
}

export function extractDocBlocks(
    docRoot: SyAstNode,
    options?: { zoomBlockId?: string },
): DocBlockEntry[] {
    return extractDocItems(docRoot, options)
        .filter((item): item is { kind: "block"; entry: DocBlockEntry } => item.kind === "block")
        .map((item) => item.entry);
}

export function stripHtmlToText(html: string): string {
    if (!html) {
        return "";
    }
    if (typeof DOMParser !== "undefined") {
        const doc = new DOMParser().parseFromString(html, "text/html");
        doc.querySelectorAll(".protyle-action, .protyle-attr, .protyle-icons, .protyle-linenumber__rows, .protyle-breadcrumb, style, script").forEach((el) => el.remove());
        return (doc.body.textContent || "").replace(ZWSP_RE, "");
    }
    return decodeHtmlEntities(html.replace(/<[^>]+>/g, "")).replace(ZWSP_RE, "");
}


export function extractLeafBlocksFromEmbedHtml(
    html: string,
    embedBlockId: string,
    foldedAncestors: string[],
    seenIds?: Set<string>,
): DocBlockEntry[] {
    if (!html) {
        return [];
    }
    const seen = seenIds ?? new Set<string>();
    const results: DocBlockEntry[] = [];

    if (typeof DOMParser !== "undefined") {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const candidates = doc.querySelectorAll<HTMLElement>("[data-node-id][data-type]");
        for (const el of Array.from(candidates)) {
            const blockType = el.getAttribute("data-type") || "";
            if (!LEAF_BLOCK_TYPES.has(blockType)) {
                continue;
            }
            const id = el.getAttribute("data-node-id") || "";
            if (!id || seen.has(id)) {
                continue;
            }
            seen.add(id);
            const clone = el.cloneNode(true) as HTMLElement;
            clone
                .querySelectorAll(".protyle-action, .protyle-attr, .protyle-icons, .protyle-linenumber__rows, .protyle-breadcrumb, style, script")
                .forEach((n) => n.remove());
            const text = (clone.textContent || "").replace(ZWSP_RE, "");
            results.push({
                id,
                type: blockType,
                text,
                foldedAncestors: [...foldedAncestors],
                embedBlockId,
            });
        }
        return results;
    }

    // Lightweight fallback for non-DOM environments (e.g. Node unit tests)
    const leafRe = /<div\b[^>]*\bdata-node-id="([^"]+)"[^>]*\bdata-type="([^"]+)"[^>]*>([\s\S]*?)<\/div>/g;
    let m: RegExpExecArray | null;
    while ((m = leafRe.exec(html)) !== null) {
        const id = m[1];
        const blockType = m[2];
        if (!LEAF_BLOCK_TYPES.has(blockType) || !id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        results.push({
            id,
            type: blockType,
            text: stripHtmlToText(m[3]),
            foldedAncestors: [...foldedAncestors],
            embedBlockId,
        });
    }
    return results;
}

export function extractLeafBlocksFromEmbedDom(
    wysiwygEl: HTMLElement | null | undefined,
    embedBlockId: string,
    foldedAncestors: string[],
): DocBlockEntry[] {
    if (!wysiwygEl) {
        return [];
    }
    const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(embedBlockId)
            : embedBlockId.replace(/"/g, '\\"');
    const embedEl = wysiwygEl.querySelector<HTMLElement>(
        `[data-node-id="${escaped}"][data-type="NodeBlockQueryEmbed"]`,
    );
    if (!embedEl) {
        return [];
    }
    const seen = new Set<string>();
    const results: DocBlockEntry[] = [];
    const candidates = embedEl.querySelectorAll<HTMLElement>(
        ".protyle-wysiwyg__embed [data-node-id][data-type]",
    );
    for (const el of Array.from(candidates)) {
        const blockType = el.getAttribute("data-type") || "";
        if (!LEAF_BLOCK_TYPES.has(blockType)) {
            continue;
        }
        const id = el.getAttribute("data-node-id") || "";
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        const clone = el.cloneNode(true) as HTMLElement;
        clone
            .querySelectorAll(".protyle-action, .protyle-attr, .protyle-icons, .protyle-linenumber__rows, .protyle-breadcrumb, style, script")
            .forEach((n) => n.remove());
        const text = (clone.textContent || "").replace(ZWSP_RE, "");
        results.push({
            id,
            type: blockType,
            text,
            foldedAncestors: [...foldedAncestors],
            embedBlockId,
        });
    }
    return results;
}

async function resolveEmbedBlocks(
    embed: EmbedBlockRef,
    rootId: string,
    post: KernelPostFn,
    wysiwygEl?: HTMLElement | null,
): Promise<DocBlockEntry[]> {
    const stmt = embed.stmt.trim();
    const isJsEmbed = stmt.startsWith("//!js");
    if (stmt && !isJsEmbed) {
        try {
            const res = await post("/api/search/searchEmbedBlock", {
                embedBlockID: embed.embedBlockId,
                stmt,
                headingMode: embed.headingMode,
                excludeIDs: [rootId, embed.embedBlockId],
                breadcrumb: false,
            });
            const data = res.data as { blocks?: Array<{ block?: { id?: string; content?: string } }> } | null;
            if (res.code === 0 && data && Array.isArray(data.blocks)) {
                const seen = new Set<string>();
                const out: DocBlockEntry[] = [];
                for (const item of data.blocks) {
                    const html = item?.block?.content;
                    if (typeof html === "string" && html) {
                        out.push(
                            ...extractLeafBlocksFromEmbedHtml(
                                html,
                                embed.embedBlockId,
                                embed.foldedAncestors,
                                seen,
                            ),
                        );
                    }
                }
                if (out.length > 0) {
                    return out;
                }
            }
        } catch {
            // Fall through to rendered DOM fallback
        }
    }
    return extractLeafBlocksFromEmbedDom(wysiwygEl, embed.embedBlockId, embed.foldedAncestors);
}

export async function loadDocumentBlocks(params: {
    wysiwygEl?: HTMLElement | null;
    rootId: string;
    notebookId: string;
    docPath: string;
    zoomBlockId?: string;
    post: KernelPostFn;
    getFile: KernelRawFileFn;
}): Promise<DocBlockEntry[]> {
    const { rootId, notebookId, docPath, zoomBlockId, post, getFile, wysiwygEl } = params;

    if (notebookId && docPath) {
        const fullPath = docPath.startsWith("/data/")
            ? docPath
            : `/data/${notebookId}${docPath.startsWith("/") ? docPath : `/${docPath}`}`;
        try {
            const raw = await getFile(fullPath);
            const ast = typeof raw === "string" ? (JSON.parse(raw) as SyAstNode) : (raw as SyAstNode);
            if (ast && ast.Type === "NodeDocument" && Array.isArray(ast.Children)) {
                const items = extractDocItems(ast, { zoomBlockId });
                const entries: DocBlockEntry[] = [];
                for (const item of items) {
                    if (item.kind === "block") {
                        entries.push(item.entry);
                    } else {
                        const embedEntries = await resolveEmbedBlocks(item.embed, rootId, post, wysiwygEl);
                        entries.push(...embedEntries);
                    }
                }
                return entries;
            }
        } catch {
            // Fall through to kernel block-order + DOM fallback (e.g. encrypted notebook)
        }
    }

    // Fallback: getDocBlocksOrders + batched getBlockDOMs
    const orderRes = await post("/api/block/getDocBlocksOrders", { id: rootId });
    if (orderRes.code !== 0 || !Array.isArray(orderRes.data) || orderRes.data.length === 0) {
        return [];
    }

    const entries: DocBlockEntry[] = [];
    const ids = orderRes.data as string[];
    const chunkSize = 200;
    for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const domRes = await post("/api/block/getBlockDOMs", { ids: chunk });
        if (domRes.code !== 0 || !domRes.data) {
            continue;
        }
        for (const id of chunk) {
            const dom = (domRes.data as Record<string, string>)[id];
            if (!dom) {
                continue;
            }
            const typeMatch = dom.match(/data-type="([^"]+)"/);
            const blockType = typeMatch ? typeMatch[1] : "NodeParagraph";
            if (!LEAF_BLOCK_TYPES.has(blockType)) {
                continue;
            }
            entries.push({
                id,
                type: blockType,
                text: stripHtmlToText(dom),
                foldedAncestors: [],
            });
        }
    }
    return entries;
}
