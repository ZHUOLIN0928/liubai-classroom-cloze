/**
 * Lightweight GPU-composited tactile motion primitives inspired by Personal Website & POTags.
 * All springs auto-stop at rest and respect prefers-reduced-motion.
 */

export function prefersReducedMotion() {
    return typeof window !== 'undefined'
        && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Critically-damped / soft-bounce 1D spring driver.
 * Stops its rAF loop automatically when settled within 0.05 units.
 */
export function createSpring({ response = 0.26, dampingRatio = 1.0 } = {}) {
    let value = 0;
    let velocity = 0;
    let target = 0;
    let rafId = null;
    let lastTime = 0;
    let onUpdate = null;

    const stiffness = Math.pow((2 * Math.PI) / response, 2);
    const damping = 2 * dampingRatio * Math.sqrt(stiffness);

    function step(now) {
        const dt = Math.min(0.032, Math.max(0.004, (now - lastTime) / 1000));
        lastTime = now;
        const displacement = value - target;
        const accel = -stiffness * displacement - damping * velocity;
        velocity += accel * dt;
        value += velocity * dt;

        if (Math.abs(value - target) < 0.08 && Math.abs(velocity) < 0.08) {
            value = target;
            velocity = 0;
            rafId = null;
            onUpdate?.(value);
            return;
        }
        onUpdate?.(value);
        rafId = requestAnimationFrame(step);
    }

    return {
        jump(next) {
            if (rafId !== null) cancelAnimationFrame(rafId);
            rafId = null;
            value = next;
            target = next;
            velocity = 0;
            onUpdate?.(value);
        },
        to(next, cb) {
            if (cb) onUpdate = cb;
            target = next;
            if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
                this.jump(next);
                return;
            }
            if (rafId === null) {
                lastTime = performance.now();
                rafId = requestAnimationFrame(step);
            }
        },
        setCallback(cb) {
            onUpdate = cb;
        }
    };
}

/**
 * Attaches a single GPU-accelerated sliding capsule thumb behind the active button
 * in any segmented control or floating dock (analogous to SwiftUI matchedGeometryEffect).
 */
export function attachSlidingIndicator(container, {
    itemSelector = 'button',
    activeClass = 'is-active',
    thumbClass = 'sliding-thumb'
} = {}) {
    if (!container || typeof window === 'undefined') {
        return { sync() {}, destroy() {} };
    }

    container.classList.add('has-sliding-thumb');
    let thumb = container.querySelector(`:scope > .${thumbClass}`);
    if (!thumb) {
        thumb = document.createElement('span');
        thumb.className = thumbClass;
        thumb.setAttribute('aria-hidden', 'true');
        container.prepend(thumb);
    }

    let initialized = false;

    function sync(immediate = false) {
        const active = container.querySelector(`${itemSelector}.${activeClass}`);
        if (!active || active.offsetWidth === 0 || active.offsetHeight === 0) {
            thumb.style.opacity = '0';
            return;
        }
        const x = active.offsetLeft;
        const y = active.offsetTop;
        const w = active.offsetWidth;
        const h = active.offsetHeight;

        if (immediate || !initialized || prefersReducedMotion()) {
            thumb.style.transition = 'none';
            thumb.style.width = `${w}px`;
            thumb.style.height = `${h}px`;
            thumb.style.transform = `translate3d(${x}px, ${y}px, 0)`;
            thumb.style.opacity = '1';
            // Force style flush so subsequent moves animate cleanly
            void thumb.offsetWidth;
            thumb.style.transition = '';
            initialized = true;
            return;
        }

        thumb.style.opacity = '1';
        thumb.style.width = `${w}px`;
        thumb.style.height = `${h}px`;
        thumb.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }

    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => sync(true));
        ro.observe(container);
    }

    return {
        sync,
        destroy() {
            ro?.disconnect();
        }
    };
}

/**
 * Attaches a Personal-Website-style shared spring hover/focus pill behind rows in a vertical list.
 */
export function attachHoverBackdrop(listEl, { rowSelector = '.library-row', pillClass = 'hover-list__bg' } = {}) {
    if (!listEl || typeof window === 'undefined') {
        return { moveTo() {}, hide() {} };
    }

    listEl.classList.add('has-hover-bg');
    let bg = null;

    function ensureBg() {
        if (!bg || !bg.isConnected) {
            bg = document.createElement('div');
            bg.className = pillClass;
            bg.setAttribute('aria-hidden', 'true');
            listEl.prepend(bg);
        }
        return bg;
    }

    let currentY = 0;
    let currentH = 0;
    let visible = false;

    const springY = createSpring({ response: 0.24, dampingRatio: 1.0 });
    const springH = createSpring({ response: 0.24, dampingRatio: 1.0 });

    function paint() {
        if (!bg) return;
        bg.style.transform = `translate3d(0, ${currentY.toFixed(2)}px, 0)`;
        bg.style.height = `${Math.max(0, currentH).toFixed(2)}px`;
    }

    springY.setCallback((val) => { currentY = val; paint(); });
    springH.setCallback((val) => { currentH = val; paint(); });

    function moveTo(row, immediate = false) {
        if (!row || !listEl.contains(row)) return;
        const el = ensureBg();
        const y = row.offsetTop;
        const h = row.offsetHeight;
        if (!h) return;

        if (!visible || immediate || prefersReducedMotion()) {
            springY.jump(y);
            springH.jump(h);
            el.style.opacity = '1';
            visible = true;
            return;
        }
        el.style.opacity = '1';
        springY.to(y);
        springH.to(h);
    }

    function hide() {
        if (bg) bg.style.opacity = '0';
        visible = false;
    }

    listEl.addEventListener('pointerover', (event) => {
        const row = event.target.closest(rowSelector);
        if (row && listEl.contains(row)) moveTo(row);
    });

    listEl.addEventListener('pointerleave', () => hide());

    return { moveTo, hide };
}
