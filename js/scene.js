/**
 * Three.js 场景搭建：渲染器、相机、灯光、环境贴图、Bloom 后期、轨道控制。
 *
 * 这里导出的 scene / camera / mainGroup 等是 ES Module 的 live binding，
 * 其他模块 import 后拿到的始终是 initScene() 赋值之后的实例。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { CONFIG, STATE } from './config.js';

export let scene;
export let camera;
export let renderer;
export let composer;
export let controls;
/** 整棵树（装饰物 + 金尘 + 照片）都挂在这个 group 上，方便整体旋转。 */
export let mainGroup;

export const clock = new THREE.Clock();

export function initScene() {
    const container = document.getElementById('canvas-container');

    scene = new THREE.Scene();
    scene.background = new THREE.Color(CONFIG.colors.bg);
    // 旧版 FogExp2 密度 0.015：相机距离约 50 时透光率只剩 exp(-(0.015*50)²)≈57%，
    // 整棵树被雾洗灰一半。现在只留极淡的一层给散开的远粒子一点纵深。
    scene.fog = new THREE.FogExp2(CONFIG.colors.fog, 0.0028);

    camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(0, 2.5, fitCameraDistance());

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.render.pixelRatio));
    renderer.setSize(window.innerWidth, window.innerHeight);
    // ACES 比旧版 Reinhard + 2.2 曝光更接近参考图的高光滚降，金色不发白
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    mainGroup = new THREE.Group();
    mainGroup.position.y = -1.1;   // 树心略低于画面中心，给标题留白（参考图构图）
    scene.add(mainGroup);

    setupEnvironment();
    setupLights();
    setupControls();
    setupPostProcessing();

    window.addEventListener('resize', onResize);
}

/**
 * 按屏幕比例算相机距离，保证整棵树（含照片）在竖屏手机上也不溢出。
 * 旧版固定 z=50：竖屏可视宽度只有约 17.7，照片轨道直径却有 22，
 * 两侧照片直接出画。现在以内容盒（高 34 / 宽 19.5）反推距离，
 * 竖屏自动退远，横屏贴近，树在画面里的占比大致恒定。
 */
export function fitCameraDistance() {
    const aspect = window.innerWidth / window.innerHeight;
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(42 / 2));
    const fitHeight = (38 / 2) / tanHalfFov;
    const fitWidth = (23 / 2) / (tanHalfFov * aspect);
    return THREE.MathUtils.clamp(Math.max(fitHeight, fitWidth), 34, 95);
}

function setupEnvironment() {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
}

function setupLights() {
    scene.add(new THREE.AmbientLight(0xffe8cc, 0.55));

    const innerLight = new THREE.PointLight(0xffaa00, 45, 34, 2);
    innerLight.position.set(0, 3, 0);
    mainGroup.add(innerLight);

    // SpotLight 强度按物理衰减（decay=2）：旧版 1200 在距离 66 处只剩约 0.27，
    // 几乎没起作用。现在给足量级，让金球/红球有真实的高光面。
    const spotGold = new THREE.SpotLight(0xffcc66, 2600);
    spotGold.position.set(30, 40, 40);
    spotGold.angle = 0.5;
    spotGold.penumbra = 0.6;
    scene.add(spotGold);

    // 酒红背光，呼应底色（旧版是蓝色月光，跟新主题打架）
    const spotRim = new THREE.SpotLight(0xff5a4a, 1600);
    spotRim.position.set(-30, 20, -30);
    scene.add(spotRim);

    const fill = new THREE.DirectionalLight(0xffeebb, 0.9);
    fill.position.set(0, 0, 50);
    scene.add(fill);
}

function setupControls() {
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = CONFIG.camera.minDistance;
    controls.maxDistance = CONFIG.camera.maxDistance;
    controls.target.set(0, 0.4, 0);

    // 用户拖拽时暂停树的自转，松手后恢复，避免两种旋转叠加导致晕眩。
    controls.addEventListener('start', () => { STATE.userControllingCamera = true; });
    controls.addEventListener('end', () => { STATE.userControllingCamera = false; });

    controls.update();
}

function setupPostProcessing() {
    // Bloom 是金色光线辉光的来源，所有档位都保留，靠 pixelRatio 省性能。
    const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        0.45, 0.45, 0.72
    );

    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloomPass);
}

function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();

    // 保持当前朝向，只按新比例重算距离（转屏/改窗口时树不溢出也不缩成一团）
    const direction = camera.position.clone().sub(controls.target).normalize();
    camera.position.copy(controls.target).add(direction.multiplyScalar(fitCameraDistance()));

    const pixelRatio = Math.min(window.devicePixelRatio, CONFIG.render.pixelRatio);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(window.innerWidth, window.innerHeight);
}
