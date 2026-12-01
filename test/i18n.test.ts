import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const LOCALES = ["en_US", "zh_CN", "ja_JP", "ko_KR"];

function extractPlaceholders(str: string): string[] {
    return Array.from(str.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort();
}

test("all i18n locale files share identical keys, non-empty values, and matching placeholders", () => {
    const i18nDir = path.resolve(process.cwd(), "src/i18n");
    const maps = new Map<string, Record<string, string>>();
    for (const loc of LOCALES) {
        const raw = fs.readFileSync(path.join(i18nDir, `${loc}.json`), "utf8");
        maps.set(loc, JSON.parse(raw) as Record<string, string>);
    }

    const base = maps.get("en_US")!;
    const baseKeys = Object.keys(base).sort();

    for (const [loc, data] of maps.entries()) {
        assert.deepEqual(Object.keys(data).sort(), baseKeys, `Key mismatch in ${loc}`);
        for (const key of baseKeys) {
            assert.ok(typeof data[key] === "string" && data[key].trim().length > 0, `Empty value for ${loc}.${key}`);
            assert.deepEqual(
                extractPlaceholders(data[key]),
                extractPlaceholders(base[key]),
                `Placeholder mismatch for ${loc}.${key}`,
            );
        }
    }
});

test("plugin.json declares all localized readme files and they exist on disk", () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "plugin.json"), "utf8"));
    for (const loc of LOCALES) {
        assert.ok(manifest.displayName[loc], `Missing displayName.${loc}`);
        assert.ok(manifest.description[loc], `Missing description.${loc}`);
        const readmeFile = manifest.readme[loc];
        assert.ok(readmeFile, `Missing readme.${loc}`);
        assert.ok(fs.existsSync(path.resolve(process.cwd(), readmeFile)), `Missing file ${readmeFile}`);
    }
});
