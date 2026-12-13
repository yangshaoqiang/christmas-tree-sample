/**
 * 界面：加载遮罩、按钮、首次引导、保存图片、快捷键、状态条。
 *
 * 摄像头权限不在页面打开时就弹（旧版一进来就请求，吓人且容易被拒）：
 * 用户点引导卡的「开启摄像头」或控制区的「开启手势」后，
 * 通过 tree:start-gestures 事件通知 main.js 再启动识别。
 */
import { STATE } from './config.js';
import { handleImageUpload } from './photos.js';
import { saveImage } from './capture.js';
import { isDemoMode } from './demo.js';

const SEEN_KEY = 'grand-luxury-tree:onboarded';

let statusEl = null;
let debugEl = null;
let onboardingEl = null;
let gestureBtn = null;
let lastStatus = '';
let lastDebug = '';
let cursorEl = null;

export function initUI() {
    statusEl = document.getElementById('status-info');
    debugEl = document.getElementById('debug-info');
    onboardingEl = document.getElementById('onboarding');
    gestureBtn = document.getElementById('gesture-btn');
    cursorEl = document.getElementById('hand-cursor');

    document.getElementById('file-input').addEventListener('change', handleImageUpload);
    document.getElementById('folder-input')?.addEventListener('change', handleImageUpload);
    document.getElementById('save-btn').addEventListener('click', onSave);
    document.getElementById('help-btn').addEventListener('click', () => toggleOnboarding(true));
    document.getElementById('onboarding-close').addEventListener('click', () => {
        toggleOnboarding(false);
        requestGestures();
    });
    document.getElementById('onboarding-skip').addEventListener('click', () => toggleOnboarding(false));
    gestureBtn?.addEventListener('click', requestGestures);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('tree:gestures-state', onGesturesState);

    if (!isDemoMode() && !hasSeenOnboarding()) toggleOnboarding(true);
    else if (!isDemoMode()) setStatus('点「开启手势」挥手试试');
}

function requestGestures() {
    window.dispatchEvent(new CustomEvent('tree:start-gestures'));
}

/** main.js 回报手势启动结果，按钮随之变状态，避免重复点击。 */
function onGesturesState(e) {
    if (!gestureBtn) return;
    const state = e.detail;
    if (state === 'loading') {
        gestureBtn.disabled = true;
        gestureBtn.textContent = '手势加载中…';
    } else if (state === 'active') {
        gestureBtn.disabled = true;
        gestureBtn.textContent = '手势已开启';
    } else if (state === 'failed') {
        gestureBtn.disabled = false;
        gestureBtn.textContent = '重试手势';
    }
}

/* ---------- 首次引导 ---------- */

function hasSeenOnboarding() {
    try {
        return localStorage.getItem(SEEN_KEY) === '1';
    } catch {
        return false;
    }
}

function toggleOnboarding(show) {
    if (!onboardingEl) return;
    onboardingEl.hidden = !show;

    if (show) return;
    try {
        localStorage.setItem(SEEN_KEY, '1');
    } catch {
        // 存不下就算了，下次再弹一遍也不是什么大问题
    }
}

/* ---------- 保存图片 ---------- */

async function onSave(e) {
    const btn = e.currentTarget;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '保存中…';

    try {
        const ok = await saveImage();
        btn.textContent = ok ? '已保存' : '保存失败';
    } catch (err) {
        console.error('[tree] 保存图片失败', err);
        btn.textContent = '保存失败';
    }

    setTimeout(() => {
        btn.textContent = label;
        btn.disabled = false;
    }, 1600);
}

/* ---------- 快捷键 ---------- */

function onKeyDown(e) {
    if (e.target instanceof HTMLInputElement) return;
    // 放过组合键：Cmd/Ctrl+S 是「保存网页」，不该把树炸开
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isDemoMode()) return;

    if (e.key === 'Escape') {
        toggleOnboarding(false);
        return;
    }

    switch (e.key.toLowerCase()) {
        case 'h':
            document.body.classList.toggle('ui-hidden-all');
            break;
        case 'd':
            document.body.classList.toggle('debug-visible');
            break;
        case 't':
            STATE.mode = 'TREE';
            STATE.focusTarget = null;
            break;
        case 's':
            STATE.mode = 'SCATTER';
            STATE.focusTarget = null;
            break;
    }
}

/* ---------- 状态显示 ---------- */

/**
 * 面向用户的一行提示。
 * 手势识别每帧都会调用这里，旧版每帧写 DOM；现在内容没变就跳过。
 */
export function setStatus(text) {
    if (!statusEl || text === lastStatus) return;
    lastStatus = text;
    statusEl.textContent = text;
    statusEl.hidden = !text;
}

export function setDebug(text) {
    if (!debugEl || text === lastDebug) return;
    lastDebug = text;
    debugEl.textContent = text;
}

/**
 * 手势光标：拇指食指中点在屏幕上的位置。
 * 对准照片时变亮发光，捏合时收缩，让用户明确知道会放大哪张。
 */
export function setHandCursor(x, y, visible, pinching, hovering) {
    if (!cursorEl) return;
    cursorEl.hidden = !visible;
    if (!visible) return;
    cursorEl.style.transform =
        `translate(${x * window.innerWidth}px, ${y * window.innerHeight}px) translate(-50%, -50%)`;
    cursorEl.classList.toggle('pinching', pinching);
    cursorEl.classList.toggle('hovering', hovering);
}

export function hideLoader() {
    const loader = document.getElementById('loader');
    if (!loader) return;
    loader.style.opacity = '0';
    setTimeout(() => loader.remove(), 800);
}
