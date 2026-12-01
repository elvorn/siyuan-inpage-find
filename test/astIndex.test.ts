import test from "node:test";
import assert from "node:assert/strict";
import {
    decodeHtmlEntities,
    extractBlockText,
    extractDocBlocks,
    loadDocumentBlocks,
} from "../src/search/astIndex.ts";
import type { SyAstNode } from "../src/types.ts";

test("decodeHtmlEntities decodes named and numeric entities", () => {
    assert.equal(decodeHtmlEntities("A &amp; B &lt;C&gt; &quot;ok&quot; &#39;x&#39; &#x2605;"), "A & B <C> \"ok\" \x27x\x27 ★");
});

test("extractDocBlocks tracks nested folded headings and pops on sibling same/higher level", () => {
    const doc: SyAstNode = {
        ID: "doc-1",
        Type: "NodeDocument",
        Children: [
            {
                ID: "h2-2025",
                Type: "NodeHeading",
                HeadingLevel: 2,
                Properties: { fold: "1" },
                Children: [{ Type: "NodeText", Data: "2025" }],
            },
            {
                ID: "p-under-h2",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "hidden under h2" }],
            },
            {
                ID: "h3-nested",
                Type: "NodeHeading",
                HeadingLevel: 3,
                Properties: { fold: "1" },
                Children: [{ Type: "NodeText", Data: "Nested H3" }],
            },
            {
                ID: "p-under-h3",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "hidden under h2 and h3" }],
            },
            {
                ID: "h2-2026",
                Type: "NodeHeading",
                HeadingLevel: 2,
                Children: [{ Type: "NodeText", Data: "2026" }],
            },
            {
                ID: "p-visible",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "visible under 2026" }],
            },
        ],
    };

    const blocks = extractDocBlocks(doc);
    assert.deepEqual(
        blocks.map((b) => ({ id: b.id, folded: b.foldedAncestors })),
        [
            { id: "h2-2025", folded: [] },
            { id: "p-under-h2", folded: ["h2-2025"] },
            { id: "h3-nested", folded: ["h2-2025"] },
            { id: "p-under-h3", folded: ["h2-2025", "h3-nested"] },
            { id: "h2-2026", folded: [] },
            { id: "p-visible", folded: [] },
        ],
    );
});

test("extractDocBlocks keeps first child of folded NodeListItem visible and marks nested children folded", () => {
    const doc: SyAstNode = {
        ID: "doc-2",
        Type: "NodeDocument",
        Children: [
            {
                ID: "list-1",
                Type: "NodeList",
                Children: [
                    {
                        ID: "li-1",
                        Type: "NodeListItem",
                        Properties: { fold: "1" },
                        Children: [
                            { Type: "NodeTaskListItemMarker" },
                            {
                                ID: "p-title",
                                Type: "NodeParagraph",
                                Children: [{ Type: "NodeText", Data: "Parent task" }],
                            },
                            {
                                ID: "sublist-1",
                                Type: "NodeList",
                                Children: [
                                    {
                                        ID: "li-child",
                                        Type: "NodeListItem",
                                        Children: [
                                            {
                                                ID: "p-child",
                                                Type: "NodeParagraph",
                                                Children: [{ Type: "NodeText", Data: "Nested hidden item" }],
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    };

    const blocks = extractDocBlocks(doc);
    assert.deepEqual(blocks, [
        { id: "p-title", type: "NodeParagraph", text: "Parent task", foldedAncestors: [] },
        { id: "p-child", type: "NodeParagraph", text: "Nested hidden item", foldedAncestors: ["li-1"] },
    ]);
});

test("extractBlockText handles inline marks, HTML entities, inline-math, code blocks, tables, and ZWSP", () => {
    const para: SyAstNode = {
        ID: "p1",
        Type: "NodeParagraph",
        Children: [
            { Type: "NodeText", Data: "Use\u200b " },
            { Type: "NodeTextMark", TextMarkType: "strong", TextMarkTextContent: "A &amp; B" },
            { Type: "NodeText", Data: " with " },
            { Type: "NodeTextMark", TextMarkType: "inline-math", TextMarkInlineMathContent: "\\epsilon" },
        ],
    };
    assert.equal(extractBlockText(para), "Use A & B with \\epsilon");

    const table: SyAstNode = {
        ID: "t1",
        Type: "NodeTable",
        Children: [
            {
                Type: "NodeTableRow",
                Children: [
                    { Type: "NodeTableCell", Children: [{ Type: "NodeText", Data: "Col1" }] },
                    { Type: "NodeTableCell", Children: [{ Type: "NodeText", Data: "Col2" }] },
                ],
            },
        ],
    };
    assert.equal(extractBlockText(table), "Col1\tCol2\n");
});

test("extractDocBlocks handles 1500-block long document in exact order and respects zoomBlockId", () => {
    const children: SyAstNode[] = [];
    for (let i = 0; i < 1500; i++) {
        children.push({
            ID: `b-${i}`,
            Type: i === 500 || i === 505 ? "NodeHeading" : "NodeParagraph",
            HeadingLevel: i === 500 || i === 505 ? 2 : undefined,
            Children: [{ Type: "NodeText", Data: `block content #${i}` }],
        });
    }
    const doc: SyAstNode = { ID: "long-doc", Type: "NodeDocument", Children: children };

    const all = extractDocBlocks(doc);
    assert.equal(all.length, 1500);
    assert.equal(all[0].id, "b-0");
    assert.equal(all[1499].id, "b-1499");

    const zoomed = extractDocBlocks(doc, { zoomBlockId: "b-500" });
    assert.deepEqual(
        zoomed.map((b) => b.id),
        ["b-500", "b-501", "b-502", "b-503", "b-504"],
    );
});

test("loadDocumentBlocks falls back to getDocBlocksOrders + getBlockDOMs when getFile fails", async () => {
    const blocks = await loadDocumentBlocks({
        rootId: "doc-enc",
        notebookId: "box-enc",
        docPath: "/doc-enc.sy",
        getFile: async () => {
            throw new Error("encrypted");
        },
        post: async (url) => {
            if (url === "/api/block/getDocBlocksOrders") {
                return { code: 0, msg: "", data: ["b1", "b2"] };
            }
            if (url === "/api/block/getBlockDOMs") {
                return {
                    code: 0,
                    msg: "",
                    data: {
                        b1: `<div data-node-id="b1" data-type="NodeParagraph"><div>Encrypted &amp; safe</div></div>`,
                        b2: `<div data-node-id="b2" data-type="NodeList"><div>Container</div></div>`,
                    },
                };
            }
            return { code: -1, msg: "unexpected", data: null };
        },
    });
    assert.deepEqual(blocks, [
        { id: "b1", type: "NodeParagraph", text: "Encrypted & safe", foldedAncestors: [] },
    ]);
});
