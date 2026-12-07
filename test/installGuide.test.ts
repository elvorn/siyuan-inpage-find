import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
    INSTALL_GUIDE_MAX_CHARS,
    INSTALL_GUIDE_VERSION,
    buildInstallGuideContentHtml,
    formatInstallGuideText,
    shouldShowInstallGuide,
} from "../src/ui/InstallGuideDialog.ts";

test("shouldShowInstallGuide triggers only until current guideVersion is persisted", () => {
    assert.equal(shouldShowInstallGuide(null), true);
    assert.equal(shouldShowInstallGuide(undefined), true);
    assert.equal(shouldShowInstallGuide(""), true);
    assert.equal(shouldShowInstallGuide({}), true);
    assert.equal(shouldShowInstallGuide({ guideVersion: 0 }), true);
    assert.equal(shouldShowInstallGuide({ guideVersion: "1" }), true);
    assert.equal(shouldShowInstallGuide({ guideVersion: INSTALL_GUIDE_VERSION }), false);
});

test("formatInstallGuideText substitutes platform shortcuts and stays within 100 chars across all locales", () => {
    const i18nDir = path.resolve(process.cwd(), "src/i18n");
    for (const loc of ["en_US", "zh_CN", "ja_JP", "ko_KR"]) {
        const data = JSON.parse(fs.readFileSync(path.join(i18nDir, `${loc}.json`), "utf8")) as Record<string, string>;
        for (const isMac of [true, false]) {
            const text = formatInstallGuideText(data.guideBody, isMac);
            assert.ok(text.length > 0, `${loc} guideBody must be non-empty`);
            assert.ok(
                text.length <= INSTALL_GUIDE_MAX_CHARS,
                `${loc} (isMac=${isMac}) guideBody length ${text.length} exceeds ${INSTALL_GUIDE_MAX_CHARS}: ${text}`,
            );
            assert.ok(!text.includes("{findKey}") && !text.includes("{replaceKey}"), `Unreplaced placeholders in ${loc}`);
        }
    }
});

test("buildInstallGuideContentHtml escapes HTML and marks shortcut keys and confirm button", () => {
    const html = buildInstallGuideContentHtml('Use ⌘F & <⌥⌘F> to search.', 'Got it "now"');
    assert.ok(html.includes('<kbd class="lf-guide__kbd">⌘F</kbd>'));
    assert.ok(html.includes('<kbd class="lf-guide__kbd">⌥⌘F</kbd>'));
    assert.ok(html.includes("&amp; &lt;"));
    assert.ok(html.includes('data-lf-guide-confirm="true"'));
    assert.ok(html.includes("Got it &quot;now&quot;"));
});
