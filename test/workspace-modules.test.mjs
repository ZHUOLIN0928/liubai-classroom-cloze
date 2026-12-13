import test from 'node:test';
import assert from 'node:assert/strict';
import { createTokens } from '../cloze-engine.js';
import { pageSignature, paginateTokens, resolvePaperTheme } from '../export-engine.js';
import { createHistoryStack, createStore } from '../state-store.js';
import { filterWorks, formatAnchorsText, parseAnchorsText } from '../library-sheet.js';
import { createSpring } from '../motion-kit.js';

function memoryStorage(seed = {}) {
    const map = new Map(Object.entries(seed));
    return {
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, value) => { map.set(key, String(value)); }
    };
}

test('history stack supports undo, redo, and session coalescing for live strategy sliders', () => {
    const history = createHistoryStack(20);
    const initial = createTokens('学而时习之');
    history.snapshot(initial, { sessionId: 'random-1' });
    const step1 = initial.map((t, i) => ({ ...t, blank: i === 0 }));
    history.snapshot(step1, { sessionId: 'random-1' });
    const step2 = initial.map((t, i) => ({ ...t, blank: i <= 1 }));

    assert.equal(history.canUndo(), true);
    const undone = history.undo(step2);
    assert.deepEqual(undone.map((t) => t.blank), [false, false, false, false, false]);
    assert.equal(history.canUndo(), false);
    assert.equal(history.canRedo(), true);

    const redone = history.redo(undone);
    assert.deepEqual(redone.map((t) => t.blank), [true, true, false, false, false]);
});

test('store initializes cleanly from custom storage and persists settings', () => {
    const storage = memoryStorage();
    const store = createStore({ storage });
    assert.ok(store.state.works.length >= 3);
    store.resetTokens();
    assert.equal(store.state.tokens.length > 0, true);
    store.state.fontChoice = 'wenkai';
    store.persistSettings();

    const reloaded = createStore({ storage });
    assert.equal(reloaded.state.fontChoice, 'wenkai');
});

test('resolvePaperTheme adapts ink contrast for dark paper presets', () => {
    const light = resolvePaperTheme('#ffffff');
    assert.equal(light.ink, '#1d1d1f');
    const dark = resolvePaperTheme('#18181a');
    assert.equal(dark.ink, '#f5f5f7');
});

test('pageSignature changes when a blanked character or style changes', () => {
    const tokens = createTokens('子曰学而时习之');
    const layoutA = paginateTokens(tokens, { spec: { width: 800, height: 600 }, fontSize: 40 });
    const sigA = pageSignature(layoutA.pages[0], { blankStyle: 'underline', title: '论语' });

    tokens[2].blank = true;
    const layoutB = paginateTokens(tokens, { spec: { width: 800, height: 600 }, fontSize: 40 });
    const sigB = pageSignature(layoutB.pages[0], { blankStyle: 'underline', title: '论语' });
    const sigC = pageSignature(layoutB.pages[0], { blankStyle: 'box', title: '论语' });

    assert.notEqual(sigA, sigB);
    assert.notEqual(sigB, sigC);
});

test('library-sheet helpers filter works and roundtrip anchors accurately', () => {
    const sample = [
        { id: '1', title: '岳阳楼记', author: '范仲淹', dynasty: '北宋', stage: '初中' },
        { id: '2', title: '劝学', author: '荀子', dynasty: '战国', stage: '高中' }
    ];
    assert.equal(filterWorks(sample, { search: '范仲淹' }).length, 1);
    assert.equal(filterWorks(sample, { stage: '高中', dynasty: '战国' })[0].id, '2');

    const raw = '而 | 虚词\n学 | 实词\n无效行';
    const parsed = parseAnchorsText(raw);
    assert.deepEqual(parsed, [
        { term: '而', type: 'function' },
        { term: '学', type: 'content' }
    ]);
    assert.equal(formatAnchorsText(parsed), '而 | 虚词\n学 | 实词');
});

test('createSpring settles synchronously in headless Node environment', () => {
    const values = [];
    const spring = createSpring({ response: 0.25, dampingRatio: 1.0 });
    spring.to(42, (v) => values.push(v));
    assert.equal(values.at(-1), 42);
});
