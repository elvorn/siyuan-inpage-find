import {
    Dialog,
    Plugin,
    fetchSyncPost,
    getAllEditor,
    openTab,
    type IProtyle,
    type Protyle,
} from "siyuan";
import "./style.css";
import { FindController, type ActiveProtyleAdapter } from "./search/controller.ts";
import { FindBar, type FindBarLabels } from "./ui/FindBar.ts";
import {
    INSTALL_GUIDE_STORAGE,
    INSTALL_GUIDE_VERSION,
    InstallGuideModal,
    shouldShowInstallGuide,
    type InstallGuideLabels,
} from "./ui/InstallGuideDialog.ts";
import type { KernelApiResponse } from "./types.ts";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

function buildLabels(i18n: Record<string, string>): FindBarLabels {
    const t = (key: string, fallback: string) => i18n[key] || fallback;
    return {
        findPlaceholder: t("findPlaceholder", "Find..."),
        replacePlaceholder: t("replacePlaceholder", "Replace with..."),
        matchCase: t("matchCase", "Match Case (Alt+C)"),
        wholeWord: t("wholeWord", "Match Whole Word (Alt+W)"),
        prevMatch: t("prevMatch", "Previous (Shift+Enter)"),
        nextMatch: t("nextMatch", "Next (Enter)"),
        close: t("close", "Close (Esc)"),
        toggleReplace: t("toggleReplace", "Toggle Replace"),
        replaceAll: t("replaceAll", "Replace All"),
        replaceAllTitle: t("replaceAllTitle", "Replace All (Cmd/Ctrl+Enter)"),
        noResults: t("noResults", "No results"),
        searching: t("searching", "Searching..."),
        replacing: t("replacing", "Replacing..."),
        replacedCount: t("replacedCount", "Replaced {count}"),
        replacedPartial: t("replacedPartial", "Replaced {replaced}, {remaining} left"),
        sameReplacement: t("sameReplacement", "Replacement matches query"),
        replaceFailed: t("replaceFailed", "Replace failed: {msg}"),
        noMatchesToReplace: t("noMatchesToReplace", "No matches to replace"),
        unfoldedHint: t("unfoldedHint", "Unfolded block"),
    };
}

function buildInstallGuideLabels(i18n: Record<string, string>): InstallGuideLabels {
    const t = (key: string, fallback: string) => i18n[key] || fallback;
    return {
        title: t("guideTitle", "In-Page Find — Quick Start"),
        bodyTemplate: t(
            "guideBody",
            "No toolbar icon—click inside a note and press {findKey} to find or {replaceKey} to replace.",
        ),
        confirm: t("guideConfirm", "Got it"),
    };
}

function getSelectedSingleLineText(container: HTMLElement): string | undefined {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        return undefined;
    }
    const anchor = sel.anchorNode;
    if (!anchor || !container.contains(anchor)) {
        return undefined;
    }
    const text = sel.toString().replace(/\u200b/g, "").trim();
    if (!text || text.includes("\n") || text.length > 120) {
        return undefined;
    }
    return text;
}

async function kernelPost(
    url: string,
    body?: Record<string, unknown>,
): Promise<KernelApiResponse<unknown>> {
    const res = await fetchSyncPost(url, body);
    return {
        code: typeof res?.code === "number" ? res.code : -1,
        msg: typeof res?.msg === "string" ? res.msg : "",
        data: res?.data,
    };
}

async function kernelGetFile(path: string): Promise<unknown> {
    const response = await fetch("/api/file/getFile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
    });
    if (!response.ok) {
        throw new Error(`getFile failed: HTTP ${response.status}`);
    }
    const text = await response.text();
    return JSON.parse(text);
}

export default class SiYuanInPageFindPlugin extends Plugin {
    private controller!: FindController;
    private findBar!: FindBar;
    private lastProtyle: IProtyle | null = null;
    private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
    private onSwitchProtyle: ((e: CustomEvent<{ protyle: IProtyle }>) => void) | null = null;
    private onLoadedDynamic: ((e: CustomEvent<{ protyle: IProtyle }>) => void) | null = null;
    private onLoadedStatic: ((e: CustomEvent<{ protyle: IProtyle }>) => void) | null = null;
    private onDestroyProtyle: ((e: CustomEvent<{ protyle: IProtyle }>) => void) | null = null;
    private onWsMain: ((e: CustomEvent<{ cmd?: string }>) => void) | null = null;
    private highlightRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    private guideModal: InstallGuideModal | null = null;
    private guideChecked = false;
    private unloaded = false;

