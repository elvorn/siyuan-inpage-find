# In-Page Find

A **Linear-style**, **VS Code-inspired** in-page find and replace-all plugin for SiYuan Note.

*Localizations: [简体中文](README_zh_CN.md) · [日本語](README_ja_JP.md) · [한국어](README_ko_KR.md)*

Built to fix the three biggest frustrations with existing in-page search plugins: **missed matches in dynamically loaded long documents, hidden matches inside folded blocks, and unreliable replace-all behavior**.

![Preview](preview.png)

---

## Key Features

- **Full-Document Long-Doc Search**
  Indexes the document's authoritative `.sy` AST directly (automatically falling back to kernel block-order + block-DOM APIs for encrypted notebooks). Even documents with thousands of blocks are searched in full, and jumping to an unloaded block loads its surrounding context right inside the active tab.
- **Folded-Block Search & Auto-Unfold**
  Tracks nested folded headings and folded containers (list items, blockquotes, superblocks, and callouts). When you step into a collapsed section, ancestors unfold automatically from outermost to innermost while keyboard focus stays locked in the find box so hitting `Enter` repeatedly just works.
- **Zero-DOM-Mutation Highlighting**
  Renders all highlights via the native CSS Custom Highlight API (`CSS.highlights`) without injecting `<mark>` or extra `<span>` tags into Protyle. Skips SiYuan zero-width spaces (`\u200b`) so matches spanning inline formatting highlight cleanly, ignores embedded blocks and code-block toolbars/line numbers, and falls back to a subtle accent outline for rendered blocks like KaTeX math.
- **Atomic Kernel Replace All**
  Flushes pending editor transactions first, then invokes SiYuan's native `/api/search/findReplace` scoped strictly to matched leaf blocks in the current document (with literal regex and `$` escaping; document titles stay untouched). History snapshots and index updates happen atomically in the kernel, followed by a post-replace verification pass.
- **Linear Aesthetic & VS Code Shortcuts**
  Adapts cleanly to dark and light themes with frosted translucency, `tabular-nums` counters, IME composition protection, single-line selection prefill, zoom-in scope awareness, and clean passthrough inside PDF viewers and dialogs.

---

## Keyboard Shortcuts

| Action | macOS | Windows / Linux | Notes |
| --- | --- | --- | --- |
| Open Find | `⌘ F` | `Ctrl + F` | Active inside editor; prefills single-line selection |
| Open Find & Replace | `⌥ ⌘ F` | `Ctrl + H` | Opens the bar with Replace All expanded |
| Next Match | `Enter` | `Enter` | Wraps around; auto-unfolds & loads unloaded blocks |
| Previous Match | `⇧ Enter` | `Shift + Enter` | Wraps backward |
| Toggle Match Case (`Aa`) | `⌥ C` | `Alt + C` | While find input is focused |
| Toggle Whole Word (`Ab`) | `⌥ W` | `Alt + W` | While find input is focused |
| Replace All | `Enter` | `Enter` | While replace input is focused |
| Close Find Bar | `Esc` | `Esc` | Clears highlights and restores editor focus |

> There is no toolbar icon by design—click inside a note and press `⌘ F` / `Ctrl + F` directly (a short quick-start prompt also appears on first launch). Also registers customizable **In-Page Find** and **In-Page Find & Replace** commands under SiYuan Settings → Keymap → Plugins.

---

## Notes & Current Scope

- **Avoid shortcut overlap**: Disable any other in-page find plugin bound to `Cmd/Ctrl + F` so two find bars do not open at once.
- **Literal keyword matching**: Focused on fast, predictable keyword matching with Match Case and Whole Word toggles (no pinyin, fuzzy, or regex modes).
- **Cross-format replace safety**: Matches spanning inline style boundaries (e.g. searching `foobar` across `**foo**bar`) are highlighted and navigable, while kernel Replace All leaves them untouched to preserve formatting and reports the remaining count transparently.
- **Supported frontends**: SiYuan `>= 3.7.0` desktop (`desktop`, `desktop-window`, `browser-desktop`). Mobile touch UI is not targeted yet.

---

## License

[MIT](LICENSE)
