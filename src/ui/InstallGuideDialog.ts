export const INSTALL_GUIDE_STORAGE = "state.json";
export const INSTALL_GUIDE_VERSION = 1;
export const INSTALL_GUIDE_MAX_CHARS = 100;

export interface InstallGuideLabels {
    title: string;
    bodyTemplate: string;
    confirm: string;
}

export interface InstallGuideState {
    guideVersion: number;
}

export interface DialogLike {
    element: HTMLElement;
    destroy(options?: Record<string, unknown>): void;
}

export type DialogConstructor = new (options: {
    title?: string;
    content: string;
    width?: string;
    height?: string;
    destroyCallback?: () => void;
    disableClose?: boolean;
    hideCloseIcon?: boolean;
}) => DialogLike;

export function shouldShowInstallGuide(saved: unknown): boolean {
    if (!saved || typeof saved !== "object") {
        return true;
    }
    const version = (saved as { guideVersion?: unknown }).guideVersion;
    return version !== INSTALL_GUIDE_VERSION;
}

export function formatInstallGuideText(template: string, isMac: boolean): string {
    const findKey = isMac ? "⌘F" : "Ctrl+F";
    const replaceKey = isMac ? "⌥⌘F" : "Ctrl+H";
    return template
        .replace(/\{findKey\}/g, findKey)
        .replace(/\{replaceKey\}/g, replaceKey);
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function buildInstallGuideContentHtml(bodyText: string, confirmLabel: string): string {
    const escapedBody = escapeHtml(bodyText).replace(
        /(⌥⌘F|⌘F|Ctrl\+F|Ctrl\+H)/g,
        '<kbd class="lf-guide__kbd">$1</kbd>',
    );
    const escapedConfirm = escapeHtml(confirmLabel);
    return (
        '<div class="b3-dialog__content lf-guide__content">' +
        `<p class="lf-guide__text">${escapedBody}</p>` +
        "</div>" +
        '<div class="b3-dialog__action lf-guide__action">' +
        `<button type="button" class="b3-button b3-button--text lf-guide__confirm" data-lf-guide-confirm="true">${escapedConfirm}</button>` +
        "</div>"
    );
}

export class InstallGuideModal {
    private readonly labels: InstallGuideLabels;
    private readonly isMac: boolean;
    private readonly onConfirm: () => Promise<void> | void;
    private readonly DialogCtor: DialogConstructor;
    private dialog: DialogLike | null = null;
    private keydownGuard: ((e: KeyboardEvent) => void) | null = null;
    private confirmed = false;
    private open = false;

    constructor(
        labels: InstallGuideLabels,
        isMac: boolean,
        onConfirm: () => Promise<void> | void,
        DialogCtor: DialogConstructor,
    ) {
        this.labels = labels;
        this.isMac = isMac;
        this.onConfirm = onConfirm;
        this.DialogCtor = DialogCtor;
    }

    public isOpen(): boolean {
        return this.open;
    }

    public show(): void {
        if (this.open) {
            return;
        }
        const bodyText = formatInstallGuideText(this.labels.bodyTemplate, this.isMac);
        const content = buildInstallGuideContentHtml(bodyText, this.labels.confirm);

        this.confirmed = false;
        this.open = true;

        this.keydownGuard = (e: KeyboardEvent) => {
            if (!this.open || this.confirmed) {
                return;
            }
            if (e.key === "Escape" || e.key === "Enter") {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        };
        window.addEventListener("keydown", this.keydownGuard, true);

        const dialog = new this.DialogCtor({
            title: this.labels.title,
            width: "440px",
            disableClose: true,
            hideCloseIcon: true,
            content,
            destroyCallback: () => {
                this.cleanupListeners();
                this.open = false;
                this.dialog = null;
            },
        });
        this.dialog = dialog;
        dialog.element.setAttribute("data-lf-install-guide", "true");

        const container = dialog.element.querySelector(".b3-dialog__container") as HTMLElement | null;
        container?.focus?.({ preventScroll: true });

        const confirmBtn = dialog.element.querySelector(
            '[data-lf-guide-confirm="true"]',
        ) as HTMLButtonElement | null;

        confirmBtn?.addEventListener("click", () => {
            if (this.confirmed) {
                return;
            }
            this.confirmed = true;
            confirmBtn.disabled = true;
            void Promise.resolve(this.onConfirm())
                .catch(() => {
                    // Never trap the user in the modal if storage fails transiently.
                })
                .finally(() => {
                    this.cleanupListeners();
                    this.open = false;
                    const activeDialog = this.dialog;
                    this.dialog = null;
                    activeDialog?.destroy();
                });
        });
    }

    public dispose(): void {
        this.confirmed = true;
        this.cleanupListeners();
        this.open = false;
        const activeDialog = this.dialog;
        this.dialog = null;
        activeDialog?.destroy();
    }

    private cleanupListeners(): void {
        if (this.keydownGuard) {
            window.removeEventListener("keydown", this.keydownGuard, true);
            this.keydownGuard = null;
        }
    }
}