    onload(): void {
        this.unloaded = false;
        this.guideChecked = false;
        this.controller = new FindController({
            post: kernelPost,
            getFile: kernelGetFile,
            onStateChange: (state) => {
                this.findBar?.updateState(state);
            },
        });

        this.findBar = new FindBar(
            this.controller,
            buildLabels((this.i18n || {}) as Record<string, string>),
            () => {
                this.clearRefreshTimer();
            },
        );

        this.addCommand({
            langKey: "openFind",
            hotkey: "⌘F",
            editorCallback: (protyle) => {
                this.openForProtyle(protyle, false);
            },
        });

        this.addCommand({
            langKey: "openReplace",
            hotkey: "⌥⌘F",
            editorCallback: (protyle) => {
                this.openForProtyle(protyle, true);
            },
        });

        this.keydownHandler = (e: KeyboardEvent) => this.handleGlobalKeydown(e);
        window.addEventListener("keydown", this.keydownHandler, true);

        this.onSwitchProtyle = (e) => {
            const p = e.detail?.protyle;
            if (!p) return;
            this.lastProtyle = p;
            if (this.findBar.isOpen()) {
                this.bindProtyle(p);
                const q = this.controller.getState().query;
                if (q) {
                    void this.controller.search(q, { forceReload: true, jump: false });
                }
            }
        };
        this.onLoadedStatic = (e) => {
            const p = e.detail?.protyle;
            if (!p) return;
            if (!this.lastProtyle) {
                this.lastProtyle = p;
            }
            if (this.findBar.isOpen() && this.isBoundTo(p)) {
                this.controller.invalidateCache();
                this.scheduleHighlightRefresh();
            }
        };
        this.onLoadedDynamic = (e) => {
            const p = e.detail?.protyle;
            if (p && this.findBar.isOpen() && this.isBoundTo(p)) {
                this.scheduleHighlightRefresh();
            }
        };
        this.onDestroyProtyle = (e) => {
            const p = e.detail?.protyle;
            if (p && this.lastProtyle === p) {
                this.lastProtyle = null;
            }
            if (p && this.findBar.isOpen() && this.isBoundTo(p)) {
                this.findBar.close(false);
            }
        };
        this.onWsMain = (e) => {
            const cmd = e.detail?.cmd;
            if (cmd === "transactions" || cmd === "reloadProtyle" || cmd === "syncing") {
                this.controller.invalidateCache();
                if (this.findBar.isOpen() && cmd === "reloadProtyle") {
                    const q = this.controller.getState().query;
                    if (q) {
                        void this.controller.search(q, { forceReload: true, jump: false, preserveMatch: true });
                    }
                }
            }
        };

        this.eventBus.on("switch-protyle", this.onSwitchProtyle);
        this.eventBus.on("loaded-protyle-static", this.onLoadedStatic);
        this.eventBus.on("loaded-protyle-dynamic", this.onLoadedDynamic);
        this.eventBus.on("destroy-protyle", this.onDestroyProtyle);
        this.eventBus.on("ws-main", this.onWsMain);
    }

    onLayoutReady(): void {
        void this.maybeShowInstallGuide();
    }

    onunload(): void {
        this.unloaded = true;
        this.guideModal?.dispose();
        this.guideModal = null;
        this.clearRefreshTimer();
        if (this.keydownHandler) {
            window.removeEventListener("keydown", this.keydownHandler, true);
            this.keydownHandler = null;
        }
        if (this.onSwitchProtyle) {
            this.eventBus.off("switch-protyle", this.onSwitchProtyle);
        }
        if (this.onLoadedStatic) {
            this.eventBus.off("loaded-protyle-static", this.onLoadedStatic);
        }
        if (this.onLoadedDynamic) {
            this.eventBus.off("loaded-protyle-dynamic", this.onLoadedDynamic);
        }
        if (this.onDestroyProtyle) {
            this.eventBus.off("destroy-protyle", this.onDestroyProtyle);
        }
        if (this.onWsMain) {
            this.eventBus.off("ws-main", this.onWsMain);
        }
        this.controller?.clear();
        this.findBar?.destroy();
        this.lastProtyle = null;
    }

    private async maybeShowInstallGuide(): Promise<void> {
        if (this.guideChecked || this.unloaded) {
            return;
        }
        this.guideChecked = true;
        let saved: unknown = null;
        try {
            saved = await this.loadData(INSTALL_GUIDE_STORAGE);
        } catch {
            saved = null;
        }
        if (this.unloaded || !shouldShowInstallGuide(saved)) {
            return;
        }
        const labels = buildInstallGuideLabels((this.i18n || {}) as Record<string, string>);
        const modal = new InstallGuideModal(
            labels,
            IS_MAC,
            async () => {
                await this.saveData(INSTALL_GUIDE_STORAGE, { guideVersion: INSTALL_GUIDE_VERSION });
                if (this.guideModal === modal) {
                    this.guideModal = null;
                }
            },
            Dialog,
        );
        this.guideModal = modal;
        modal.show();
    }

