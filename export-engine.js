export const FORMAT_PRESETS = {
    '16:9': { label: '宽版', width: 1920, height: 1080 },
    '4:3': { label: '标准版', width: 1600, height: 1200 },
    'a4-landscape': { label: 'A4 横向', width: 1754, height: 1240 },
    'a4-portrait': { label: 'A4 纵向', width: 1240, height: 1754 }
};

export function ratioSpec(value = '16:9') {
    if (FORMAT_PRESETS[value]) return FORMAT_PRESETS[value];
    const match = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/u.exec(value);
    const left = Number(match?.[1]);
    const right = Number(match?.[2]);
    if (!left || !right) return FORMAT_PRESETS['16:9'];
    const max = 1920;
    return left >= right
        ? { label: value, width: max, height: Math.round((max * right) / left) }
        : { label: value, width: Math.round((max * left) / right), height: max };
}

function glyphWidth(character, fontSize) {
    if (/\s/u.test(character)) return fontSize * 0.42;
    if (/[，。；：、！？,.!?]/u.test(character)) return fontSize * 0.57;
    return fontSize * 1.03;
}

let sharedMeasureContext = null;
const widthCache = new Map();

/**
 * Creates a cached width measurer using Canvas 2D when available in the browser,
 * falling back to deterministic character ratios in headless Node tests.
 */
export function createGlyphMeasurer(fontFamily, fontSize) {
    if (!fontFamily || typeof document === 'undefined') {
        return (character) => glyphWidth(character, fontSize);
    }
    if (!sharedMeasureContext) {
        const probe = document.createElement('canvas');
        sharedMeasureContext = probe.getContext('2d');
    }
    if (!sharedMeasureContext) {
        return (character) => glyphWidth(character, fontSize);
    }
    const fontSpec = `400 ${fontSize}px ${fontFamily}`;
    sharedMeasureContext.font = fontSpec;
    let bucket = widthCache.get(fontSpec);
    if (!bucket) {
        bucket = new Map();
        widthCache.set(fontSpec, bucket);
        if (widthCache.size > 48) {
            const oldestKey = widthCache.keys().next().value;
            widthCache.delete(oldestKey);
        }
    }
    return (character) => {
        if (character === '\n') return 0;
        const cached = bucket.get(character);
        if (cached !== undefined) return cached;
        if (/\s/u.test(character)) {
            const width = fontSize * 0.42;
            bucket.set(character, width);
            return width;
        }
        const measured = sharedMeasureContext.measureText(character).width;
        const floor = /[，。；：、！？,.!?]/u.test(character) ? fontSize * 0.48 : fontSize * 0.92;
        const width = Math.max(floor, measured * 1.02);
        bucket.set(character, width);
        return width;
    };
}

export function clearGlyphMeasureCache() {
    widthCache.clear();
}

/**
 * Computes legible foreground and muted ink colors for arbitrary paper hex colors.
 */
export function resolvePaperTheme(backgroundHex = '#ffffff') {
    const hex = /^#([0-9a-f]{6})$/iu.exec(String(backgroundHex).trim());
    if (!hex) {
        return { background: '#ffffff', ink: '#1d1d1f', muted: '#6e6e73', rule: '#86868b' };
    }
    const raw = hex[1];
    const r = parseInt(raw.slice(0, 2), 16) / 255;
    const g = parseInt(raw.slice(2, 4), 16) / 255;
    const b = parseInt(raw.slice(4, 6), 16) / 255;
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luminance < 0.42) {
        return { background: `#${raw}`, ink: '#f5f5f7', muted: '#9a9aa0', rule: '#636368' };
    }
    return { background: `#${raw}`, ink: '#1d1d1f', muted: '#6e6e73', rule: '#86868b' };
}

function createPage(spec, margins, headerHeight, footerHeight) {
    return {
        width: spec.width,
        height: spec.height,
        margins,
        headerHeight,
        footerHeight,
        items: [],
        lineCount: 0,
        paragraphIds: []
    };
}

function paragraphsFromTokens(tokens) {
    const paragraphs = [];
    let current = [];
    for (const token of tokens) {
        const character = token.character ?? token;
        if (character === '\n') {
            paragraphs.push({ tokens: current, separator: token });
            current = [];
        } else {
            current.push(token);
        }
    }
    paragraphs.push({ tokens: current, separator: null });
    return paragraphs;
}

