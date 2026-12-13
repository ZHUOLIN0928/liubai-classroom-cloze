import { createTokens, isBlankable } from './cloze-engine.js';
import { attachHoverBackdrop, attachSlidingIndicator } from './motion-kit.js';

export function formatAnchorsText(anchors = []) {
    return anchors.map((anchor) => `${anchor.term} | ${anchor.type === 'function' ? '虚词' : '实词'}`).join('\n');
}

export function parseAnchorsText(value) {
    return String(value ?? '')
        .split('\n')
        .map((line) => line.split('|').map((part) => part.trim()))
        .filter(([term, type]) => term && type)
        .map(([term, type]) => ({
            term,
            type: /虚词|function/i.test(type) ? 'function' : 'content'
        }));
}

export function filterWorks(works, { search = '', stage = 'all', dynasty = 'all' } = {}) {
    const query = search.trim().toLocaleLowerCase('zh-CN');
    return works.filter((work) => {
        const haystack = [work.title, work.author, work.dynasty, work.stage].join(' ').toLocaleLowerCase('zh-CN');
        return haystack.includes(query)
            && (stage === 'all' || work.stage === stage)
            && (dynasty === 'all' || work.dynasty === dynasty);
    });
}

export function createLibrarySheet({
    store,
    dialog,
    elements,
    sound,
    onSelectWork,
    onLibraryMutated,
    onToast
}) {
    let opener = null;
    let activeMode = 'browse'; // 'browse' | 'edit'
    let isComposing = false;
    let focusedIndex = 0;
    let visibleWorks = [];
    const blankableCountCache = new Map();
    const stageSlider = attachSlidingIndicator(elements.stageFilterBar, { itemSelector: '.seg-btn' });
    const hoverBackdrop = attachHoverBackdrop(elements.list, { rowSelector: '.library-row' });

    function getBlankableCount(work) {
        const key = `${work.id}:${work.text?.length ?? 0}`;
        const cached = blankableCountCache.get(key);
        if (cached !== undefined) return cached;
        const count = createTokens(work.text, work.anchors).filter(isBlankable).length;
        blankableCountCache.set(key, count);
        return count;
    }

    function setBanner(message = '', tone = 'error') {
        const banner = elements.banner;
        if (!banner) return;
        if (!message) {
            banner.hidden = true;
            banner.textContent = '';
            return;
        }
        banner.hidden = false;
        banner.dataset.tone = tone;
        banner.textContent = message;
    }

    function setMode(mode) {
        activeMode = mode === 'edit' ? 'edit' : 'browse';
        elements.browsePane.hidden = activeMode !== 'browse';
        elements.editPane.hidden = activeMode !== 'edit';
        setBanner('');
    }

    function renderDynasties() {
        const dynasties = [...new Set(store.state.works.map((work) => work.dynasty).filter(Boolean))]
            .sort((left, right) => left.localeCompare(right, 'zh-CN'));
        if (!dynasties.includes(store.state.dynastyFilter)) store.state.dynastyFilter = 'all';

        const fragment = document.createDocumentFragment();
        for (const value of ['all', ...dynasties]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value === 'all' ? '全部朝代' : value;
            fragment.append(option);
        }
        elements.dynastyFilter.replaceChildren(fragment);
        elements.dynastyFilter.value = store.state.dynastyFilter;
    }

    function renderStagePills(immediate = false) {
        elements.stageFilterBar.querySelectorAll('[data-stage]').forEach((btn) => {
            const active = btn.dataset.stage === store.state.stageFilter;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', String(active));
        });
        stageSlider.sync(immediate);
    }

    function syncRowFocus(immediate = false) {
        const rows = elements.list.querySelectorAll('.library-row');
        rows.forEach((row, index) => {
            row.classList.toggle('is-focused', index === focusedIndex);
        });
        const focusedRow = rows[focusedIndex];
        focusedRow?.scrollIntoView?.({ block: 'nearest' });
        if (focusedRow) hoverBackdrop.moveTo(focusedRow, immediate);
    }

    function renderList() {
        const { state } = store;
        visibleWorks = filterWorks(state.works, {
            search: state.search,
            stage: state.stageFilter,
            dynasty: state.dynastyFilter
        });

        elements.resultCount.textContent = `${visibleWorks.length} 篇`;
        if (!visibleWorks.length) {
            const empty = document.createElement('div');
            empty.className = 'library-empty';
            const hint = document.createElement('p');
            hint.textContent = '没有匹配的篇目，可以清空筛选或新建一篇。';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pill-btn pill-btn--quiet';
            btn.textContent = '新建自定义篇目';
            btn.addEventListener('click', () => openEdit(true));
            empty.append(hint, btn);
            elements.list.replaceChildren(empty);
            return;
        }

        const selectedIdx = visibleWorks.findIndex((work) => work.id === state.selectedId);
        focusedIndex = selectedIdx >= 0 ? selectedIdx : 0;

        const fragment = document.createDocumentFragment();
        visibleWorks.forEach((work, index) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'library-row';
            row.dataset.id = work.id;
            row.dataset.index = String(index);
            const isSelected = work.id === state.selectedId;
            row.setAttribute('aria-current', String(isSelected));
            if (index === focusedIndex) row.classList.add('is-focused');

            const main = document.createElement('span');
            main.className = 'library-row__main';
            const title = document.createElement('strong');
            title.textContent = work.title;
            const meta = document.createElement('span');
            meta.className = 'library-row__meta';
            meta.textContent = [work.author || '未署名', work.dynasty, work.stage || '自建'].filter(Boolean).join(' · ');
            main.append(title, meta);

            const count = document.createElement('span');
            count.className = 'library-row__count tabular';
            count.textContent = `${getBlankableCount(work)} 字`;

            row.append(main, count);
            fragment.append(row);
        });
        elements.list.replaceChildren(fragment);
    }

    function openBrowse(trigger) {
        opener = trigger ?? document.activeElement;
        renderDynasties();
        renderStagePills(true);
        renderList();
        setMode('browse');
        if (!dialog.open) dialog.showModal();
        requestAnimationFrame(() => {
            stageSlider.sync(true);
            syncRowFocus(true);
            elements.searchInput?.focus();
        });
    }

    function openEdit(isNew = false) {
        const work = isNew
            ? { id: `custom-${Date.now()}`, title: '', author: '', dynasty: '', stage: '自建', text: '', anchors: [] }
            : store.selectedWork();
        store.state.draft = isNew ? work : null;
        const fields = elements.form.elements;
        fields.title.value = work?.title ?? '';
        fields.author.value = work?.author ?? '';
        fields.dynasty.value = work?.dynasty ?? '';
        fields.stage.value = work?.stage ?? '自建';
        fields.text.value = work?.text ?? '';
        fields.anchors.value = formatAnchorsText(work?.anchors);
        elements.editHeading.textContent = isNew ? '新建篇目' : '编辑当前篇目';
        elements.deleteWorkBtn.hidden = isNew;
        setMode('edit');
        if (!dialog.open) dialog.showModal();
        requestAnimationFrame(() => fields.title?.focus());
    }

    function close() {
        if (!dialog.open) return;
        store.state.draft = null;
        setBanner('');
        dialog.close();
        if (opener?.isConnected) opener.focus();
    }

    function handleSearchKeydown(event) {
        if (isComposing || activeMode !== 'browse' || !visibleWorks.length) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            focusedIndex = (focusedIndex + 1) % visibleWorks.length;
            syncRowFocus();
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            focusedIndex = (focusedIndex - 1 + visibleWorks.length) % visibleWorks.length;
            syncRowFocus();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            const chosen = visibleWorks[focusedIndex];
            if (chosen) {
                onSelectWork(chosen.id);
                close();
            }
        }
    }

    function importJsonFile(file) {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const payload = JSON.parse(String(reader.result ?? ''));
                const candidate = Array.isArray(payload) ? payload : payload?.works;
                if (!Array.isArray(candidate) || !candidate.length) {
                    throw new Error('内容库格式无效或篇目为空');
                }
                const normalized = candidate.map((work, index) => {
                    if (!work?.title || !work?.text) {
                        throw new Error(`第 ${index + 1} 篇缺少 title 或 text`);
                    }
                    return {
                        id: work.id || `custom-${Date.now()}-${index}`,
                        title: String(work.title),
                        author: String(work.author || ''),
                        dynasty: String(work.dynasty || ''),
                        stage: String(work.stage || '自建'),
                        text: String(work.text),
                        anchors: Array.isArray(work.anchors) ? work.anchors : []
                    };
                });
                blankableCountCache.clear();
                store.state.works = normalized;
                store.state.selectedId = normalized[0].id;
                store.state.stageFilter = 'all';
                store.state.dynastyFilter = 'all';
                store.resetTokens();
                store.persistLibrary();
                sound.apply();
                renderDynasties();
                renderStagePills();
                renderList();
                onLibraryMutated();
                onToast(`已导入 ${normalized.length} 篇内容`);
                close();
            } catch (error) {
                sound.error();
                setBanner(error?.message || '未识别该 JSON 内容库');
            }
        };
        reader.onerror = () => {
            sound.error();
            setBanner('读取文件失败，请重试');
        };
        reader.readAsText(file, 'utf-8');
    }

    function exportJsonFile() {
        const blob = new Blob([JSON.stringify(store.state.works, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = '留白内容库.json';
        link.click();
        requestAnimationFrame(() => requestAnimationFrame(() => URL.revokeObjectURL(url)));
        sound.apply();
        onToast('内容库 JSON 已开始下载');
    }

    elements.searchInput.addEventListener('compositionstart', () => { isComposing = true; });
    elements.searchInput.addEventListener('compositionend', () => { isComposing = false; });
    elements.searchInput.addEventListener('input', (event) => {
        store.state.search = event.target.value;
        renderList();
    });
    elements.searchInput.addEventListener('keydown', handleSearchKeydown);

    elements.stageFilterBar.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-stage]');
        if (!btn) return;
        store.state.stageFilter = btn.dataset.stage;
        store.persistSettings();
        sound.tick();
        renderStagePills();
        renderList();
    });

    elements.dynastyFilter.addEventListener('change', (event) => {
        store.state.dynastyFilter = event.target.value;
        store.persistSettings();
        sound.tick();
        renderList();
    });

    elements.list.addEventListener('click', (event) => {
        const row = event.target.closest('.library-row');
        if (!row) return;
        onSelectWork(row.dataset.id);
        close();
    });

    elements.newWorkBtn.addEventListener('click', () => {
        sound.tick();
        openEdit(true);
    });
    elements.editCurrentBtn.addEventListener('click', () => {
        sound.tick();
        openEdit(false);
    });
    elements.backToBrowseBtn.addEventListener('click', () => {
        sound.tick();
        setMode('browse');
        renderList();
    });
    elements.closeBtns.forEach((btn) => btn.addEventListener('click', close));
    dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        close();
    });

    elements.importBtn.addEventListener('click', () => elements.fileInput.click());
    elements.fileInput.addEventListener('change', (event) => {
        const file = event.target.files?.[0];
        if (file) importJsonFile(file);
        event.target.value = '';
    });
    elements.exportBtn.addEventListener('click', exportJsonFile);

    elements.deleteWorkBtn.addEventListener('click', () => {
        if (store.state.draft) return setMode('browse');
        if (store.state.works.length < 2) {
            sound.error();
            setBanner('至少保留一篇课文');
            return;
        }
        const removedId = store.state.selectedId;
        blankableCountCache.clear();
        store.state.works = store.state.works.filter((work) => work.id !== removedId);
        store.state.selectedId = store.state.works[0].id;
        store.resetTokens();
        store.persistLibrary();
        sound.back();
        onLibraryMutated();
        onToast('已删除当前篇目');
        close();
    });

    elements.form.addEventListener('submit', (event) => {
        event.preventDefault();
        const data = new FormData(elements.form);
        const title = String(data.get('title') ?? '').trim();
        const text = String(data.get('text') ?? '');
        if (!title || !text.trim()) {
            sound.error();
            setBanner('请填写篇名和正文内容');
            return;
        }
        const updated = {
            title,
            author: String(data.get('author') ?? '').trim(),
            dynasty: String(data.get('dynasty') ?? '').trim(),
            stage: String(data.get('stage') ?? '').trim() || '自建',
            text,
            anchors: parseAnchorsText(data.get('anchors'))
        };
        blankableCountCache.clear();
        if (store.state.draft) {
            const work = { ...store.state.draft, ...updated };
            store.state.works.unshift(work);
            store.state.selectedId = work.id;
            store.state.stageFilter = 'all';
            store.state.dynastyFilter = 'all';
        } else {
            Object.assign(store.selectedWork(), updated);
        }
        store.state.draft = null;
        store.resetTokens();
        store.persistLibrary();
        sound.apply();
        onLibraryMutated();
        onToast('已保存到本机浏览器');
        close();
    });

    return {
        openBrowse,
        openEdit,
        close,
        isOpen: () => dialog.open
    };
}