    private handleGlobalKeydown(e: KeyboardEvent): void {
        if (this.guideModal?.isOpen()) {
            return;
        }
        const target = e.target as HTMLElement | null;
        if (target?.closest?.(".b3-dialog, .pdf__outer, .b3-menu, webview")) {
            return;
        }

        const primaryMod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
        const key = e.key.toLowerCase();
        const isKeyF = key === "f" || e.code === "KeyF";
        const isKeyH = key === "h" || e.code === "KeyH";

        const isFindHotkey = primaryMod && !e.altKey && !e.shiftKey && isKeyF;
        const isReplaceHotkey = IS_MAC
            ? (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && isKeyF)
            : (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && isKeyH);

        if (!isFindHotkey && !isReplaceHotkey) {
            return;
        }

        const inFindBar = Boolean(target?.closest?.(".linear-find-bar"));
        const targetProtyleEl = target?.closest?.(".protyle") as HTMLElement | null;

        // Only intercept when focus is inside an editor Protyle or our Find bar
        if (!inFindBar && !targetProtyleEl) {
            return;
        }

        const protyle = this.resolveProtyle(targetProtyleEl);
        if (!protyle) {
            return;
        }

        e.preventDefault();
        e.stopImmediatePropagation();
        this.openForProtyle(protyle, isReplaceHotkey);
    }

    private resolveProtyle(hintEl: HTMLElement | null): IProtyle | null {
        const editors: Protyle[] = getAllEditor() || [];
        if (hintEl) {
            const match = editors.find((ed) => ed?.protyle?.element === hintEl);
            if (match?.protyle) {
                return match.protyle;
            }
        }

        const activeWnd = document.querySelector(".layout__wnd--active");
        if (activeWnd) {
            const visibleProtyleEl = activeWnd.querySelector(".protyle:not(.fn__none)");
            if (visibleProtyleEl) {
                const match = editors.find((ed) => ed?.protyle?.element === visibleProtyleEl);
                if (match?.protyle) {
                    return match.protyle;
                }
            }
        }

        if (this.lastProtyle?.element?.isConnected && !this.lastProtyle.element.classList.contains("fn__none")) {
            return this.lastProtyle;
        }

        const fallback = editors.find(
            (ed) => ed?.protyle?.element?.isConnected && !ed.protyle.element.classList.contains("fn__none"),
        );
        return fallback?.protyle ?? null;
    }

    private isBoundTo(protyle: IProtyle): boolean {
        const bound = this.controller.getActiveProtyle();
        return Boolean(bound && bound.containerEl === protyle.element);
    }

    private bindProtyle(protyle: IProtyle): ActiveProtyleAdapter {
        const instance = protyle.getInstance?.() as (Protyle & {
            flushPendingTransactions?: () => Promise<void>;
        }) | undefined;

        const adapter: ActiveProtyleAdapter = {
            rootId: protyle.block?.rootID || "",
            notebookId: protyle.notebookId || "",
            docPath: protyle.path || "",
            zoomBlockId:
                protyle.block?.showAll && protyle.block.id !== protyle.block.rootID
                    ? protyle.block.id
                    : undefined,
            containerEl: protyle.element,
            contentEl: protyle.contentElement ?? null,
            wysiwygEl: protyle.wysiwyg?.element ?? null,
            flushPending: async () => {
                await instance?.flushPendingTransactions?.();
            },
            reload: () => {
                instance?.reload?.(false);
            },
            focusEditor: () => {
                instance?.focus?.();
            },
            openBlockContext: async (blockId: string) => {
                await openTab({
                    app: this.app,
                    doc: {
                        id: blockId,
                        action: ["cb-get-context"],
                    },
                    keepCursor: false,
                });
            },
        };

        this.controller.bindProtyle(adapter);
        this.findBar.mountInto(protyle.element);
        return adapter;
    }

    private openForProtyle(protyle: IProtyle, withReplace: boolean): void {
        this.lastProtyle = protyle;
        this.bindProtyle(protyle);
        const initialQuery = protyle.wysiwyg?.element
            ? getSelectedSingleLineText(protyle.wysiwyg.element)
            : undefined;
        this.findBar.open({ withReplace, initialQuery });
    }

    private scheduleHighlightRefresh(): void {
        this.clearRefreshTimer();
        this.highlightRefreshTimer = setTimeout(() => {
            this.highlightRefreshTimer = null;
            this.controller.refreshHighlights();
        }, 40);
    }

    private clearRefreshTimer(): void {
        if (this.highlightRefreshTimer !== null) {
            clearTimeout(this.highlightRefreshTimer);
            this.highlightRefreshTimer = null;
        }
    }
}
