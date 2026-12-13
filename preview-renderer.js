import { clearGlyphMeasureCache, drawPage, pageSignature, paginateTokens, ratioSpec, resolvePaperTheme } from './export-engine.js';
import { blankedPlainText, safeFilename } from './cloze-engine.js';

const WENKAI_FONT_URL = './assets/fonts/LXGWWenKai-Regular.ttf';
let wenkaiLoadPromise = null;
let wenkaiLoaded = false;

/**
 * Lazily loads the bundled LXGW WenKai font without blocking initial paint.
 */
export function ensureWenkaiFont({ onStatus } = {}) {
    if (wenkaiLoaded) return Promise.resolve(true);
    if (wenkaiLoadPromise) return wenkaiLoadPromise;
    if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
        return Promise.resolve(false);
    }
    onStatus?.('loading');
    wenkaiLoadPromise = (async () => {
        const face = new FontFace('LXGW WenKai', `url("${WENKAI_FONT_URL}") format("truetype")`, {
            style: 'normal',
            weight: '400',
            display: 'swap'
        });
        const loaded = await face.load();
        document.fonts.add(loaded);
        await document.fonts.ready;
        wenkaiLoaded = true;
        clearGlyphMeasureCache();
        onStatus?.('ready');
        return true;
    })().catch(() => {
        wenkaiLoadPromise = null;
        onStatus?.('error');
        return false;
    });
    return wenkaiLoadPromise;
}

export function isWenkaiLoaded() {
    return wenkaiLoaded;
}