function wrapParagraph(tokens, contentLeft, contentRight, measure) {
    const lines = [[]];
    let lineWidth = 0;
    for (const token of tokens) {
        const character = token.character ?? token;
        const width = measure(character);
        if (lineWidth > 0 && contentLeft + lineWidth + width > contentRight) {
            lines.push([]);
            lineWidth = 0;
        }
        lines.at(-1).push({ sourceToken: token, character, width });
        lineWidth += width;
    }
    return lines;
}

/**
 * Produces a deterministic paragraph-aware layout in export pixels.
 * A fitting paragraph is never split across PNG pages; a paragraph that is
 * longer than a page continues on its own following page.
 */
export function paginateTokens(tokens, options = {}) {
    const spec = options.spec ?? ratioSpec(options.ratio);
    const fontSize = Math.max(18, Math.round(options.fontSize ?? 54));
    const lineHeight = Math.max(fontSize * 1.25, Math.round(fontSize * (options.lineHeight ?? 1.82)));
    const margin = Math.max(fontSize, Math.round(options.margin ?? Math.min(spec.width, spec.height) * 0.075));
    const headerHeight = Math.max(fontSize * 2.5, Math.round(options.headerHeight ?? margin * 0.95));
    const footerHeight = Math.max(fontSize * 1.7, Math.round(options.footerHeight ?? margin * 0.7));
    const paragraphMode = options.paragraphMode === 'page' ? 'page' : 'newline';
    const titleMode = options.titleMode === 'first' ? 'first' : 'every';
    const paragraphSpacing = Math.max(0, Math.round(options.paragraphSpacing ?? lineHeight * 0.55));
    const measure = typeof options.measureWidth === 'function'
        ? options.measureWidth
        : createGlyphMeasurer(options.fontFamily, fontSize);

    const contentLeft = margin;
    const contentRight = spec.width - margin;
    const contentBottom = spec.height - margin - footerHeight;
    const headerForPage = (pageIndex) => (titleMode === 'first' && pageIndex > 0 ? 0 : headerHeight);
    const baselineForPage = (candidate) =>
        candidate.margins + candidate.headerHeight + fontSize * (candidate.headerHeight ? 2.75 : 1.15);

    const pages = [createPage(spec, margin, headerForPage(0), footerHeight)];
    let page = pages[0];
    let y = baselineForPage(page);

    const startPage = () => {
        page = createPage(spec, margin, headerForPage(pages.length), footerHeight);
        pages.push(page);
        y = baselineForPage(page);
    };
    const lineFits = (baseline) => baseline + fontSize * 0.35 <= contentBottom;
    const paragraphFits = (lineCount) => lineFits(y + Math.max(0, lineCount - 1) * lineHeight);
    const pageIsEmpty = () => !page.items.some((item) => !item.newline);

    paragraphsFromTokens(tokens).forEach((paragraph, paragraphIndex) => {
        const lines = wrapParagraph(paragraph.tokens, contentLeft, contentRight, measure);
        const nextPage = createPage(spec, margin, headerForPage(pages.length), footerHeight);
        const fitsFreshPage = lineFits(baselineForPage(nextPage) + Math.max(0, lines.length - 1) * lineHeight);

        if (paragraphMode === 'page' && paragraphIndex > 0 && !pageIsEmpty()) startPage();
        else if (paragraphMode === 'newline' && !pageIsEmpty() && fitsFreshPage && !paragraphFits(lines.length)) startPage();

        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
            if (!lineFits(y)) startPage();
            let x = contentLeft;
            const line = lines[lineIndex];
            for (const entry of line) {
                page.items.push({ ...entry, x, y, newline: false, paragraphIndex });
                x += entry.width;
            }
            page.lineCount += 1;
            if (!page.paragraphIds.includes(paragraphIndex)) page.paragraphIds.push(paragraphIndex);
            if (lineIndex < lines.length - 1) y += lineHeight;
        }

        if (paragraph.separator) {
            page.items.push({
                sourceToken: paragraph.separator,
                character: '\n',
                x: contentLeft,
                y,
                newline: true,
                paragraphIndex
            });
            y += lineHeight + paragraphSpacing;
        }
    });

    return {
        spec,
        fontSize,
        lineHeight,
        margin,
        headerHeight,
        footerHeight,
        paragraphMode,
        paragraphSpacing,
        titleMode,
        pages: pages.filter((candidate, index) => candidate.items.length || index === 0)
    };
}

