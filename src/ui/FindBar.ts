import type { ControllerState, FindController } from "../search/controller.ts";

export interface FindBarLabels {
    findPlaceholder: string;
    replacePlaceholder: string;
    matchCase: string;
    wholeWord: string;
    prevMatch: string;
    nextMatch: string;
    close: string;
    toggleReplace: string;
    replaceAll: string;
    replaceAllTitle: string;
    noResults: string;
    searching: string;
    replacing: string;
    replacedCount: string;
    replacedPartial: string;
    sameReplacement: string;
    replaceFailed: string;
    noMatchesToReplace: string;
    unfoldedHint: string;
}

const SVG_CHEVRON = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M4.25 2.75L7.5 6L4.25 9.25" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SVG_UP = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 12.5V3.5M8 3.5L4.25 7.25M8 3.5L11.75 7.25" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SVG_DOWN = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3.5V12.5M8 12.5L4.25 8.75M8 12.5L11.75 8.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SVG_CLOSE = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.25 4.25L11.75 11.75M11.75 4.25L4.25 11.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

function formatTemplate(tpl: string, vars: Record<string, string | number>): string {
    return tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}

export class FindBar {
    readonly rootEl: HTMLElement;
    private readonly controller: FindController;
    private readonly labels: FindBarLabels;
    private readonly onCloseCallback: () => void;

    private readonly toggleReplaceBtn: HTMLButtonElement;
    private readonly findInput: HTMLInputElement;
    private readonly caseBtn: HTMLButtonElement;
    private readonly wholeWordBtn: HTMLButtonElement;
    private readonly countEl: HTMLSpanElement;
    private readonly prevBtn: HTMLButtonElement;
    private readonly nextBtn: HTMLButtonElement;
    private readonly closeBtn: HTMLButtonElement;

    private readonly replaceRowEl: HTMLDivElement;
    private readonly replaceInput: HTMLInputElement;
    private readonly replaceAllBtn: HTMLButtonElement;
    private readonly statusEl: HTMLDivElement;

