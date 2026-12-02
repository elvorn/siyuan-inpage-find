import test from "node:test";
import assert from "node:assert/strict";
import { extractDocItems, loadDocumentBlocks } from "../src/search/astIndex.ts";
import { FindController } from "../src/search/controller.ts";
import { executeReplaceAll } from "../src/search/replacer.ts";
import type { DocBlockEntry, SyAstNode } from "../src/types.ts";

test("extractDocItems preserves NodeBlockQueryEmbed in document order with foldedAncestors", () => {
    const doc: SyAstNode = {
        ID: "doc-1",
        Type: "NodeDocument",
        Children: [
            {
                ID: "p-before",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "before alpha" }],
            },
            {
                ID: "h-fold",
                Type: "NodeHeading",
                HeadingLevel: 2,
                Properties: { fold: "1" },
                Children: [{ Type: "NodeText", Data: "Folded Section" }],
            },
            {
                ID: "embed-1",
                Type: "NodeBlockQueryEmbed",
                Properties: { "custom-sy-embed-heading-mode": "1" },
                Children: [
                    {
                        Type: "NodeBlockQueryEmbedScript",
                        Data: "SELECT * FROM blocks WHERE content LIKE '%alpha%'",
                    },
                ],
            },
            {
                ID: "p-after",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "after alpha" }],
            },
        ],
    };

    const items = extractDocItems(doc);
    assert.equal(items.length, 4);
    assert.equal(items[0].kind, "block");
    assert.equal(items[1].kind, "block");
    assert.equal(items[2].kind, "embed");
    if (items[2].kind === "embed") {
        assert.equal(items[2].embed.embedBlockId, "embed-1");
        assert.equal(items[2].embed.headingMode, 1);
        assert.deepEqual(items[2].embed.foldedAncestors, ["h-fold"]);
        assert.match(items[2].embed.stmt, /SELECT \* FROM blocks/);
    }
    assert.equal(items[3].kind, "block");
});

test("loadDocumentBlocks resolves SQL embed blocks via /api/search/searchEmbedBlock in order", async () => {
    const doc: SyAstNode = {
        ID: "doc-1",
        Type: "NodeDocument",
        Children: [
            {
                ID: "p-1",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "doc alpha" }],
            },
            {
                ID: "embed-1",
                Type: "NodeBlockQueryEmbed",
                Children: [
                    {
                        Type: "NodeBlockQueryEmbedScript",
                        Data: "SELECT * FROM blocks WHERE id = 'ext-1'",
                    },
                ],
            },
            {
                ID: "p-2",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "tail alpha" }],
            },
        ],
    };

    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const blocks = await loadDocumentBlocks({
        rootId: "doc-1",
        notebookId: "nb-1",
        docPath: "/doc-1.sy",
        getFile: async () => doc,
        post: async (url, body) => {
            calls.push({ url, body });
            if (url === "/api/search/searchEmbedBlock") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        blocks: [
                            {
                                block: {
                                    id: "ext-1",
                                    content:
                                        '<div data-node-id="ext-1" data-type="NodeParagraph"><div>embedded alpha text</div></div>',
                                },
                            },
                        ],
                    },
                };
            }
            return { code: 0, msg: "", data: null };
        },
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/search/searchEmbedBlock");
    assert.equal(blocks.length, 3);
    assert.deepEqual(
        blocks.map((b) => ({ id: b.id, embedBlockId: b.embedBlockId, text: b.text })),
        [
            { id: "p-1", embedBlockId: undefined, text: "doc alpha" },
            { id: "ext-1", embedBlockId: "embed-1", text: "embedded alpha text" },
            { id: "p-2", embedBlockId: undefined, text: "tail alpha" },
        ],
    );
});

test("executeReplaceAll includes embedded leaf IDs and clears paths when embed matches exist", async () => {
    let blocks: DocBlockEntry[] = [
        { id: "p-1", type: "NodeParagraph", text: "alpha one", foldedAncestors: [] },
        { id: "ext-1", type: "NodeParagraph", text: "alpha two", foldedAncestors: [], embedBlockId: "embed-1" },
    ];
    let capturedPayload: Record<string, unknown> | null = null;

    const result = await executeReplaceAll(
        "alpha",
        "beta",
        { matchCase: false, wholeWord: false },
        {
            notebookId: "nb-1",
            docPath: "/doc-1.sy",
            loadBlocks: async () => blocks,
            post: async (url, body) => {
                if (url === "/api/search/findReplace") {
                    capturedPayload = body ?? null;
                    blocks = blocks.map((b) => ({ ...b, text: b.text.replace(/alpha/gi, "beta") }));
                }
                return { code: 0, msg: "", data: null };
            },
            waitMs: async () => {},
        },
    );

    assert.equal(result.ok, true);
    assert.equal(result.replacedCount, 2);
    assert.equal(result.remainingCount, 0);
    const payload = capturedPayload as Record<string, unknown> | null;
    assert.ok(payload);
    assert.deepEqual(payload.ids, ["p-1", "ext-1"]);
    assert.deepEqual(payload.paths, []);
});

test("FindController navigates to unloaded embed match via openBlockContext(embedBlockId)", async () => {
    const doc: SyAstNode = {
        ID: "doc-1",
        Type: "NodeDocument",
        Children: [
            {
                ID: "embed-1",
                Type: "NodeBlockQueryEmbed",
                Children: [
                    {
                        Type: "NodeBlockQueryEmbedScript",
                        Data: "SELECT * FROM blocks WHERE id = 'ext-1'",
                    },
                ],
            },
        ],
    };

    const openedBlockIds: string[] = [];
    const fakeWysiwyg = {
        querySelector: () => null,
        querySelectorAll: () => [],
    } as unknown as HTMLElement;

    const controller = new FindController({
        getFile: async () => doc,
        post: async (url) => {
            if (url === "/api/search/searchEmbedBlock") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        blocks: [
                            {
                                block: {
                                    id: "ext-1",
                                    content:
                                        '<div data-node-id="ext-1" data-type="NodeParagraph"><div>target needle</div></div>',
                                },
                            },
                        ],
                    },
                };
            }
            return { code: 0, msg: "", data: null };
        },
        waitMs: async () => {},
        waitForBlockTimeoutMs: 50,
    });

    controller.bindProtyle({
        rootId: "doc-1",
        notebookId: "nb-1",
        docPath: "/doc-1.sy",
        containerEl: fakeWysiwyg,
        contentEl: null,
        wysiwygEl: fakeWysiwyg,
        openBlockContext: async (blockId) => {
            openedBlockIds.push(blockId);
        },
    });

    const matches = await controller.search("needle", { jump: true });
    assert.equal(matches.length, 1);
    assert.equal(matches[0].blockId, "ext-1");
    assert.equal(matches[0].embedBlockId, "embed-1");
    assert.deepEqual(openedBlockIds, ["embed-1"]);
});