/**
 * Generates a compact signature string so unchanged pages can skip canvas redraws.
 */
export function pageSignature(page, options = {}) {
    const tokens = page.items.map((item) => (
        item.newline ? '\n' : `${item.character}${item.sourceToken?.blank ? '1' : '0'}`
    )).join('');
    return [
        page.width,
        page.height,
        page.margins,
        page.headerHeight,
        options.scale ?? 1,
        options.pageNumber ?? 1,
        options.pageCount ?? 1,
        options.title ?? '',
        options.meta ?? '',
        options.fontFamily ?? '',
        options.fontSize ?? 54,
        options.blankStyle ?? 'underline',
        options.titleMode ?? 'every',
        options.theme?.background ?? '',
        options.theme?.ink ?? '',
        tokens
    ].join('|');
}

export function drawPage(canvas, page, options = {}) {
    const scale = Math.max(0.1, options.scale ?? 1);
    const targetWidth = Math.round(page.width * scale);
    const targetHeight = Math.round(page.height * scale);
    if (canvas.width !== targetWidth) canvas.width = targetWidth;
    if (canvas.height !== targetHeight) canvas.height = targetHeight;

    const context = canvas.getContext('2d');
    if (typeof context.setTransform === 'function') {
        context.setTransform(scale, 0, 0, scale, 0, 0);
    } else {
        context.scale(scale, scale);
    }

    const theme = options.theme ?? resolvePaperTheme('#f5f2eb');
    const pageNumber = options.pageNumber ?? 1;
    const pageCount = options.pageCount ?? 1;
    const fontFamily = options.fontFamily ?? '"Noto Serif SC", "Songti SC", STSong, serif';
    const blankStyle = options.blankStyle ?? 'underline';
    const fontSize = options.fontSize ?? page.fontSize ?? 54;

    context.fillStyle = theme.background;
    context.fillRect(0, 0, page.width, page.height);

    const showTitle = options.titleMode !== 'first' || pageNumber === 1;
    if (showTitle && options.meta) {
        context.textAlign = 'right';
        context.fillStyle = theme.muted;
        context.font = `500 ${Math.round(page.headerHeight * 0.29)}px -apple-system, BlinkMacSystemFont, "PingFang SC", ui-sans-serif, system-ui, sans-serif`;
        context.fillText(options.meta, page.width - page.margins, page.margins + page.headerHeight * 0.42);
        context.textAlign = 'left';
    }
    if (showTitle) {
        context.textAlign = 'center';
        context.fillStyle = theme.ink;
        context.font = `700 ${Math.round(fontSize * 1.36)}px ${fontFamily}`;
        context.fillText(
            options.title ?? '课堂默写',
            page.width / 2,
            page.margins + page.headerHeight + Math.round(fontSize * 0.12)
        );
    }

    context.textAlign = 'left';
    context.font = `400 ${fontSize}px ${fontFamily}`;
    context.fillStyle = theme.ink;
    context.strokeStyle = theme.ink;
    context.lineWidth = Math.max(1.5, fontSize * 0.035);

    for (const item of page.items) {
        if (item.newline) continue;
        if (item.sourceToken?.blank) {
            const width = Math.max(item.width * 0.88, fontSize * 0.72);
            if (blankStyle === 'box') {
                context.strokeRect(item.x + 1, item.y - fontSize * 0.82, width, fontSize * 0.94);
            } else if (blankStyle === 'underline') {
                context.beginPath();
                context.moveTo(item.x + 1, item.y + fontSize * 0.1);
                context.lineTo(item.x + width, item.y + fontSize * 0.1);
                context.stroke();
            }
        } else {
            context.fillText(item.character, item.x, item.y);
        }
    }

    context.fillStyle = theme.muted;
    context.font = `500 ${Math.round(page.footerHeight * 0.4)}px -apple-system, BlinkMacSystemFont, "PingFang SC", ui-sans-serif, system-ui, sans-serif`;
    context.textAlign = 'center';
    if (options.showPageNumber !== false && pageCount > 1) {
        context.fillText(`第 ${pageNumber} / ${pageCount} 页`, page.width / 2, page.height - page.margins * 0.44);
    }
    context.textAlign = 'left';
}
