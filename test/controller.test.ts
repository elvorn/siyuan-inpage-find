import test from "node:test";
import assert from "node:assert/strict";
import { FindController, type ActiveProtyleAdapter } from "../src/search/controller.ts";
import type { SyAstNode } from "../src/types.ts";

function makeFakeElement(nodeId?: string, dataType?: string): any {
    const attrs = new Map<string, string>();
    if (nodeId) attrs.set("data-node-id", nodeId);
    if (dataType) attrs.set("data-type", dataType);
    const classes = new Set<string>();
    return {
        isConnected: true,
        clientHeight: 24,
        parentElement: null,
        scrollTop: 0,
        classList: {
            add: (c: string) => classes.add(c),
            remove: (c: string) => classes.delete(c),
            contains: (c: string) => classes.has(c),
        },
        getAttribute: (k: string) => attrs.get(k) ?? null,
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        getBoundingClientRect: () => ({ top: 200, bottom: 224, height: 24, width: 300 }),
        scrollTo: () => {},
        scrollIntoView: () => {},
    };
}

test("FindController unfolds folded ancestors, dynamically loads unloaded blocks, and wraps navigation", async () => {
    const docAst: SyAstNode = {
        ID: "doc-long",
        Type: "NodeDocument",
        Children: [
            {
                ID: "b-top",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "target at top" }],
            },
            {
                ID: "h-fold",
                Type: "NodeHeading",
                HeadingLevel: 2,
                Properties: { fold: "1" },
                Children: [{ Type: "NodeText", Data: "Folded section" }],
            },
            {
                ID: "b-folded-far",
                Type: "NodeParagraph",
                Children: [{ Type: "NodeText", Data: "target inside folded far block" }],
            },
        ],
    };

    const renderedBlocks = new Map<string, any>();
    renderedBlocks.set("b-top", makeFakeElement("b-top", "NodeParagraph"));

    const wysiwygEl: any = {
        querySelectorAll: (selector: string) => {
            const idMatch = selector.match(/data-node-id="([^"]+)"/);
            if (idMatch) {
                const found = renderedBlocks.get(idMatch[1]);
                return found ? [found] : [];
            }
            return Array.from(renderedBlocks.values());
        },
    };
    const contentEl = makeFakeElement();
    const containerEl = makeFakeElement();

    const unfolded: string[] = [];
    const openedContexts: string[] = [];

    const adapter: ActiveProtyleAdapter = {
        rootId: "doc-long",
        notebookId: "nb-1",
        docPath: "/doc-long.sy",
        containerEl,
        contentEl,
        wysiwygEl,
        openBlockContext: async (blockId) => {
            openedContexts.push(blockId);
            renderedBlocks.set(blockId, makeFakeElement(blockId, "NodeParagraph"));
        },
    };

    const controller = new FindController({
        getFile: async () => docAst,
        post: async (url, body) => {
            if (url === "/api/block/unfoldBlock") {
                unfolded.push(String(body?.id));
                return { code: 0, msg: "", data: null };
            }
            return { code: 0, msg: "", data: null };
        },
        waitMs: async () => {},
        waitForBlockTimeoutMs: 200,
    });

    controller.bindProtyle(adapter);

    const matches = await controller.search("target", { jump: true });
    assert.equal(matches.length, 2);
    assert.equal(controller.getState().currentIndex, 0);
    assert.deepEqual(unfolded, []);
    assert.deepEqual(openedContexts, []);

    // Next -> jumps to b-folded-far (unfolds h-fold AND loads via openBlockContext!)
    await controller.next();
    assert.equal(controller.getState().currentIndex, 1);
    assert.deepEqual(unfolded, ["h-fold"]);
    assert.deepEqual(openedContexts, ["b-folded-far"]);
    assert.equal(controller.getState().lastUnfolded, true);
    // Cached foldedAncestors cleared so subsequent visit won\x27t re-unfold
    assert.deepEqual(controller.getState().matches[1].foldedAncestors, []);

    // Next wraps around to index 0
    await controller.next();
    assert.equal(controller.getState().currentIndex, 0);

    // Prev wraps backward to index 1
    await controller.prev();
    assert.equal(controller.getState().currentIndex, 1);
    assert.deepEqual(unfolded, ["h-fold"]); // NOT unfolded a second time
});
