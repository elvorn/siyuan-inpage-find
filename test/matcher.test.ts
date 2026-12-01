import test from "node:test";
import assert from "node:assert/strict";
import {
    buildGoRegexForKeyword,
    escapeGoRegex,
    escapeGoReplacement,
    findKeywordMatches,
    searchDocumentBlocks,
} from "../src/search/matcher.ts";

test("findKeywordMatches handles case-insensitive and case-sensitive matching", () => {
    const ci = findKeywordMatches("Foo bar FOO foo", "foo", { matchCase: false, wholeWord: false });
    assert.deepEqual(ci, [
        { start: 0, end: 3 },
        { start: 8, end: 11 },
        { start: 12, end: 15 },
    ]);

    const cs = findKeywordMatches("Foo bar FOO foo", "foo", { matchCase: true, wholeWord: false });
    assert.deepEqual(cs, [{ start: 12, end: 15 }]);
});

test("findKeywordMatches matches non-overlapping occurrences and CJK/symbols", () => {
    assert.deepEqual(
        findKeywordMatches("aaaaa", "aa", { matchCase: false, wholeWord: false }),
        [
            { start: 0, end: 2 },
            { start: 2, end: 4 },
        ],
    );

    const cjk = findKeywordMatches("思源页内查找，比一般查找更快", "查找", { matchCase: false, wholeWord: false });
    assert.equal(cjk.length, 2);
    assert.deepEqual(cjk, [
        { start: 4, end: 6 },
        { start: 10, end: 12 },
    ]);

    const sym = findKeywordMatches("a->b and c->d (a+b)*2", "a+b", { matchCase: true, wholeWord: false });
    assert.deepEqual(sym, [{ start: 15, end: 18 }]);
});

test("findKeywordMatches wholeWord aligns with Go RE2 ASCII word boundaries", () => {
    const res = findKeywordMatches("foo foobar bar_foo (foo) foo!", "foo", {
        matchCase: false,
        wholeWord: true,
    });
    assert.deepEqual(res, [
        { start: 0, end: 3 },
        { start: 20, end: 23 },
        { start: 25, end: 28 },
    ]);

    // CJK query with wholeWord enabled still matches inside Chinese text
    const cjk = findKeywordMatches("这是查找功能", "查找", { matchCase: false, wholeWord: true });
    assert.deepEqual(cjk, [{ start: 2, end: 4 }]);
});

test("Go RE2 regex & replacement escaping prevents regex/capture-group injection", () => {
    assert.equal(escapeGoRegex("a.b+c*(d)?[e]{1}^$|\\"), "a\\.b\\+c\\*\\(d\\)\\?\\[e\\]\\{1\\}\\^\\$\\|\\\\");
    assert.equal(buildGoRegexForKeyword("foo.bar", { matchCase: false, wholeWord: false }), "(?i)foo\\.bar");
    assert.equal(buildGoRegexForKeyword("foo.bar", { matchCase: true, wholeWord: true }), "\\bfoo\\.bar\\b");
    assert.equal(buildGoRegexForKeyword("查找", { matchCase: false, wholeWord: true }), "(?i)查找");
    assert.equal(escapeGoReplacement("$1 price is $100 and $$"), "$$1 price is $$100 and $$$$");
});

test("searchDocumentBlocks assigns sequential globalIndex and per-block matchIndexInBlock", () => {
    const matches = searchDocumentBlocks(
        [
            { id: "b1", type: "NodeParagraph", text: "alpha beta alpha", foldedAncestors: [] },
            { id: "b2", type: "NodeParagraph", text: "gamma", foldedAncestors: ["h1"] },
            { id: "b3", type: "NodeParagraph", text: "ALPHA", foldedAncestors: ["h1"] },
        ],
        "alpha",
        { matchCase: false, wholeWord: false },
    );
    assert.equal(matches.length, 3);
    assert.deepEqual(
        matches.map((m) => ({ g: m.globalIndex, id: m.blockId, i: m.matchIndexInBlock, f: m.foldedAncestors })),
        [
            { g: 0, id: "b1", i: 0, f: [] },
            { g: 1, id: "b1", i: 1, f: [] },
            { g: 2, id: "b3", i: 0, f: ["h1"] },
        ],
    );
});
