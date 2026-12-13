import { createTokens } from './cloze-engine.js';
import { DEFAULT_LIBRARY } from './content-library.js';

export const STORE_KEY = 'lnk-lumen-classroom-cloze-library-v2';
export const SETTINGS_KEY = 'lnk-lumen-classroom-cloze-settings-v3';
export const COLOR_MODE_KEY = 'liubai-color-mode';
const HISTORY_LIMIT = 80;

export const PAPER_PRESETS = Object.freeze([
    { id: 'pure-white', label: '纯白', color: '#ffffff' },
    { id: 'warm-paper', label: '暖宣', color: '#f5f2eb' },
    { id: 'matte-ink', label: '墨黑', color: '#18181a' }
]);

export const FONT_STACKS = Object.freeze({
    serif: '"Noto Serif SC", "Songti SC", STSong, "SimSun", serif',
    wenkai: '"LXGW WenKai", "Noto Serif SC", "Songti SC", STSong, serif',
    'system-serif': '"Songti SC", STSong, "SimSun", serif',
    'system-sans': '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif'
});

function readStorage(storage, key, fallback) {
    if (!storage) return fallback;
    try {
        const raw = storage.getItem(key);
        return raw ? (JSON.parse(raw) ?? fallback) : fallback;
    } catch {
        return fallback;
    }
}

export function createHistoryStack(limit = HISTORY_LIMIT) {
    let undoStack = [];
    let redoStack = [];
    let lastStrategySessionId = null;

    return {
        canUndo: () => undoStack.length > 0,
        canRedo: () => redoStack.length > 0,
        clear() {
            undoStack = [];
            redoStack = [];
            lastStrategySessionId = null;
        },
        snapshot(tokens, { sessionId = null } = {}) {
            const blanks = tokens.map((token) => Boolean(token.blank));
            if (sessionId && sessionId === lastStrategySessionId && undoStack.length > 0) {
                redoStack = [];
                return;
            }
            lastStrategySessionId = sessionId;
            undoStack.push(blanks);
            if (undoStack.length > limit) undoStack.shift();
            redoStack = [];
        },
        undo(tokens) {
            const previous = undoStack.pop();
            if (!previous) return null;
            redoStack.push(tokens.map((token) => Boolean(token.blank)));
            lastStrategySessionId = null;
            return tokens.map((token, index) => ({ ...token, blank: Boolean(previous[index]) }));
        },
        redo(tokens) {
            const next = redoStack.pop();
            if (!next) return null;
            undoStack.push(tokens.map((token) => Boolean(token.blank)));
            lastStrategySessionId = null;
            return tokens.map((token, index) => ({ ...token, blank: Boolean(next[index]) }));
        }
    };
}

export function createStore({ storage = typeof localStorage !== 'undefined' ? localStorage : null, defaultLibrary = DEFAULT_LIBRARY } = {}) {
    const savedSettings = readStorage(storage, SETTINGS_KEY, {});
    const savedLibrary = readStorage(storage, STORE_KEY, null);
    const hasLocalLibrary = Array.isArray(savedLibrary) && savedLibrary.length > 0;
    const works = hasLocalLibrary ? savedLibrary : structuredClone(defaultLibrary);

    const state = {
        works,
        hasLocalLibrary,
        selectedId: works.some((work) => work.id === savedSettings.selectedId) ? savedSettings.selectedId : (works[0]?.id ?? null),
        search: '',
        stageFilter: savedSettings.stageFilter || 'all',
        dynastyFilter: savedSettings.dynastyFilter || 'all',
        tokens: [],
        pages: [],
        drag: null,
        ratio: savedSettings.ratio || '16:9',
        blankStyle: savedSettings.blankStyle || 'underline',
        fontSize: Number(savedSettings.fontSize) || 54,
        lineHeight: Number(savedSettings.lineHeight) || 1.82,
        marginRatio: Number(savedSettings.marginRatio) || 7.5,
        background: savedSettings.background || '#ffffff',
        paragraphMode: savedSettings.paragraphMode === 'page' ? 'page' : 'newline',
        titleMode: savedSettings.titleMode === 'first' ? 'first' : 'every',
        strategy: savedSettings.strategy || 'reset',
        strategyConfig: {
            interval: { gap: Number(savedSettings.strategyConfig?.interval?.gap) || 1, length: Number(savedSettings.strategyConfig?.interval?.length) || 1 },
            random: { ratio: Number(savedSettings.strategyConfig?.random?.ratio) || 0.3, distribution: savedSettings.strategyConfig?.random?.distribution === 'random' ? 'random' : 'even' },
            wordType: { type: savedSettings.strategyConfig?.wordType?.type === 'function' ? 'function' : 'content', keepRatio: savedSettings.strategyConfig?.wordType?.keepRatio ?? 0.2 },
            sentence: { mode: savedSettings.strategyConfig?.sentence?.mode === 'end' ? 'end' : 'start', count: Number(savedSettings.strategyConfig?.sentence?.count) || 2 }
        },
        fontChoice: savedSettings.fontChoice || 'serif',
        customFontName: null,
        muted: Boolean(savedSettings.muted),
        inspectorOpen: savedSettings.inspectorOpen !== false,
        mobilePane: savedSettings.mobilePane === 'preview' ? 'preview' : 'edit',
        draft: null
    };

    const history = createHistoryStack();

    function selectedWork() {
        return state.works.find((work) => work.id === state.selectedId) || state.works[0] || null;
    }

    function resetTokens() {
        const work = selectedWork();
        state.tokens = work ? createTokens(work.text, work.anchors) : [];
        state.strategy = 'reset';
        history.clear();
    }

    function persistSettings() {
        if (!storage) return;
        storage.setItem(SETTINGS_KEY, JSON.stringify({
            selectedId: state.selectedId,
            ratio: state.ratio,
            blankStyle: state.blankStyle,
            fontSize: state.fontSize,
            lineHeight: state.lineHeight,
            marginRatio: state.marginRatio,
            background: state.background,
            paragraphMode: state.paragraphMode,
            titleMode: state.titleMode,
            strategy: state.strategy,
            strategyConfig: state.strategyConfig,
            stageFilter: state.stageFilter,
            dynastyFilter: state.dynastyFilter,
            fontChoice: state.fontChoice,
            muted: state.muted,
            inspectorOpen: state.inspectorOpen,
            mobilePane: state.mobilePane
        }));
    }

    function persistLibrary() {
        state.hasLocalLibrary = true;
        if (storage) storage.setItem(STORE_KEY, JSON.stringify(state.works));
        persistSettings();
    }

    function exportFontFamily() {
        if (state.fontChoice === 'custom' && state.customFontName) {
            return `"${state.customFontName}", ${FONT_STACKS.serif}`;
        }
        return FONT_STACKS[state.fontChoice] || FONT_STACKS.serif;
    }

    return {
        state,
        history,
        selectedWork,
        resetTokens,
        persistSettings,
        persistLibrary,
        exportFontFamily
    };
}
