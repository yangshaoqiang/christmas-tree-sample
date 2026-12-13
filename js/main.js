/**
 * 入口：先搭好场景跑起渲染循环，手势模型等用户点了「开启」再加载。
 */
import { CONFIG, STATE, applyQuality } from './config.js';
import * as THREE from 'three';
import { initScene, composer, controls, mainGroup, clock, camera, renderer } from './scene.js';
import { createTree, createDust, updateTreeDecor } from './tree.js';
import { createSnow, updateSnow } from './snow.js';
import { initPhotos, loadInitialPhotos } from './photos.js';
import { updateParticles, particleSystem } from './particle.js';
import { initGestures } from './gestures.js';
import { initUI, hideLoader, setStatus } from './ui.js';
import { initDemo, isDemoMode, updateDemo } from './demo.js';

let gesturesStarted = false;

function boot() {
    const tier = applyQuality();
    console.info(
        `[tree] 画质档位：${tier}（装饰物 ${CONFIG.particles.count} / 金尘 ${CONFIG.particles.dustCount} / 雪花 ${CONFIG.particles.snowCount}）` +
        ' · 可用 ?quality=high|medium|low 强制指定'
    );

    // 要在 initUI 之前确定，否则首次引导会盖在演示画面上
    initDemo(pickRandomPhoto);

    initScene();
    createTree();
    createDust();
    createSnow();
    initPhotos();
    initUI();

    // 先让画面动起来再做别的：模型下载失败也不能是一片黑屏。
    animate();
    hideLoader();

    loadInitialPhotos();
    initTapToFocus();

    if (isDemoMode()) return;

    // 摄像头权限等用户主动点「开启手势」再请求，不在打开页面时弹窗
    window.addEventListener('tree:start-gestures', startGestures);
}

async function startGestures() {
    if (gesturesStarted) return;
    gesturesStarted = true;
    dispatchGesturesState('loading');
    setStatus('正在加载手势模型…');

    const ok = await initGestures();
    dispatchGesturesState(ok ? 'active' : 'failed');
    if (!ok) {
        gesturesStarted = false;   // 允许点「重试手势」再来一次
        console.info('[tree] 手势不可用，可拖拽旋转、双指缩放');
    }
}

function dispatchGesturesState(state) {
    window.dispatchEvent(new CustomEvent('tree:gestures-state', { detail: state }));
}

/** 随机挑一张照片作为 FOCUS 目标。 */
function pickRandomPhoto() {
    const photos = particleSystem.filter((p) => p.type === 'PHOTO');
    return photos.length ? photos[Math.floor(Math.random() * photos.length)].mesh : null;
}

/**
 * 点按照片直接放大那张（不用手势也能精准选）。
 * 区分点按和拖拽旋转：位移小、时间短才算点按。
 * 聚焦状态下点空白处回到散开。
 */
function initTapToFocus() {
    const raycaster = new THREE.Raycaster();
    let downAt = null;

    renderer.domElement.addEventListener('pointerdown', (e) => {
        downAt = { x: e.clientX, y: e.clientY, time: performance.now() };
    });

    renderer.domElement.addEventListener('pointerup', (e) => {
        if (!downAt) return;
        const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
        const elapsed = performance.now() - downAt.time;
        downAt = null;
        if (moved > 8 || elapsed > 450) return;

        const ndc = new THREE.Vector2(
            (e.clientX / window.innerWidth) * 2 - 1,
            -(e.clientY / window.innerHeight) * 2 + 1
        );
        raycaster.setFromCamera(ndc, camera);

        const photoMeshes = particleSystem
            .filter((p) => p.type === 'PHOTO')
            .map((p) => p.mesh);
        const hits = raycaster.intersectObjects(photoMeshes, true);

        if (hits.length) {
            let node = hits[0].object;
            while (node && !photoMeshes.includes(node)) node = node.parent;
            if (node) {
                STATE.mode = 'FOCUS';
                STATE.focusTarget = node;
                return;
            }
        }

        if (STATE.mode === 'FOCUS') {
            STATE.mode = 'SCATTER';
            STATE.focusTarget = null;
        }
    });
}

function animate() {
    requestAnimationFrame(animate);

    const dt = Math.min(clock.getDelta(), 0.1); // 切回标签页时 dt 会很大，钳一下防止粒子瞬移

    updateDemo(dt, pickRandomPhoto);
    // 演示模式进入 FOCUS 时照片可能还没加载完，目标为空；
    // 旧版就一直散着不聚焦。现在每帧补挑，直到挑到为止。
    if (STATE.mode === 'FOCUS' && !STATE.focusTarget) {
        STATE.focusTarget = pickRandomPhoto();
    }

    updateRotation(dt);

    // 必须在 updateParticles 之前刷新：FOCUS 模式要把世界坐标换算回 mainGroup
    // 的局部坐标，而 matrixWorld 默认要等到 render() 才更新。
    mainGroup.updateMatrixWorld(true);

    updateParticles(dt, STATE.mode, STATE.focusTarget);
    updateSnow(dt);
    updateTreeDecor(dt, STATE.mode);

    controls.update();
    composer.render();
}

/** 手势散开时由手的位置驱动旋转，否则缓慢自转。 */
function updateRotation(dt) {
    if (STATE.hand.detected && STATE.hand.aiming) {
        // 正在瞄准照片：冻结旋转，目标不再乱跑，才能精准捏中
    } else if (STATE.mode === 'SCATTER' && STATE.hand.detected) {
        const targetY = STATE.hand.x * Math.PI * 0.9;
        const targetX = STATE.hand.y * Math.PI * 0.25;
        STATE.rotation.y += (targetY - STATE.rotation.y) * 3.0 * dt;
        STATE.rotation.x += (targetX - STATE.rotation.x) * 3.0 * dt;
    } else if (!STATE.userControllingCamera && !STATE.hand.detected) {
        // 手在镜头前时不自转，方便对准照片；旧版 0.3 rad/s 也降到 0.13 更安静
        const spin = STATE.mode === 'TREE' ? 0.13 : 0.07;
        STATE.rotation.y += spin * dt;
        if (STATE.mode === 'TREE') {
            STATE.rotation.x += (0 - STATE.rotation.x) * 2.0 * dt;
        }
    }

    mainGroup.rotation.y = STATE.rotation.y;
    mainGroup.rotation.x = STATE.rotation.x;
}

boot();
