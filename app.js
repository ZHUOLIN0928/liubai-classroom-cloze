import { blankedPlainText, isBlankable, isPunctuation, toggleRange } from './cloze-engine.js';
import { applyAll, applyInterval, applyMiddle, applyRandom, applySentenceEdges, applyWordType } from './strategy-engine.js';
import { clearGlyphMeasureCache } from './export-engine.js';
import { COLOR_MODE_KEY, createStore } from './state-store.js';
import { createPreviewController, ensureWenkaiFont, isWenkaiLoaded } from './preview-renderer.js';
import { createLibrarySheet } from './library-sheet.js';
import { attachSlidingIndicator } from './motion-kit.js';

class FeedbackSound {
    constructor(muted = false) {
        this.context = null;
        this.muted = muted;
    }
    ready() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (this.muted || !AudioCtx) return null;
        this.context ??= new AudioCtx();
        if (this.context.state === 'suspended') this.context.resume();
        return this.context;
    }
    tone(from, to, seconds, type = 'sine', volume = 0.04, delay = 0) {
        const context = this.ready();
        if (!context) return;
        const now = context.currentTime + delay;
        const osc = context.createOscillator();
        const gain = context.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(from, now);
        osc.frequency.exponentialRampToValueAtTime(to, now + seconds);
        gain.gain.setValueAtTime(volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
        osc.connect(gain);
        gain.connect(context.destination);
        osc.start(now);
        osc.stop(now + seconds);
    }
    tick() { this.tone(140, 76, 0.04, 'sine', 0.04); }
    apply() { this.tone(430, 580, 0.065, 'sine', 0.038); this.tone(610, 700, 0.085, 'sine', 0.03, 0.06); }
    back() { this.tone(150, 96, 0.065, 'sine', 0.042); }
    error() { this.tone(145, 82, 0.12, 'triangle', 0.05); }
}

const byId = (id) => document.getElementById(id);
const store = createStore();
const { state, history } = store;
const sound = new FeedbackSound(state.muted);

const dom = {
    workspaceShell: byId('workspaceShell'),
    workSwitcherBtn: byId('workSwitcherBtn'),
    workSwitcherTitle: byId('workSwitcherTitle'),
    workSwitcherMeta: byId('workSwitcherMeta'),
    mobilePaneSwitch: byId('mobilePaneSwitch'),
    blankSummary: byId('blankSummary'),
    undoBtn: byId('undoBtn'),
    redoBtn: byId('redoBtn'),
    inspectorToggleBtn: byId('inspectorToggleBtn'),
    soundToggleBtn: byId('soundToggleBtn'),
    themeToggleBtn: byId('themeToggleBtn'),
    exportBtn: byId('exportBtn'),
    workMeta: byId('workMeta'),
    workTitle: byId('workTitle'),
    workAuthor: byId('workAuthor'),
    quickEditWorkBtn: byId('quickEditWorkBtn'),
    textEditor: byId('textEditor'),
    strategyControl: byId('strategyControl'),
    strategyParams: byId('strategyParams'),
    pageEstimate: byId('pageEstimate'),
    pageBadge: byId('pageBadge'),
    openLightboxBtn: byId('openLightboxBtn'),
    pagePreviewList: byId('pagePreviewList'),
    ratioControl: byId('ratioControl'),
    customRatio: byId('customRatio'),
    blankStyleControl: byId('blankStyleControl'),
    fontFamily: byId('fontFamily'),
    importFontBtn: byId('importFontBtn'),
    fontFile: byId('fontFile'),
    fontStatus: byId('fontStatus'),
    paperSwatches: byId('paperSwatches'),
    exportBackground: byId('exportBackground'),
    paragraphModeControl: byId('paragraphModeControl'),
    paragraphModeStatus: byId('paragraphModeStatus'),
    titleModeControl: byId('titleModeControl'),
    titleModeStatus: byId('titleModeStatus'),
    fontSize: byId('fontSize'),
    fontSizeOutput: byId('fontSizeOutput'),
    lineHeight: byId('lineHeight'),
    lineHeightOutput: byId('lineHeightOutput'),
    marginRatio: byId('marginRatio'),
    marginOutput: byId('marginOutput'),
    exportDialog: byId('exportDialog'),
    exportSummary: byId('exportSummary'),
    closeExportBtn: byId('closeExportBtn'),
    downloadAllBtn: byId('downloadAllBtn'),
    downloadCurrentBtn: byId('downloadCurrentBtn'),
    copyTextBtn: byId('copyTextBtn'),
    copyTextPreview: byId('copyTextPreview'),
    previewDialog: byId('previewDialog'),
    closePreviewBtn: byId('closePreviewBtn'),
    previewDialogPages: byId('previewDialogPages'),
    toast: byId('toast')
};

