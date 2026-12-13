/**
 * MediaPipe 手势识别。
 *
 * 设计前提：这一整块都是「锦上添花」。没有摄像头、用户拒绝授权、CDN 连不上，
 * 都只会让手势失效，绝不能影响 3D 场景的渲染。
 *
 * 捏合选照片是「对准哪张放大哪张」：拇指食指中点就是屏幕上的手势光标，
 * 把每张照片投影到屏幕坐标，离光标最近且足够近的那张被高亮，
 * 捏合瞬间就放大它。旧版是随机挑一张，用户没法控制想看哪张。
 */
import * as THREE from 'three';
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { CONFIG, STATE } from './config.js';
import { particleSystem } from './particle.js';
import { camera } from './scene.js';
import { setStatus, setDebug, setHandCursor } from './ui.js';

const WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm';
// 模型自托管在 assets/ 下：原地址 storage.googleapis.com 在国内基本拉不到，
// 手势会直接失效。WASM 仍走 jsdelivr（跟 three.js 同一个 CDN，能打开页面就能拉到）。
const MODEL_PATH = './assets/hand_landmarker.task';

const MODE_LABEL = {
    TREE: '握拳 · 聚成树',
    SCATTER: '张开 · 星云',
    FOCUS: '捏合 · 看照片',
};

// 光标离照片多近算「对准」（以屏幕短边为单位）。太严会捏不中，太松又选错。
const AIM_THRESHOLD = 0.42;
// 手指开始收拢到这个程度就进入瞄准状态：冻结树的旋转，目标不再乱跑
const AIM_PINCH_RATIO = 0.65;
// 捏合触发后要张开到这个程度才算松手，防止一次捏合连触发多次
const PINCH_RELEASE_RATIO = 0.55;

// 连续出错多少帧才提示用户（偶发单帧失败不值得打扰）
const ERROR_LIMIT = 30;

let handLandmarker = null;
let video = null;
let lastVideoTime = -1;
let consecutiveErrors = 0;
let wasPinching = false;

const _worldPos = new THREE.Vector3();
const _projected = new THREE.Vector3();
const _camForward = new THREE.Vector3();

/** @returns {Promise<boolean>} 手势是否成功启用 */
export async function initGestures() {
    video = document.getElementById('webcam');

    try {
        const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
        handLandmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
            runningMode: 'VIDEO',
            numHands: 1,
        });
    } catch (err) {
        console.warn('[tree] 手势模型加载失败，仅鼠标模式可用', err);
        disableWebcamUI('手势模型加载失败 · 拖拽也能玩');
        return false;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
        disableWebcamUI('此浏览器不支持摄像头 · 拖拽也能玩');
        return false;
    }

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        });
        video.srcObject = stream;
        // 预览框默认隐藏，画面真的进来才显示——旧版一打开页面就挂个黑框，
        // 模型加载/等授权期间看起来像页面坏了。
        const wrapper = document.getElementById('webcam-wrapper');
        if (wrapper) wrapper.hidden = false;
        video.addEventListener('loadeddata', predictWebcam, { once: true });
        video.play().catch(() => { /* autoplay 被拦时 loadeddata 仍会触发 */ });
        setStatus('摄像头已开启，伸手试试');
        return true;
    } catch (err) {
        console.warn('[tree] 摄像头不可用', err);
        disableWebcamUI('摄像头不可用 · 拖拽也能玩');
        return false;
    }
}

function disableWebcamUI(message) {
    const wrapper = document.getElementById('webcam-wrapper');
    if (wrapper) wrapper.hidden = true;
    clearHandState();
    setStatus(message);
}

function clearHandState() {
    STATE.hand.detected = false;
    STATE.hand.aiming = false;
    STATE.hoverTarget = null;
    wasPinching = false;
    setHandCursor(0, 0, false, false, false);
}

function predictWebcam() {
    // rAF 必须排在最前：一旦 detectForVideo 抛错，循环就再也排不上队，
    // 手势会在余下的整个会话里静默失效。
    requestAnimationFrame(predictWebcam);

    if (!handLandmarker || video.currentTime === lastVideoTime) return;
    lastVideoTime = video.currentTime;

    try {
        processGestures(handLandmarker.detectForVideo(video, performance.now()));
    } catch (err) {
        if (++consecutiveErrors === ERROR_LIMIT) {
            console.warn(`[tree] 手势识别连续 ${ERROR_LIMIT} 帧出错，已降级为鼠标操作`, err);
            setStatus('手势识别异常 · 拖拽也能玩');
        }
        return;
    }

    consecutiveErrors = 0;
}

/**
 * 找离屏幕光标最近的照片。
 * @param {number} cursorX 0..1，左到右
 * @param {number} cursorY 0..1，上到下
 * @returns {{mesh: THREE.Object3D, distance: number} | null}
 *   distance 以屏幕短边为单位；超过 AIM_THRESHOLD 返回 null（没对准）。
 */