    private isOpenState = false;
    private replaceExpanded = false;
    private isComposing = false;
    private inputDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private statusClearTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        controller: FindController,
        labels: FindBarLabels,
        onClose: () => void,
    ) {
        this.controller = controller;
        this.labels = labels;
        this.onCloseCallback = onClose;

        this.rootEl = document.createElement("div");
        this.rootEl.className = "linear-find-bar";
        this.rootEl.setAttribute("role", "dialog");
        this.rootEl.setAttribute("aria-label", labels.findPlaceholder);
        this.rootEl.dataset.open = "false";

        // Left chevron rail (mirrors VS Code collapsible replace toggle)
        this.toggleReplaceBtn = document.createElement("button");
        this.toggleReplaceBtn.type = "button";
        this.toggleReplaceBtn.className = "lf-chevron-btn";
        this.toggleReplaceBtn.title = labels.toggleReplace;
        this.toggleReplaceBtn.setAttribute("aria-expanded", "false");
        this.toggleReplaceBtn.innerHTML = SVG_CHEVRON;

        const bodyEl = document.createElement("div");
        bodyEl.className = "lf-body";

        // Row 1: Find
        const findRowEl = document.createElement("div");
        findRowEl.className = "lf-row lf-row--find";

        const findInputWrap = document.createElement("div");
        findInputWrap.className = "lf-input-wrap";

        this.findInput = document.createElement("input");
        this.findInput.type = "text";
        this.findInput.className = "lf-input";
        this.findInput.placeholder = labels.findPlaceholder;
        this.findInput.spellcheck = false;
        this.findInput.autocomplete = "off";

        const inlineToggles = document.createElement("div");
        inlineToggles.className = "lf-inline-toggles";

        this.caseBtn = document.createElement("button");
        this.caseBtn.type = "button";
        this.caseBtn.className = "lf-toggle-btn";
        this.caseBtn.textContent = "Aa";
        this.caseBtn.title = labels.matchCase;
        this.caseBtn.setAttribute("aria-pressed", "false");

        this.wholeWordBtn = document.createElement("button");
        this.wholeWordBtn.type = "button";
        this.wholeWordBtn.className = "lf-toggle-btn";
        this.wholeWordBtn.textContent = "Ab";
        this.wholeWordBtn.title = labels.wholeWord;
        this.wholeWordBtn.setAttribute("aria-pressed", "false");

        inlineToggles.append(this.caseBtn, this.wholeWordBtn);
        findInputWrap.append(this.findInput, inlineToggles);

        this.countEl = document.createElement("span");
        this.countEl.className = "lf-count";
        this.countEl.textContent = "";

        const navActions = document.createElement("div");
        navActions.className = "lf-actions";

        this.prevBtn = document.createElement("button");
        this.prevBtn.type = "button";
        this.prevBtn.className = "lf-icon-btn";
        this.prevBtn.title = labels.prevMatch;
        this.prevBtn.innerHTML = SVG_UP;

        this.nextBtn = document.createElement("button");
        this.nextBtn.type = "button";
        this.nextBtn.className = "lf-icon-btn";
        this.nextBtn.title = labels.nextMatch;
        this.nextBtn.innerHTML = SVG_DOWN;

        this.closeBtn = document.createElement("button");
        this.closeBtn.type = "button";
        this.closeBtn.className = "lf-icon-btn";
        this.closeBtn.title = labels.close;
        this.closeBtn.innerHTML = SVG_CLOSE;

        navActions.append(this.prevBtn, this.nextBtn, this.closeBtn);
        findRowEl.append(findInputWrap, this.countEl, navActions);

        // Row 2: Replace All
        this.replaceRowEl = document.createElement("div");
        this.replaceRowEl.className = "lf-row lf-row--replace";
        this.replaceRowEl.hidden = true;

        const replaceInputWrap = document.createElement("div");
        replaceInputWrap.className = "lf-input-wrap lf-input-wrap--replace";

        this.replaceInput = document.createElement("input");
        this.replaceInput.type = "text";
        this.replaceInput.className = "lf-input";
        this.replaceInput.placeholder = labels.replacePlaceholder;
        this.replaceInput.spellcheck = false;
        this.replaceInput.autocomplete = "off";

        replaceInputWrap.append(this.replaceInput);

        this.replaceAllBtn = document.createElement("button");
        this.replaceAllBtn.type = "button";
        this.replaceAllBtn.className = "lf-primary-btn";
        this.replaceAllBtn.textContent = labels.replaceAll;
        this.replaceAllBtn.title = labels.replaceAllTitle;

        this.replaceRowEl.append(replaceInputWrap, this.replaceAllBtn);

        // Status strip (shown briefly on Replace All / unfold / error)
        this.statusEl = document.createElement("div");
        this.statusEl.className = "lf-status";
        this.statusEl.hidden = true;

        bodyEl.append(findRowEl, this.replaceRowEl, this.statusEl);
        this.rootEl.append(this.toggleReplaceBtn, bodyEl);

        this.bindEvents();
    }

    isOpen(): boolean {
        return this.isOpenState;
    }

    mountInto(container: HTMLElement): void {
        if (this.rootEl.parentElement !== container) {
            container.appendChild(this.rootEl);
        }
    }

    open(options: { withReplace?: boolean; initialQuery?: string } = {}): void {
        this.isOpenState = true;
        this.rootEl.dataset.open = "true";
        if (options.withReplace) {
            this.setReplaceExpanded(true);
        }
        if (options.initialQuery !== undefined && options.initialQuery.length > 0) {
            this.findInput.value = options.initialQuery;
            void this.controller.search(options.initialQuery, { forceReload: true, jump: true });
        } else if (this.findInput.value.length > 0) {
            void this.controller.search(this.findInput.value, { forceReload: true, jump: false });
        }
        const focusEl =
            options.withReplace && this.findInput.value.length > 0
                ? this.replaceInput
                : this.findInput;
        requestAnimationFrame(() => {
            focusEl.focus();
            focusEl.select();
        });
    }

    close(restoreEditorFocus = true): void {
        if (!this.isOpenState) {
            return;
        }
        this.isOpenState = false;
        this.rootEl.dataset.open = "false";
        this.clearTimers();
        this.hideStatus();
        this.controller.clear();
        if (restoreEditorFocus) {
            this.controller.getActiveProtyle()?.focusEditor?.();
        }
        this.onCloseCallback();
    }

    setReplaceExpanded(expanded: boolean): void {
        this.replaceExpanded = expanded;
        this.replaceRowEl.hidden = !expanded;
        this.toggleReplaceBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
        this.rootEl.classList.toggle("lf--replace-open", expanded);
    }

    updateState(state: Readonly<ControllerState>): void {
        this.caseBtn.setAttribute("aria-pressed", state.options.matchCase ? "true" : "false");
        this.caseBtn.classList.toggle("is-active", state.options.matchCase);
        this.wholeWordBtn.setAttribute("aria-pressed", state.options.wholeWord ? "true" : "false");
        this.wholeWordBtn.classList.toggle("is-active", state.options.wholeWord);

        const hasQuery = state.query.length > 0;
        const total = state.matches.length;
        const current = state.currentIndex >= 0 ? state.currentIndex + 1 : 0;

        this.countEl.classList.remove("is-empty", "is-muted");
        if (!hasQuery) {
            this.countEl.textContent = "";
        } else if (state.searching) {
            this.countEl.textContent = "...";
            this.countEl.classList.add("is-muted");
        } else if (total === 0) {
            this.countEl.textContent = this.labels.noResults;
            this.countEl.classList.add("is-empty");
        } else {
            this.countEl.textContent = `${current} / ${total}`;
        }

        const navDisabled = !hasQuery || total === 0 || state.replacing;
        this.prevBtn.disabled = navDisabled;
        this.nextBtn.disabled = navDisabled;
        this.replaceAllBtn.disabled = navDisabled;
        this.replaceAllBtn.textContent = state.replacing
            ? this.labels.replacing
            : this.labels.replaceAll;

        if (state.lastUnfolded) {
            this.showStatus(this.labels.unfoldedHint, "info", 1800);
        }
    }

    destroy(): void {
        this.clearTimers();
        this.rootEl.remove();
    }

    private clearTimers(): void {
        if (this.inputDebounceTimer !== null) {
            clearTimeout(this.inputDebounceTimer);
            this.inputDebounceTimer = null;
        }
        if (this.statusClearTimer !== null) {
            clearTimeout(this.statusClearTimer);
            this.statusClearTimer = null;
        }
    }

    private showStatus(text: string, tone: "info" | "success" | "error" = "info", durationMs = 2600): void {
        if (this.statusClearTimer !== null) {
            clearTimeout(this.statusClearTimer);
            this.statusClearTimer = null;
        }
        this.statusEl.textContent = text;
        this.statusEl.dataset.tone = tone;
        this.statusEl.hidden = false;
        if (durationMs > 0) {
            this.statusClearTimer = setTimeout(() => {
                this.hideStatus();
            }, durationMs);
        }
    }

    private hideStatus(): void {
        this.statusEl.hidden = true;
        this.statusEl.textContent = "";
        delete this.statusEl.dataset.tone;
    }

    private bindEvents(): void {
        // Prevent clicks inside the find bar from blurring or bubbling into Protyle
        this.rootEl.addEventListener("mousedown", (e) => {
            e.stopPropagation();
        });

        this.toggleReplaceBtn.addEventListener("click", () => {
            const next = !this.replaceExpanded;
            this.setReplaceExpanded(next);
            if (next) {
                this.replaceInput.focus();
            } else {
                this.findInput.focus();
            }
        });

        this.findInput.addEventListener("compositionstart", () => {
            this.isComposing = true;
        });
        this.findInput.addEventListener("compositionend", () => {
            this.isComposing = false;
            this.scheduleSearch(0);
        });
        this.findInput.addEventListener("input", () => {
            if (!this.isComposing) {
                this.scheduleSearch(85);
            }
        });

        this.replaceInput.addEventListener("input", () => {
            this.controller.setReplacement(this.replaceInput.value);
        });

        this.findInput.addEventListener("keydown", (e) => {
            if (e.isComposing || this.isComposing || e.keyCode === 229) {
                return;
            }
            if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                void this.navigateKeepingFocus(e.shiftKey ? "prev" : "next", this.findInput);
                return;
            }
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                this.close(true);
                return;
            }
            if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyC") {
                e.preventDefault();
                void this.toggleCase();
                return;
            }
            if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === "KeyW") {
                e.preventDefault();
                void this.toggleWholeWord();
            }
        });

        this.replaceInput.addEventListener("keydown", (e) => {
            if (e.isComposing || e.keyCode === 229) {
                return;
            }
            if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                void this.handleReplaceAll();
                return;
            }
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                this.close(true);
            }
        });

        this.caseBtn.addEventListener("click", () => {
            void this.toggleCase();
            this.findInput.focus();
        });
        this.wholeWordBtn.addEventListener("click", () => {
            void this.toggleWholeWord();
            this.findInput.focus();
        });
        this.prevBtn.addEventListener("click", () => {
            void this.navigateKeepingFocus("prev", this.findInput);
        });
        this.nextBtn.addEventListener("click", () => {
            void this.navigateKeepingFocus("next", this.findInput);
        });
        this.closeBtn.addEventListener("click", () => {
            this.close(true);
        });
        this.replaceAllBtn.addEventListener("click", () => {
            void this.handleReplaceAll();
        });
    }

    private scheduleSearch(delayMs: number): void {
        if (this.inputDebounceTimer !== null) {
            clearTimeout(this.inputDebounceTimer);
            this.inputDebounceTimer = null;
        }
        const query = this.findInput.value;
        if (delayMs === 0) {
            void this.controller.search(query, { forceReload: false, jump: true });
            return;
        }
        this.inputDebounceTimer = setTimeout(() => {
            this.inputDebounceTimer = null;
            void this.controller.search(this.findInput.value, { forceReload: false, jump: true });
        }, delayMs);
    }

    private async navigateKeepingFocus(dir: "next" | "prev", focusEl: HTMLElement): Promise<void> {
        if (dir === "next") {
            await this.controller.next();
        } else {
            await this.controller.prev();
        }
        if (this.isOpenState) {
            requestAnimationFrame(() => {
                if (this.isOpenState && document.activeElement !== focusEl) {
                    focusEl.focus();
                }
            });
        }
    }

    private async toggleCase(): Promise<void> {
        const cur = this.controller.getState().options.matchCase;
        await this.controller.setOptions({ matchCase: !cur }, true);
    }

    private async toggleWholeWord(): Promise<void> {
        const cur = this.controller.getState().options.wholeWord;
        await this.controller.setOptions({ wholeWord: !cur }, true);
    }

    private async handleReplaceAll(): Promise<void> {
        const state = this.controller.getState();
        if (!state.query) {
            return;
        }
        this.controller.setReplacement(this.replaceInput.value);
        const res = await this.controller.replaceAll();
        if (!res.ok) {
            this.showStatus(
                formatTemplate(this.labels.replaceFailed, { msg: res.error || "unknown" }),
                "error",
                4000,
            );
            return;
        }
        if (res.noop) {
            const msg =
                res.beforeCount === 0
                    ? this.labels.noMatchesToReplace
                    : this.labels.sameReplacement;
            this.showStatus(msg, "info", 2200);
            return;
        }
        if (res.remainingCount > 0) {
            this.showStatus(
                formatTemplate(this.labels.replacedPartial, {
                    replaced: res.replacedCount,
                    remaining: res.remainingCount,
                }),
                "info",
                3200,
            );
        } else {
            this.showStatus(
                formatTemplate(this.labels.replacedCount, { count: res.replacedCount }),
                "success",
                2600,
            );
        }
    }
}
