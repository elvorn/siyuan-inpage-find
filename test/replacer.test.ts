import test from "node:test";
import assert from "node:assert/strict";
import { executeReplaceAll } from "../src/search/replacer.ts";
import type { DocBlockEntry } from "../src/types.ts";

test("executeReplaceAll flushes, scopes kernel findReplace to matched leaf IDs, and verifies count", async () => {
    let flushed = false;
    let reloaded = false;
    let capturedPayload: Record<string, unknown> | undefined;
    let blocks: DocBlockEntry[] = [
        { id: "p1", type: "NodeParagraph", text: "Replace foo and Foo here", foldedAncestors: [] },
        { id: "p2", type: "NodeParagraph", text: "Unmatched paragraph", foldedAncestors: [] },
        { id: "p3", type: "NodeParagraph", text: "Folded FOO inside heading", foldedAncestors: ["h1"] },
    ];

    const res = await executeReplaceAll(
        "foo",
        "$bar",
        { matchCase: false, wholeWord: false },
        {
            notebookId: "nb-1",
            docPath: "/doc-1.sy",
            flushPending: () => {
                flushed = true;
            },
            reloadProtyle: () => {
                reloaded = true;
            },
            loadBlocks: async () => blocks,
            waitMs: async () => {},
            post: async (url, body) => {
                assert.equal(url, "/api/search/findReplace");
                capturedPayload = body;
                // Simulate kernel AST replacement on matched blocks
                blocks = blocks.map((b) =>
                    (body?.ids as string[]).includes(b.id)
                        ? { ...b, text: b.text.replace(/foo/gi, "$bar") }
                        : b,
                );
                return { code: 0, msg: "", data: null };
            },
        },
    );

    assert.equal(flushed, true);
    assert.equal(reloaded, true);
    assert.equal(res.ok, true);
    assert.equal(res.beforeCount, 3);
    assert.equal(res.replacedCount, 3);
    assert.equal(res.remainingCount, 0);
    assert.deepEqual(capturedPayload?.ids, ["p1", "p3"]);
    assert.equal(capturedPayload?.method, 3);
    assert.equal(capturedPayload?.k, "(?i)foo");
    assert.equal(capturedPayload?.r, "$$bar");
    assert.deepEqual(capturedPayload?.paths, ["nb-1/doc-1.sy"]);
    assert.equal("boxes" in (capturedPayload ?? {}), false);
    assert.equal((capturedPayload?.replaceTypes as Record<string, boolean>).docTitle, false);
});

test("executeReplaceAll handles replacement containing query accurately", async () => {
    let blocks: DocBlockEntry[] = [
        { id: "p1", type: "NodeParagraph", text: "foo and foo", foldedAncestors: [] },
    ];

    const res = await executeReplaceAll(
        "foo",
        "foobar",
        { matchCase: true, wholeWord: false },
        {
            notebookId: "nb-1",
            loadBlocks: async () => blocks,
            waitMs: async () => {},
            post: async () => {
                blocks = [{ id: "p1", type: "NodeParagraph", text: "foobar and foobar", foldedAncestors: [] }];
                return { code: 0, msg: "", data: null };
            },
        },
    );

    assert.equal(res.ok, true);
    assert.equal(res.beforeCount, 2);
    assert.equal(res.replacedCount, 2);
    assert.equal(res.remainingCount, 0);
});

test("executeReplaceAll reports partial replacement and kernel errors honestly", async () => {
    // Simulate a cross-inline-mark match that kernel AST leaves untouched
    const blocks: DocBlockEntry[] = [
        { id: "p1", type: "NodeParagraph", text: "hello world", foldedAncestors: [] },
    ];
    const partial = await executeReplaceAll(
        "hello",
        "hi",
        { matchCase: true, wholeWord: false },
        {
            notebookId: "nb-1",
            loadBlocks: async () => blocks,
            waitMs: async () => {},
            post: async () => ({ code: 0, msg: "", data: null }),
        },
    );
    assert.equal(partial.ok, true);
    assert.equal(partial.replacedCount, 0);
    assert.equal(partial.remainingCount, 1);

    const errRes = await executeReplaceAll(
        "hello",
        "hi",
        { matchCase: true, wholeWord: false },
        {
            notebookId: "nb-1",
            loadBlocks: async () => blocks,
            waitMs: async () => {},
            post: async () => ({ code: 1, msg: "file changed", data: null }),
        },
    );
    assert.equal(errRes.ok, false);
    assert.equal(errRes.error, "file changed");
});