export function nearestPhotoAt(cursorX, cursorY) {
    if (!camera) return null;
    camera.getWorldDirection(_camForward);

    const shortSide = Math.min(window.innerWidth, window.innerHeight);
    let best = null;

    for (const p of particleSystem) {
        if (p.type !== 'PHOTO') continue;
        p.mesh.getWorldPosition(_worldPos);

        // 相机背后的照片投影会翻到对面，必须先排除
        _projected.copy(_worldPos).sub(camera.position);
        if (_projected.dot(_camForward) <= 0) continue;

        _projected.copy(_worldPos).project(camera);
        const screenX = (_projected.x + 1) / 2;
        const screenY = (1 - _projected.y) / 2;
        const dx = (screenX - cursorX) * window.innerWidth / shortSide;
        const dy = (screenY - cursorY) * window.innerHeight / shortSide;
        const distance = Math.hypot(dx, dy);

        if (!best || distance < best.distance) best = { mesh: p.mesh, distance };
    }

    return best && best.distance <= AIM_THRESHOLD ? best : null;
}

/**
 * 用「相对比例」而非绝对像素距离判定手势，
 * 这样手离摄像头远近不同也能稳定识别。
 */
function processGestures(result) {
    if (!result.landmarks?.length) {
        clearHandState();
        setStatus('把手伸到镜头前试试');
        setDebug('—');
        return;
    }

    const lm = result.landmarks[0];
    const wrist = lm[0];
    const middleMCP = lm[9];   // 中指指根

    // 以「手腕→中指指根」为基准长度，抵消远近带来的尺度差异。
    const handSize = Math.hypot(middleMCP.x - wrist.x, middleMCP.y - wrist.y);
    if (handSize < CONFIG.gestures.minHandSize) {
        clearHandState();
        return;
    }

    STATE.hand.detected = true;

    // 镜像：预览画面用 CSS scaleX(-1) 翻转过（照镜子的直觉），
    // MediaPipe 给的是未翻转的原始坐标，不翻的话手和画面方向对不上。
    STATE.hand.x = -(middleMCP.x - 0.5) * 2;
    STATE.hand.y = (middleMCP.y - 0.5) * 2;

    // 光标 = 拇指尖与食指尖的中点，就是捏合发生的那个点
    STATE.hand.cursorX = 1 - (lm[4].x + lm[8].x) / 2;
    STATE.hand.cursorY = (lm[4].y + lm[8].y) / 2;

    const tips = [lm[8], lm[12], lm[16], lm[20]];
    const avgTipDist =
        tips.reduce((sum, t) => sum + Math.hypot(t.x - wrist.x, t.y - wrist.y), 0) / tips.length;

    const extensionRatio = avgTipDist / handSize;
    const pinchRatio = Math.hypot(lm[4].x - lm[8].x, lm[4].y - lm[8].y) / handSize;

    setDebug(
        `size ${handSize.toFixed(3)} · ext ${extensionRatio.toFixed(2)} · pinch ${pinchRatio.toFixed(2)}`
    );

    const g = CONFIG.gestures;
    const isFist = extensionRatio < g.fistExtensionRatio;
    const isPinching = !isFist && pinchRatio < g.pinchRatio;
    if (pinchRatio > PINCH_RELEASE_RATIO) wasPinching = false;

    // 瞄准状态：手指开始收拢就冻结旋转（main.js 里判断），照片不再乱跑
    STATE.hand.aiming = !isFist && pinchRatio < AIM_PINCH_RATIO;

    // 每帧算光标对准哪张照片，高亮它（particle.js 里胀大）
    const nearest = isFist ? null : nearestPhotoAt(STATE.hand.cursorX, STATE.hand.cursorY);
    STATE.hoverTarget = nearest?.mesh ?? null;
    setHandCursor(
        STATE.hand.cursorX, STATE.hand.cursorY, true,
        isPinching, Boolean(STATE.hoverTarget)
    );

    // 先判握拳：否则大拇指贴近食指时会被误判成「捏合」
    if (isFist) {
        STATE.mode = 'TREE';
        STATE.focusTarget = null;
        wasPinching = false;
    } else if (isPinching && !wasPinching) {
        // 只在捏合开始的瞬间触发一次，放大光标对准的那张，不再随机挑
        wasPinching = true;
        if (nearest) {
            STATE.mode = 'FOCUS';
            STATE.focusTarget = nearest.mesh;
        } else {
            setStatus('没对准照片，把手移到想看的照片上再捏合');
            return;
        }
    } else if (!isPinching && extensionRatio > g.openExtensionRatio) {
        STATE.mode = 'SCATTER';
        STATE.focusTarget = null;
    }

    if (STATE.hoverTarget && STATE.mode !== 'FOCUS') {
        setStatus('对准了，捏合放大这张照片');
    } else {
        setStatus(MODE_LABEL[STATE.mode] ?? STATE.mode);
    }
}
