/**
 * 照片：加载、做成细金框、沿树身螺旋排布。
 */
import * as THREE from 'three';
import { CONFIG, treeRadiusAt } from './config.js';
import { mainGroup } from './scene.js';
import { Particle, particleSystem } from './particle.js';
import { createPlaceholderTexture } from './utils.js';

/**
 * 黄金角。照片沿螺旋排布时只按高度算角度会退化：
 * 当照片数正好是 loops 的倍数（例如 3 张 / 3 圈），每张相差整圈，
 * 结果所有照片叠在同一条竖线上。叠加黄金角可以保证任意数量都均匀散开。
 */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const PHOTO_LONG_EDGE = 2.0;

const photoMeshGroup = new THREE.Group();
const textureLoader = new THREE.TextureLoader();

// 框体几何/材质共享，每张照片只新建平面。细框：只比照片大一圈，
// 旧版金框又厚又亮，照片反而像贴在金砖上。
const FRAME_GEO = new THREE.BoxGeometry(1.16, 1.16, 0.045);
const FRAME_MAT = new THREE.MeshStandardMaterial({
    color: CONFIG.colors.champagneGold,
    metalness: 0.6,
    roughness: 0.35,
    envMapIntensity: 0.7,
    emissive: 0x553a00,
    emissiveIntensity: 0.35,
});

let layoutQueued = false;

export function initPhotos() {
    mainGroup.add(photoMeshGroup);
}

export function photoCount() {
    return photoMeshGroup.children.length;
}

/**
 * 启动时加载照片：读 images/manifest.json 列出的文件。
 * 一张都没加载到就用本地占位图兜底（不再引用 Unsplash 外链，
 * 国内打开慢且版权不在自己手里）。
 */
export async function loadInitialPhotos() {
    const local = await readManifest();

    if (local.length) {
        // 文件名可能带中文/空格，不编码的话请求直接 404
        await Promise.all(local.map((name) => loadPhoto(`./images/${encodeURIComponent(name)}`)));
    }

    if (photoCount() === 0) {
        console.info('[tree] 未加载到任何照片，已挂上占位图。把照片放进 ./images/ 并列进 manifest.json 即可替换。');
        for (let i = 0; i < CONFIG.photos.placeholderCount; i++) {
            addPhotoToScene(createPlaceholderTexture(i));
        }
    }
}

async function readManifest() {
    try {
        const res = await fetch(CONFIG.preload.manifest, { cache: 'no-cache' });
        if (!res.ok) return [];
        const list = await res.json();
        return Array.isArray(list) ? list.filter((n) => typeof n === 'string') : [];
    } catch {
        // 没有 manifest 是完全正常的情况，不值得打扰用户
        return [];
    }
}

/** 加载一张图；无论成功失败都 resolve，这样调用方可以等「全部尝试完毕」。 */
function loadPhoto(url) {
    return new Promise((resolve) => {
        textureLoader.load(
            url,
            (texture) => {
                texture.colorSpace = THREE.SRGBColorSpace;
                texture.anisotropy = 4;
                addPhotoToScene(texture);
                resolve(true);
            },
            undefined,
            () => {
                console.warn(`[tree] 照片加载失败：${url}`);
                resolve(false);
            }
        );
    });
}

export function addPhotoToScene(texture) {
    if (photoCount() >= CONFIG.photos.maxCount) {
        texture.dispose();
        return false;
    }

    // 按原图比例缩放，长边固定，避免照片被拉变形
    let width = PHOTO_LONG_EDGE;
    let height = PHOTO_LONG_EDGE;
    if (texture.image?.width && texture.image?.height) {
        const aspect = texture.image.width / texture.image.height;
        if (aspect > 1) height = width / aspect;
        else width = height * aspect;
    }

    const frame = new THREE.Mesh(FRAME_GEO, FRAME_MAT);
    frame.scale.set(width / PHOTO_LONG_EDGE, height / PHOTO_LONG_EDGE, 1);

    // 正反两面各一张平面：旧版单平面 DoubleSide，背面看到的是镜像照片
    const photoMat = new THREE.MeshBasicMaterial({ map: texture });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(width, height), photoMat);
    front.position.z = 0.035;
    const back = new THREE.Mesh(new THREE.PlaneGeometry(width, height), photoMat);
    back.position.z = -0.035;
    back.rotation.y = Math.PI;

    const group = new THREE.Group();
    group.add(frame, front, back);
    group.scale.setScalar(1.0);

    photoMeshGroup.add(group);
    particleSystem.push(new Particle(group, 'PHOTO'));

    queueLayout();
    return true;
}

/**
 * 沿树的锥面把照片排成螺旋。
 * 每加一张就重排一次是 O(n²)，所以合并到下一个微任务里只跑一次。
 */
function queueLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    queueMicrotask(() => {
        layoutQueued = false;
        updatePhotoLayout();
    });
}

export function updatePhotoLayout() {
    const photos = particleSystem.filter((p) => p.type === 'PHOTO');
    if (!photos.length) return;

    const fullH = CONFIG.particles.treeHeight;
    const h = fullH * 0.82;
    const stepY = h / photos.length;

    // 让中间那张照片一打开就正对镜头：旧版三张里只有树尖小半径那张在正面，
    // 另外两张藏在树后，样品第一眼看不到「挂照片」这个卖点。
    const mid = Math.floor(photos.length / 2);
    const midY = -h / 2 + stepY * mid + stepY / 2 - 0.6;
    const midNorm = (midY + fullH / 2) / fullH;
    const phase = Math.PI / 2
        - (midNorm * Math.PI * 2 * CONFIG.photos.loops + mid * GOLDEN_ANGLE);

    photos.forEach((p, i) => {
        const y = -h / 2 + stepY * i + stepY / 2 - 0.6;
        const normalizedH = (y + fullH / 2) / fullH;

        // 只比锥面外扩 1.15：旧版外扩 3，照片像卫星一样飘在树外，
        // 竖屏上还直接溢出画面。现在贴着光线挂，像挂在树枝上。
        const r = treeRadiusAt(normalizedH) + 1.35;
        const angle = normalizedH * Math.PI * 2 * CONFIG.photos.loops + i * GOLDEN_ANGLE + phase;

        p.posTree.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
    });
}

export function handleImageUpload(event) {
    const files = Array.from(event.target.files || []).filter((f) => f.type.startsWith('image/'));

    // 必须在任何早退之前清空：否则用户选了一个筛完为空的文件夹，
    // 再选同一个文件夹时 change 事件根本不会触发，按钮看起来就像坏了。
    event.target.value = '';

    if (!files.length) return;

    const room = CONFIG.photos.maxCount - photoCount();
    if (room <= 0) {
        console.warn(`[tree] 已达到 ${CONFIG.photos.maxCount} 张上限，忽略本次选择`);
        return;
    }
    if (files.length > room) {
        console.warn(`[tree] 选中 ${files.length} 张，只加载前 ${room} 张（上限 ${CONFIG.photos.maxCount}）`);
    }

    files.slice(0, room).forEach((file) => {
        const url = URL.createObjectURL(file);
        textureLoader.load(
            url,
            (texture) => {
                texture.colorSpace = THREE.SRGBColorSpace;
                addPhotoToScene(texture);
                URL.revokeObjectURL(url);
            },
            undefined,
            () => {
                console.warn(`[tree] 无法读取 ${file.name}`);
                URL.revokeObjectURL(url);
            }
        );
    });
}
