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
    "NodeBlockQueryEmbed",
    "NodeThematicBreak",
    "NodeIFrame",
    "NodeWidget",
    "NodeAudio",
    "NodeVideo",
    "NodeAttributeView",
]);

const ZWSP_RE = /\u200b/g;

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

export function extractDocBlocks(
    docRoot: SyAstNode,
    options?: { zoomBlockId?: string },
): DocBlockEntry[] {
    const entries: DocBlockEntry[] = [];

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
                    entries.push({
                        id: node.ID,
                        type: node.Type,
                        text: extractBlockText(node),
                        foldedAncestors,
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

            if (LEAF_BLOCK_TYPES.has(node.Type)) {
                if (node.ID) {
                    entries.push({
                        id: node.ID,
                        type: node.Type,
                        text: extractBlockText(node),
                        foldedAncestors,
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
            return entries;
        }
    }

    walkChildren(docRoot.Children, []);
    return entries;
}

export function stripHtmlToText(html: string): string {
    if (!html) {
        return "";
    }
    if (typeof DOMParser !== "undefined") {
        const doc = new DOMParser().parseFromString(html, "text/html");
        doc.querySelectorAll(".protyle-action, .protyle-attr, .protyle-icons, .protyle-linenumber__rows, style, script").forEach((el) => el.remove());
        return (doc.body.textContent || "").replace(ZWSP_RE, "");
    }
    return decodeHtmlEntities(html.replace(/<[^>]+>/g, "")).replace(ZWSP_RE, "");
}

export async function loadDocumentBlocks(params: {
    rootId: string;
    notebookId: string;
    docPath: string;
    zoomBlockId?: string;
    post: KernelPostFn;
    getFile: KernelRawFileFn;
}): Promise<DocBlockEntry[]> {
    const { rootId, notebookId, docPath, zoomBlockId, post, getFile } = params;

    if (notebookId && docPath) {
        const fullPath = docPath.startsWith("/data/")
            ? docPath
            : `/data/${notebookId}${docPath.startsWith("/") ? docPath : `/${docPath}`}`;
        try {
            const raw = await getFile(fullPath);
            const ast = typeof raw === "string" ? (JSON.parse(raw) as SyAstNode) : (raw as SyAstNode);
            if (ast && ast.Type === "NodeDocument" && Array.isArray(ast.Children)) {
                return extractDocBlocks(ast, { zoomBlockId });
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