let toastId = 0;
function toast(message) {
    const id = ++toastId;
    dom.toast.textContent = message;
    dom.toast.classList.add('show');
    const anim = dom.toast.animate(
        [
            { opacity: 0, transform: 'translate(-50%, 16px)' },
            { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.12 },
            { opacity: 1, transform: 'translate(-50%, 0)', offset: 0.85 },
            { opacity: 0, transform: 'translate(-50%, 16px)' }
        ],
        { duration: 2100, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
    anim.finished.catch(() => {}).then(() => {
        if (id === toastId) dom.toast.classList.remove('show');
    });
}

let wenkaiStatus = isWenkaiLoaded() ? 'ready' : 'idle';
function updateFontStatus() {
    if (state.fontChoice === 'custom') {
        dom.fontStatus.textContent = state.customFontName
            ? `已载入临时字体“${state.customFontName}”。`
            : '导入本地字体文件（仅本次页面有效）。';
        return;
    }
    if (state.fontChoice === 'wenkai') {
        if (wenkaiStatus === 'loading') dom.fontStatus.textContent = '正在按需加载霞鹜文楷…';
        else if (wenkaiStatus === 'error') dom.fontStatus.textContent = '字体加载失败，已回退系统衬线。';
        else dom.fontStatus.textContent = '已启用内置霞鹜文楷（SIL OFL 1.1）。';
        return;
    }
    dom.fontStatus.textContent = '使用系统字体，零首屏加载开销。';
}

const preview = createPreviewController({
    store,
    elements: {
        pageEstimate: dom.pageEstimate,
        pageBadge: dom.pageBadge,
        pagePreviewList: dom.pagePreviewList
    },
    onFontStateChange(status) {
        wenkaiStatus = status;
        updateFontStatus();
        if (status === 'ready') clearGlyphMeasureCache();
    }
});

/* ---------- Persistent Character DOM Pool ---------- */
let charNodes = [];
let renderedWorkSignature = '';

function buildEditorPool() {
    const work = store.selectedWork();
    const signature = `${work?.id ?? ''}:${work?.text ?? ''}`;
    if (signature === renderedWorkSignature && charNodes.length === state.tokens.length) {
        syncEditorBlanks();
        return;
    }
    renderedWorkSignature = signature;
    const fragment = document.createDocumentFragment();
    charNodes = state.tokens.map((token) => {
        const span = document.createElement('span');
        span.dataset.index = String(token.index);
        if (token.character === '\n') {
            span.className = 'char-node type-newline';
            span.setAttribute('aria-hidden', 'true');
        } else if (isPunctuation(token)) {
            span.className = 'char-node type-punctuation';
            span.textContent = token.character;
            span.setAttribute('aria-hidden', 'true');
        } else if (/^\s$/u.test(token.character)) {
            span.className = 'char-node type-punctuation';
            span.textContent = token.character;
        } else {
            span.className = 'char-node type-char';
            span.textContent = token.character;
            span.tabIndex = -1;
            span.setAttribute('role', 'button');
            span.setAttribute('aria-pressed', String(Boolean(token.blank)));
            span.setAttribute('aria-label', `${token.character}${token.blank ? '，已留白' : '，未留白'}`);
            if (token.blank) span.classList.add('is-blank');
        }
        fragment.append(span);
        return span;
    });
    const firstChar = charNodes.find((node) => node.classList.contains('type-char'));
    if (firstChar) firstChar.tabIndex = 0;
    dom.textEditor.replaceChildren(fragment);
    dom.textEditor.dataset.blankStyle = state.blankStyle;
    updateBlankMetrics();
}

function syncEditorBlanks() {
    dom.textEditor.dataset.blankStyle = state.blankStyle;
    for (let index = 0; index < state.tokens.length; index += 1) {
        const token = state.tokens[index];
        const node = charNodes[index];
        if (!node || !node.classList.contains('type-char')) continue;
        const blank = Boolean(token.blank);
        if (node.classList.contains('is-blank') !== blank) {
            node.classList.toggle('is-blank', blank);
            node.setAttribute('aria-pressed', String(blank));
            node.setAttribute('aria-label', `${token.character}${blank ? '，已留白' : '，未留白'}`);
        }
    }
    updateBlankMetrics();
}

function updateBlankMetrics() {
    let blanked = 0;
    let total = 0;
    for (const token of state.tokens) {
        if (isBlankable(token)) {
            total += 1;
            if (token.blank) blanked += 1;
        }
    }
    const percent = total ? Math.round((blanked / total) * 100) : 0;
    dom.blankSummary.textContent = `已留白 ${blanked} / ${total} 字 · ${percent}%`;
    dom.undoBtn.disabled = !history.canUndo();
    dom.redoBtn.disabled = !history.canRedo();
}

/* ---------- Header, Theme & Inspector Controls ---------- */
function renderHeader() {
    const work = store.selectedWork();
    if (!work) return;
    dom.workSwitcherTitle.textContent = work.title;
    dom.workSwitcherMeta.textContent = work.author || work.dynasty || '自建';
    dom.workTitle.textContent = work.title;
    dom.workAuthor.textContent = work.author || '未署名';
    dom.workMeta.textContent = [work.stage, work.dynasty].filter(Boolean).join(' · ') || '本机自建';
}

function renderSoundToggle() {
    const muted = sound.muted;
    dom.soundToggleBtn.setAttribute('aria-pressed', String(!muted));
    dom.soundToggleBtn.setAttribute('aria-label', muted ? '开启交互音效' : '关闭交互音效');
    dom.soundToggleBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10H4Z"/>${
        muted
            ? '<path d="m17 9 4 6m0-6-4 6"/>'
            : '<path d="M16.5 9.2a4.2 4.2 0 0 1 0 5.6M19 6.8a7.4 7.4 0 0 1 0 10.4"/>'
    }</svg>`;
}

function renderThemeToggle() {
    const isDark = document.documentElement.dataset.theme === 'dark';
    dom.themeToggleBtn.setAttribute('aria-label', isDark ? '切换为浅色外观' : '切换为深色外观');
    dom.themeToggleBtn.innerHTML = isDark
        ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>'
        : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9Z"/></svg>';
}

const slidingIndicators = {
    strategy: attachSlidingIndicator(dom.strategyControl, { itemSelector: '.dock-pill' }),
    mobilePane: attachSlidingIndicator(dom.mobilePaneSwitch, { itemSelector: '.pane-switch__btn' }),
    ratio: attachSlidingIndicator(dom.ratioControl, { itemSelector: '.seg-btn' }),
    blankStyle: attachSlidingIndicator(dom.blankStyleControl, { itemSelector: '.seg-btn' }),
    paragraphMode: attachSlidingIndicator(dom.paragraphModeControl, { itemSelector: '.seg-btn' }),
    titleMode: attachSlidingIndicator(dom.titleModeControl, { itemSelector: '.seg-btn' })
};

function syncAllSliders(immediate = false) {
    Object.values(slidingIndicators).forEach((ctrl) => ctrl.sync(immediate));
}

function renderWorkspaceChrome() {
    dom.workspaceShell.dataset.inspector = state.inspectorOpen ? 'open' : 'closed';
    dom.workspaceShell.dataset.pane = state.mobilePane;
    dom.inspectorToggleBtn.setAttribute('aria-pressed', String(state.inspectorOpen));
    dom.mobilePaneSwitch.querySelectorAll('[data-pane]').forEach((btn) => {
        const active = btn.dataset.pane === state.mobilePane;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
    });
    slidingIndicators.mobilePane.sync();
    requestAnimationFrame(() => syncAllSliders(true));
}

function renderInspectorControls() {
    dom.fontSize.value = String(state.fontSize);
    dom.fontSizeOutput.textContent = `${state.fontSize} px`;
    dom.lineHeight.value = String(state.lineHeight);
    dom.lineHeightOutput.textContent = state.lineHeight.toFixed(2);
    dom.marginRatio.value = String(state.marginRatio);
    dom.marginOutput.textContent = `${state.marginRatio}%`;
    dom.exportBackground.value = state.background;
    dom.fontFamily.value = state.fontChoice;

    const isCustomRatio = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/u.test(state.ratio) && !['16:9', '4:3'].includes(state.ratio);
    dom.customRatio.value = isCustomRatio ? state.ratio : '';

    dom.ratioControl.querySelectorAll('[data-ratio]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.ratio === state.ratio);
    });
    dom.blankStyleControl.querySelectorAll('[data-style]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.style === state.blankStyle);
    });
    dom.paragraphModeControl.querySelectorAll('[data-paragraph-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.paragraphMode === state.paragraphMode);
    });
    dom.titleModeControl.querySelectorAll('[data-title-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.titleMode === state.titleMode);
    });
    dom.paperSwatches.querySelectorAll('[data-color]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.color.toLowerCase() === state.background.toLowerCase());
    });

    dom.paragraphModeStatus.textContent = state.paragraphMode === 'page'
        ? '每段独立一页；超长单段会在后续页延续。'
        : '段落之间留白，能放下时整段不拆页。';
    dom.titleModeStatus.textContent = state.titleMode === 'first'
        ? '仅首页显示篇名与作者，后续页直接正文。'
        : '每页顶部显示篇名与作者。';
    updateFontStatus();
    slidingIndicators.ratio.sync();
    slidingIndicators.blankStyle.sync();
    slidingIndicators.paragraphMode.sync();
    slidingIndicators.titleMode.sync();
}

/* ---------- Reactive Floating Strategy Dock ---------- */
let strategySessionId = null;
let strategyPopoverOpen = false;

function stepperHtml(label, key, value) {
    return `<div class="param-group"><span>${label}</span><button class="step-btn" type="button" data-step="${key}" data-dir="-1" aria-label="减少${label}">−</button><strong class="tabular">${value}</strong><button class="step-btn" type="button" data-step="${key}" data-dir="1" aria-label="增加${label}">+</button></div>`;
}

function renderStrategyParams() {
    const cfg = state.strategyConfig;
    const s = state.strategy;
    let html = '';

    if (strategyPopoverOpen && s === 'interval') {
        html = `${stepperHtml('间隔字数', 'interval.gap', cfg.interval.gap)}${stepperHtml('连续挖空', 'interval.length', cfg.interval.length)}`;
    } else if (strategyPopoverOpen && s === 'word-type') {
        html = `<div class="seg-row"><button class="seg-btn ${cfg.wordType.type === 'content' ? 'is-active' : ''}" type="button" data-word-type="content">实词</button><button class="seg-btn ${cfg.wordType.type === 'function' ? 'is-active' : ''}" type="button" data-word-type="function">虚词</button></div><label class="param-group"><span>留存</span><input class="param-range" id="keepRatioInput" type="range" min="0" max="100" step="10" value="${Math.round(cfg.wordType.keepRatio * 100)}"><output class="tabular">${Math.round(cfg.wordType.keepRatio * 100)}%</output></label>`;
    } else if (strategyPopoverOpen && s === 'sentence') {
        html = `<div class="seg-row"><button class="seg-btn ${cfg.sentence.mode === 'start' ? 'is-active' : ''}" type="button" data-sentence-mode="start">句首</button><button class="seg-btn ${cfg.sentence.mode === 'end' ? 'is-active' : ''}" type="button" data-sentence-mode="end">句尾</button></div>${stepperHtml('每句字数', 'sentence.count', cfg.sentence.count)}`;
    } else if (strategyPopoverOpen && s === 'random') {
        html = `<div class="seg-row"><button class="seg-btn ${cfg.random.distribution === 'even' ? 'is-active' : ''}" type="button" data-distribution="even">均匀</button><button class="seg-btn ${cfg.random.distribution === 'random' ? 'is-active' : ''}" type="button" data-distribution="random">随机</button></div><label class="param-group"><span>比例</span><input class="param-range" id="strategyRatioInput" type="range" min="10" max="90" step="5" value="${Math.round(cfg.random.ratio * 100)}"><output class="tabular">${Math.round(cfg.random.ratio * 100)}%</output></label><button class="quiet-chip" type="button" data-reshuffle="1">重抽</button>`;
    }

    if (html) {
        dom.strategyParams.innerHTML = html;
        dom.strategyParams.hidden = false;
    } else {
        dom.strategyParams.hidden = true;
        dom.strategyParams.innerHTML = '';
    }
}

function renderStrategyDock() {
    dom.strategyControl.querySelectorAll('[data-strategy]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.strategy === state.strategy);
    });
    slidingIndicators.strategy.sync();
    renderStrategyParams();
}

function applyStrategy(strategy, { sessionId = null } = {}) {
    history.snapshot(state.tokens, { sessionId });
    if (strategy === 'interval') state.tokens = applyInterval(state.tokens, state.strategyConfig.interval);
    else if (strategy === 'random') state.tokens = applyRandom(state.tokens, state.strategyConfig.random);
    else if (strategy === 'word-type') state.tokens = applyWordType(state.tokens, state.strategyConfig.wordType);
    else if (strategy === 'sentence') state.tokens = applySentenceEdges(state.tokens, state.strategyConfig.sentence);
    else if (strategy === 'middle') state.tokens = applyMiddle(state.tokens);
    else if (strategy === 'all') state.tokens = applyAll(state.tokens);
    else state.tokens = state.tokens.map((token) => ({ ...token, blank: false }));
    store.persistSettings();
    syncEditorBlanks();
    preview.schedule();
}

/* ---------- Library Sheet & Lifecycle ---------- */
const librarySheet = createLibrarySheet({
    store,
    dialog: byId('libraryDialog'),
    sound,
    onToast: toast,
    elements: {
        banner: byId('libraryBanner'),
        browsePane: byId('libraryBrowsePane'),
        editPane: byId('editWorkForm'),
        searchInput: byId('searchWorks'),
        resultCount: byId('libraryResultCount'),
        stageFilterBar: byId('stageFilterBar'),
        dynastyFilter: byId('dynastyFilter'),
        list: byId('libraryList'),
        newWorkBtn: byId('newCustomWorkBtn'),
        editCurrentBtn: byId('editCurrentWorkBtn'),
        backToBrowseBtn: byId('backToBrowseBtn'),
        closeBtns: document.querySelectorAll('[data-close-library]'),
        importBtn: byId('importLibraryBtn'),
        exportBtn: byId('exportLibraryBtn'),
        fileInput: byId('libraryFile'),
        form: byId('editWorkForm'),
        editHeading: byId('editWorkHeading'),
        deleteWorkBtn: byId('deleteWorkBtn')
    },
    onSelectWork(id) {
        if (!state.works.some((work) => work.id === id)) return;
        state.selectedId = id;
        strategySessionId = null;
        strategyPopoverOpen = false;
        store.resetTokens();
        store.persistSettings();
        sound.tick();
        renderAll();
    },
    onLibraryMutated() {
        strategySessionId = null;
        strategyPopoverOpen = false;
        renderAll();
    }
});

function performUndo() {
    const prev = history.undo(state.tokens);
    if (!prev) return;
    state.tokens = prev;
    strategySessionId = null;
    sound.back();
    syncEditorBlanks();
    preview.schedule();
}

function performRedo() {
    const next = history.redo(state.tokens);
    if (!next) return;
    state.tokens = next;
    strategySessionId = null;
    sound.tick();
    syncEditorBlanks();
    preview.schedule();
}

function renderAll() {
    renderHeader();
    buildEditorPool();
    renderStrategyDock();
    renderInspectorControls();
    renderWorkspaceChrome();
    renderSoundToggle();
    renderThemeToggle();
    preview.renderNow();
}

/* ---------- Event Wiring ---------- */
dom.workSwitcherBtn.addEventListener('click', (event) => {
    sound.tick();
    librarySheet.openBrowse(event.currentTarget);
});
dom.quickEditWorkBtn.addEventListener('click', () => {
    sound.tick();
    librarySheet.openEdit(false);
});

dom.mobilePaneSwitch.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-pane]');
    if (!btn || btn.dataset.pane === state.mobilePane) return;
    state.mobilePane = btn.dataset.pane;
    store.persistSettings();
    sound.tick();
    renderWorkspaceChrome();
    if (state.mobilePane === 'preview') preview.schedule();
});

dom.inspectorToggleBtn.addEventListener('click', () => {
    state.inspectorOpen = !state.inspectorOpen;
    store.persistSettings();
    sound.tick();
    renderWorkspaceChrome();
    if (state.inspectorOpen) preview.schedule();
});

dom.undoBtn.addEventListener('click', performUndo);
dom.redoBtn.addEventListener('click', performRedo);

dom.soundToggleBtn.addEventListener('click', () => {
    sound.muted = !sound.muted;
    state.muted = sound.muted;
    store.persistSettings();
    renderSoundToggle();
    if (!sound.muted) sound.tick();
    toast(sound.muted ? '交互音效已关闭' : '交互音效已开启');
});

function setColorMode(mode) {
    const dark = mode === 'dark';
    document.documentElement.dataset.theme = mode;
    document.documentElement.style.colorScheme = mode;
    const meta = document.getElementById('metaThemeColor');
    if (meta) meta.content = dark ? '#000000' : '#ffffff';
    try { localStorage.setItem(COLOR_MODE_KEY, mode); } catch {}
    renderThemeToggle();
}

dom.themeToggleBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setColorMode(next);
    sound.tick();
});

/* Direct Manipulation Pointer Drag on Persistent DOM */
function charIndexFromEvent(event) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.char-node.type-char');
    return target ? Number(target.dataset.index) : null;
}

dom.textEditor.addEventListener('pointerdown', (event) => {
    const index = charIndexFromEvent(event);
    if (!Number.isInteger(index) || !isBlankable(state.tokens[index]) || event.button > 0) return;
    event.preventDefault();
    strategySessionId = null;
    history.snapshot(state.tokens);
    const force = !state.tokens[index].blank;
    state.tokens = toggleRange(state.tokens, index, index, force);
    syncEditorBlanks();
    preview.schedule();
    sound.tick();
    state.drag = { id: event.pointerId, last: index, force };
    dom.textEditor.setPointerCapture(event.pointerId);
});

dom.textEditor.addEventListener('pointermove', (event) => {
    if (state.drag?.id !== event.pointerId) return;
    const index = charIndexFromEvent(event);
    if (!Number.isInteger(index) || index === state.drag.last) return;
    state.tokens = toggleRange(state.tokens, state.drag.last, index, state.drag.force);
    state.drag.last = index;
    syncEditorBlanks();
    preview.schedule();
    sound.tick();
});

['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
    dom.textEditor.addEventListener(type, (event) => {
        if (state.drag?.id === event.pointerId) state.drag = null;
    });
});

dom.textEditor.addEventListener('keydown', (event) => {
    const current = event.target.closest('.char-node.type-char');
    if (!current) return;
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const index = Number(current.dataset.index);
        if (!Number.isInteger(index) || !isBlankable(state.tokens[index])) return;
        strategySessionId = null;
        history.snapshot(state.tokens);
        state.tokens = toggleRange(state.tokens, index, index, !state.tokens[index].blank);
        syncEditorBlanks();
        preview.schedule();
        sound.tick();
        return;
    }
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const chars = charNodes.filter((node) => node.classList.contains('type-char'));
    const pos = chars.indexOf(current);
    if (pos < 0) return;
    const nextPos = event.key === 'ArrowRight'
        ? Math.min(chars.length - 1, pos + 1)
        : Math.max(0, pos - 1);
    const nextNode = chars[nextPos];
    if (nextNode && nextNode !== current) {
        current.tabIndex = -1;
        nextNode.tabIndex = 0;
        nextNode.focus();
    }
});

/* Floating Strategy Dock Interactions */
const PARAM_STRATEGIES = new Set(['interval', 'word-type', 'sentence', 'random']);
dom.strategyControl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-strategy]');
    if (!btn) return;
    const strategy = btn.dataset.strategy;
    const sameStrategy = strategy === state.strategy;
    state.strategy = strategy;

    if (PARAM_STRATEGIES.has(strategy)) {
        if (sameStrategy) {
            strategyPopoverOpen = !strategyPopoverOpen;
            sound.tick();
            renderStrategyDock();
            return;
        }
        strategyPopoverOpen = true;
        strategySessionId = `${strategy}-${Date.now()}`;
        applyStrategy(strategy, { sessionId: strategySessionId });
        sound.apply();
    } else {
        strategyPopoverOpen = false;
        strategySessionId = null;
        applyStrategy(strategy);
        sound.apply();
    }
    renderStrategyDock();
});

dom.strategyParams.addEventListener('click', (event) => {
    const stepBtn = event.target.closest('[data-step]');
    if (stepBtn) {
        const [family, key] = stepBtn.dataset.step.split('.');
        const maxVal = key === 'count' ? 12 : 8;
        const nextVal = Math.max(1, Math.min(maxVal, state.strategyConfig[family][key] + Number(stepBtn.dataset.dir)));
        state.strategyConfig[family][key] = nextVal;
        sound.tick();
        applyStrategy(state.strategy, { sessionId: strategySessionId });
        renderStrategyParams();
        return;
    }

    const distBtn = event.target.closest('[data-distribution]');
    if (distBtn) {
        state.strategyConfig.random.distribution = distBtn.dataset.distribution;
        sound.tick();
        applyStrategy('random', { sessionId: strategySessionId });
        renderStrategyParams();
        return;
    }

    const typeBtn = event.target.closest('[data-word-type]');
    if (typeBtn) {
        state.strategyConfig.wordType.type = typeBtn.dataset.wordType;
        sound.tick();
        applyStrategy('word-type', { sessionId: strategySessionId });
        renderStrategyParams();
        return;
    }

    const modeBtn = event.target.closest('[data-sentence-mode]');
    if (modeBtn) {
        state.strategyConfig.sentence.mode = modeBtn.dataset.sentenceMode;
        sound.tick();
        applyStrategy('sentence', { sessionId: strategySessionId });
        renderStrategyParams();
        return;
    }

    if (event.target.closest('[data-reshuffle]')) {
        strategySessionId = `random-${Date.now()}`;
        sound.apply();
        applyStrategy('random', { sessionId: strategySessionId });
    }
});

dom.strategyParams.addEventListener('input', (event) => {
    if (event.target.id === 'strategyRatioInput') {
        state.strategyConfig.random.ratio = Number(event.target.value) / 100;
        const out = event.target.parentElement?.querySelector('output');
        if (out) out.textContent = `${event.target.value}%`;
        applyStrategy('random', { sessionId: strategySessionId });
    } else if (event.target.id === 'keepRatioInput') {
        state.strategyConfig.wordType.keepRatio = Number(event.target.value) / 100;
        const out = event.target.parentElement?.querySelector('output');
        if (out) out.textContent = `${event.target.value}%`;
        applyStrategy('word-type', { sessionId: strategySessionId });
    }
});

/* Inspector Layout Controls */
['fontSize', 'lineHeight', 'marginRatio'].forEach((key) => {
    dom[key].addEventListener('input', (event) => {
        state[key] = Number(event.target.value);
        store.persistSettings();
        renderInspectorControls();
        preview.schedule();
    });
});

dom.ratioControl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-ratio]');
    if (!btn) return;
    state.ratio = btn.dataset.ratio;
    sound.tick();
    store.persistSettings();
    renderInspectorControls();
    preview.schedule();
});

dom.customRatio.addEventListener('change', (event) => {
    const value = event.target.value.trim().replace(/\s/g, '');
    if (!value) return;
    if (!/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/u.test(value)) {
        sound.error();
        toast('请输入如 3:2 的比例');
        return;
    }
    state.ratio = value;
    store.persistSettings();
    renderInspectorControls();
    preview.schedule();
});

dom.blankStyleControl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-style]');
    if (!btn) return;
    state.blankStyle = btn.dataset.style;
    sound.tick();
    store.persistSettings();
    syncEditorBlanks();
    renderInspectorControls();
    preview.schedule();
});

dom.paragraphModeControl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-paragraph-mode]');
    if (!btn) return;
    state.paragraphMode = btn.dataset.paragraphMode === 'page' ? 'page' : 'newline';
    sound.tick();
    store.persistSettings();
    renderInspectorControls();
    preview.schedule();
});

dom.titleModeControl.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-title-mode]');
    if (!btn) return;
    state.titleMode = btn.dataset.titleMode === 'first' ? 'first' : 'every';
    sound.tick();
    store.persistSettings();
    renderInspectorControls();
    preview.schedule();
});

dom.paperSwatches.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-color]');
    if (!btn) return;
    state.background = btn.dataset.color;
    sound.tick();
    store.persistSettings();
    renderInspectorControls();
    preview.schedule();
});

dom.exportBackground.addEventListener('input', (event) => {
    state.background = event.target.value;
    store.persistSettings();
    renderInspectorControls();
    preview.schedule();
});

dom.fontFamily.addEventListener('change', async (event) => {
    const nextChoice = event.target.value;
    if (nextChoice === 'custom' && !state.customFontName) {
        event.target.value = state.fontChoice;
        dom.fontFile.click();
        return;
    }
    state.fontChoice = nextChoice;
    clearGlyphMeasureCache();
    store.persistSettings();
    renderInspectorControls();
    if (nextChoice === 'wenkai' && !isWenkaiLoaded()) {
        await ensureWenkaiFont({
            onStatus: (status) => {
                wenkaiStatus = status;
                updateFontStatus();
            }
        });
    }
    preview.schedule();
});

dom.importFontBtn.addEventListener('click', () => dom.fontFile.click());
dom.fontFile.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const result = await preview.importCustomFont(file);
    if (result.ok) {
        sound.apply();
        renderInspectorControls();
        toast(`已临时载入 ${result.fileName}`);
    } else {
        sound.error();
        toast('未能载入该字体文件');
    }
});

/* Lightbox Preview & Unified Export Dialog */
let exportOpener = null;
let previewOpener = null;

function openExportDialog(opener) {
    exportOpener = opener ?? document.activeElement;
    const layout = preview.computeLayout();
    const work = store.selectedWork();
    dom.exportSummary.textContent = `${work?.title || ''} · 共 ${layout.pages.length} 页（${layout.spec.width}×${layout.spec.height} · 字号 ${state.fontSize}px）`;
    dom.copyTextPreview.value = preview.buildCopyText();
    if (!dom.exportDialog.open) dom.exportDialog.showModal();
}

function closeExportDialog() {
    if (!dom.exportDialog.open) return;
    dom.exportDialog.close();
    if (exportOpener?.isConnected) exportOpener.focus();
}

function openPreviewLightbox(pageIndex = 0, opener = null) {
    previewOpener = opener ?? document.activeElement;
    preview.renderLightbox(dom.previewDialogPages, pageIndex);
    if (!dom.previewDialog.open) dom.previewDialog.showModal();
}

function closePreviewLightbox() {
    if (!dom.previewDialog.open) return;
    dom.previewDialog.close();
    if (previewOpener?.isConnected) previewOpener.focus();
}

dom.exportBtn.addEventListener('click', (event) => {
    sound.tick();
    openExportDialog(event.currentTarget);
});
dom.closeExportBtn.addEventListener('click', closeExportDialog);
dom.exportDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeExportDialog();
});

dom.downloadCurrentBtn.addEventListener('click', async () => {
    const ok = await preview.downloadPage(0);
    if (ok) {
        sound.apply();
        toast('已开始下载第 1 页 PNG');
    } else {
        sound.error();
        toast('PNG 导出失败');
    }
});

dom.downloadAllBtn.addEventListener('click', async () => {
    if (dom.downloadAllBtn.disabled) return;
    dom.downloadAllBtn.disabled = true;
    const result = await preview.downloadAllPages();
    dom.downloadAllBtn.disabled = false;
    if (result.ok) {
        sound.apply();
        closeExportDialog();
        toast(`已开始下载 ${result.count} 张 PNG`);
    } else {
        sound.error();
        toast('部分页面导出失败，请重试');
    }
});

dom.copyTextBtn.addEventListener('click', async () => {
    const text = dom.copyTextPreview.value;
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        dom.copyTextPreview.focus();
        dom.copyTextPreview.select();
        if (!document.execCommand('copy')) {
            sound.error();
            toast('未能自动复制，请手动全选复制');
            return;
        }
    }
    sound.apply();
    toast('已复制下划线挖空文本');
});

dom.pagePreviewList.addEventListener('click', (event) => {
    const thumb = event.target.closest('.preview-open');
    if (!thumb) return;
    sound.tick();
    openPreviewLightbox(Number(thumb.dataset.pageIndex) || 0, thumb);
});
dom.openLightboxBtn.addEventListener('click', (event) => {
    sound.tick();
    openPreviewLightbox(0, event.currentTarget);
});
dom.closePreviewBtn.addEventListener('click', closePreviewLightbox);
dom.previewDialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closePreviewLightbox();
});

/* Keyboard Navigation & Shortcuts */
document.addEventListener('keydown', (event) => {
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const inEditable = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '');

    if (mod && key === 'k') {
        event.preventDefault();
        if (librarySheet.isOpen()) librarySheet.close();
        else librarySheet.openBrowse(dom.workSwitcherBtn);
        return;
    }

    if (mod && key === 'e') {
        event.preventDefault();
        if (dom.exportDialog.open) closeExportDialog();
        else openExportDialog(dom.exportBtn);
        return;
    }

    if (mod && key === 'i') {
        event.preventDefault();
        if (window.innerWidth <= 960) {
            state.mobilePane = state.mobilePane === 'edit' ? 'preview' : 'edit';
        } else {
            state.inspectorOpen = !state.inspectorOpen;
        }
        store.persistSettings();
        renderWorkspaceChrome();
        if (state.inspectorOpen || state.mobilePane === 'preview') preview.schedule();
        return;
    }

    if (mod && key === 'z' && !inEditable && !librarySheet.isOpen()) {
        event.preventDefault();
        if (event.shiftKey) performRedo();
        else performUndo();
        return;
    }

    if (mod && key === 'y' && !inEditable && !librarySheet.isOpen()) {
        event.preventDefault();
        performRedo();
        return;
    }

    if (event.key === ' ' && !inEditable && !librarySheet.isOpen() && !dom.exportDialog.open && document.activeElement?.tagName !== 'BUTTON' && !document.activeElement?.classList?.contains('char-node')) {
        event.preventDefault();
        if (dom.previewDialog.open) closePreviewLightbox();
        else openPreviewLightbox(0, dom.openLightboxBtn);
        return;
    }

    if (event.key === 'Escape') {
        if (dom.previewDialog.open) { event.preventDefault(); closePreviewLightbox(); }
        else if (dom.exportDialog.open) { event.preventDefault(); closeExportDialog(); }
        else if (strategyPopoverOpen && !librarySheet.isOpen()) {
            strategyPopoverOpen = false;
            renderStrategyParams();
        }
    }
});

/* Initialize */
document.querySelector('.advanced-layout')?.addEventListener('toggle', () => {
    requestAnimationFrame(() => {
        slidingIndicators.paragraphMode.sync(true);
        slidingIndicators.titleMode.sync(true);
    });
});
store.resetTokens();
renderAll();
requestAnimationFrame(() => syncAllSliders(true));