export function createPreviewController({ store, elements, onFontStateChange, onLightboxPageClick }) {
    let rafId = null;
    let latestLayout = null;
    const canvasSignatures = new WeakMap();

    function computeLayout() {
        const { state } = store;
        const spec = ratioSpec(state.ratio);
        const fontFamily = store.exportFontFamily();
        const layout = paginateTokens(state.tokens, {
            spec,
            fontSize: state.fontSize,
            lineHeight: state.lineHeight,
            margin: (Math.min(spec.width, spec.height) * state.marginRatio) / 100,
            paragraphMode: state.paragraphMode,
            titleMode: state.titleMode,
            fontFamily
        });
        state.pages = layout.pages;
        latestLayout = layout;
        return layout;
    }

    function exportOptionsFor(layout, index, scale = 0.5) {
        const work = store.selectedWork();
        const { state } = store;
        return {
            scale,
            pageNumber: index + 1,
            pageCount: layout.pages.length,
            title: work?.title || '课堂默写',
            meta: [work?.author, work?.dynasty].filter(Boolean).join(' · '),
            fontFamily: store.exportFontFamily(),
            fontSize: layout.fontSize,
            blankStyle: state.blankStyle,
            titleMode: state.titleMode,
            theme: resolvePaperTheme(state.background)
        };
    }

    function drawIfDirty(canvas, page, options) {
        const sig = pageSignature(page, options);
        if (canvasSignatures.get(canvas) === sig) return false;
        drawPage(canvas, page, options);
        canvasSignatures.set(canvas, sig);
        return true;
    }

    function renderNow() {
        rafId = null;
        const { state } = store;
        if (state.fontChoice === 'wenkai' && !wenkaiLoaded && !wenkaiLoadPromise) {
            ensureWenkaiFont({
                onStatus: (status) => {
                    onFontStateChange?.(status);
                    if (status === 'ready') schedule();
                }
            });
        }

        const layout = computeLayout();
        const pages = layout.pages;
        if (elements.pageEstimate) {
            elements.pageEstimate.textContent = `${pages.length} 张 · ${layout.spec.width} × ${layout.spec.height}`;
        }
        if (elements.pageBadge) {
            elements.pageBadge.textContent = `${pages.length} 页`;
        }

        const list = elements.pagePreviewList;
        if (!list) return layout;

        const existingButtons = Array.from(list.children);
        const canReuse = existingButtons.length === pages.length
            && existingButtons.every((node) => node.classList?.contains('page-thumb'));

        if (!canReuse) {
            const fragment = document.createDocumentFragment();
            pages.forEach((page, index) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'page-thumb preview-open';
                button.dataset.pageIndex = String(index);
                button.setAttribute('aria-label', `放大查看第 ${index + 1} 页`);

                const canvas = document.createElement('canvas');
                const options = exportOptionsFor(layout, index, 0.45);
                drawIfDirty(canvas, page, options);

                const caption = document.createElement('span');
                caption.className = 'page-caption tabular';
                caption.textContent = `${index + 1} / ${pages.length}`;

                button.append(canvas, caption);
                fragment.append(button);
            });
            list.replaceChildren(fragment);
        } else {
            pages.forEach((page, index) => {
                const button = existingButtons[index];
                const canvas = button.querySelector('canvas');
                const caption = button.querySelector('.page-caption');
                if (canvas) {
                    const options = exportOptionsFor(layout, index, 0.45);
                    drawIfDirty(canvas, page, options);
                }
                if (caption) caption.textContent = `${index + 1} / ${pages.length}`;
            });
        }

        return layout;
    }

    function schedule() {
        if (rafId !== null) return;
        if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(() => renderNow());
        } else {
            renderNow();
        }
    }

    function renderLightbox(container, focusPageIndex = 0) {
        const layout = latestLayout ?? computeLayout();
        const pages = layout.pages;
        const fragment = document.createDocumentFragment();
        pages.forEach((page, index) => {
            const figure = document.createElement('figure');
            figure.className = 'preview-large-page';
            figure.dataset.pageIndex = String(index);
            const canvas = document.createElement('canvas');
            const options = exportOptionsFor(layout, index, 0.9);
            drawPage(canvas, page, options);
            const caption = document.createElement('figcaption');
            caption.className = 'tabular';
            caption.textContent = `第 ${index + 1} / ${pages.length} 页`;
            figure.append(canvas, caption);
            if (onLightboxPageClick) {
                figure.addEventListener('click', () => onLightboxPageClick(index));
            }
            fragment.append(figure);
        });
        container.replaceChildren(fragment);
        const target = container.querySelector(`[data-page-index="${focusPageIndex}"]`);
        target?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
        return pages.length;
    }

    function releaseUrl(url) {
        requestAnimationFrame(() => requestAnimationFrame(() => URL.revokeObjectURL(url)));
    }

    function downloadPage(index = 0) {
        const layout = latestLayout ?? computeLayout();
        const page = layout.pages[index];
        if (!page) return Promise.resolve(false);
        const canvas = document.createElement('canvas');
        drawPage(canvas, page, exportOptionsFor(layout, index, 2));
        return new Promise((resolve) => {
            canvas.toBlob((blob) => {
                if (!blob) {
                    resolve(false);
                    return;
                }
                const work = store.selectedWork();
                const link = document.createElement('a');
                const url = URL.createObjectURL(blob);
                link.href = url;
                link.download = `${safeFilename(work?.title)}-挖空-${index + 1}of${layout.pages.length}.png`;
                link.click();
                releaseUrl(url);
                resolve(true);
            }, 'image/png');
        });
    }

    async function downloadAllPages() {
        const layout = latestLayout ?? computeLayout();
        let ok = true;
        for (let index = 0; index < layout.pages.length; index += 1) {
            const saved = await downloadPage(index);
            if (!saved) ok = false;
        }
        return { ok, count: layout.pages.length };
    }

    function buildCopyText() {
        const work = store.selectedWork();
        const meta = [work?.author, work?.dynasty].filter(Boolean).join(' · ');
        return [work?.title, meta, blankedPlainText(store.state.tokens, 'underline')].filter(Boolean).join('\n\n');
    }

    async function importCustomFont(file) {
        if (!file) return { ok: false };
        try {
            const fontName = `TeacherFont-${Date.now()}`;
            const font = new FontFace(fontName, await file.arrayBuffer());
            await font.load();
            document.fonts.add(font);
            store.state.customFontName = fontName;
            store.state.fontChoice = 'custom';
            clearGlyphMeasureCache();
            store.persistSettings();
            renderNow();
            return { ok: true, fontName, fileName: file.name };
        } catch {
            return { ok: false };
        }
    }

    return {
        computeLayout,
        renderNow,
        schedule,
        renderLightbox,
        downloadPage,
        downloadAllPages,
        buildCopyText,
        importCustomFont
    };
}
