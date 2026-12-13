/**
 * 树身：金色螺旋光线 + 小装饰物 + 星芒 + 树顶大星 + 地面/背景光晕 + 金尘。
 *
 * 按参考图改版（深酒红底、金线绕树、星芒点缀）：
 * - 旧版 40% 是近乎黑色的深绿方块（0x03180a），在深色底上等于隐形，
 *   树看起来又稀又脏；现在以金色光线段为主，深绿/酒红只做小点缀。
 * - 光线段（细胶囊）沿螺旋切线排布，另有整条螺旋 Line 垫底，
 *   散开时 Line/星芒/光晕淡出，装饰物飞散成星云，两边不打架。
 * 装饰物和金尘全部走 InstancedMesh，draw call 保持个位数。
 */
import * as THREE from 'three';
import { CONFIG, treeRadiusAt } from './config.js';
import { scene, mainGroup, clock } from './scene.js';
import { Particle, particleSystem, registerInstancedMesh, spiralPoint } from './particle.js';
import { createSparkleTexture, createGlowTexture, damp } from './utils.js';

/** 只在树形时可见的装饰层，散开时统一淡出。 */
const decorLayers = [];   // { material, baseOpacity, pulse?: (t)=>number }
let star = null;
let formFactor = 1;       // 1=完整树形，0=完全散开，中间值是过渡

export function createTree() {
    const dashGeo = new THREE.CapsuleGeometry(0.028, 0.46, 3, 8);
    dashGeo.rotateZ(Math.PI / 2);   // 胶囊默认沿 Y，转到 X 轴与切线对齐
    // 旧版球体 32×32 段，几千个实例纯浪费；14 段在小尺寸下看不出区别
    const sphereGeo = new THREE.SphereGeometry(0.5, 14, 14);

    const mat = {
        dashBright: new THREE.MeshBasicMaterial({ color: 0xe9a83e, fog: false }),
        dashPale: new THREE.MeshBasicMaterial({ color: 0xffd98a, fog: false }),
        gold: new THREE.MeshStandardMaterial({
            color: CONFIG.colors.champagneGold,
            metalness: 0.85, roughness: 0.28,
            envMapIntensity: 1.6,
            emissive: 0x664400, emissiveIntensity: 0.32,
        }),
        warmWhite: new THREE.MeshStandardMaterial({
            color: 0xfff6dd, metalness: 0.1, roughness: 0.4,
            emissive: 0xffe9b8, emissiveIntensity: 0.42,
        }),
        red: new THREE.MeshPhysicalMaterial({
            color: 0x7d1018,
            metalness: 0.2, roughness: 0.22, clearcoat: 1.0,
            emissive: 0x4d0505, emissiveIntensity: 0.35,
        }),
        green: new THREE.MeshStandardMaterial({
            color: 0x0a4023,
            metalness: 0.15, roughness: 0.6,
            emissive: 0x063d1e, emissiveIntensity: 0.28,
        }),
    };

    // kind: 权重 / 缩放范围 / 填进锥体内部的概率（光线段基本都贴线）
    const kinds = [
        { type: 'DASH',        geo: dashGeo,   mat: mat.dashBright, weight: 0.32, scale: [0.6, 1.05], fillRatio: 0.22 },
        { type: 'DASH_PALE',   geo: dashGeo,   mat: mat.dashPale,   weight: 0.18, scale: [0.55, 0.95], fillRatio: 0.22 },
        { type: 'GOLD_SPHERE', geo: sphereGeo, mat: mat.gold,       weight: 0.35, scale: [0.14, 0.3], fillRatio: 0.55 },
        { type: 'WARM_WHITE',  geo: sphereGeo, mat: mat.warmWhite,  weight: 0.10, scale: [0.11, 0.23], fillRatio: 0.5 },
        { type: 'RED',         geo: sphereGeo, mat: mat.red,        weight: 0.03, scale: [0.18, 0.34], fillRatio: 0.4 },
        { type: 'GREEN',       geo: sphereGeo, mat: mat.green,      weight: 0.02, scale: [0.16, 0.3],  fillRatio: 0.55 },
    ];

    const total = CONFIG.particles.count;
    const assignments = rollKinds(kinds, total);

    // slot 决定粒子在螺旋上的位置。先把 slot 洗牌再分给各 kind，
    // 否则按 kind 顺序创建会让第一种全挤在树底、最后一种全在树尖。
    const slots = Array.from({ length: total }, (_, i) => i);
    for (let i = slots.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    let slotCursor = 0;

    kinds.forEach((kind, k) => {
        const count = assignments[k];
        if (!count) return;

        const instanced = makeInstancedMesh(kind.geo, kind.mat, count);

        for (let i = 0; i < count; i++) {
            const holder = new THREE.Object3D();
            const [lo, hi] = kind.scale;
            holder.scale.setScalar(lo + Math.random() * (hi - lo));
            particleSystem.push(new Particle(
                holder, kind.type, false, { mesh: instanced, index: i },
                { slot: slots[slotCursor++], total, fill: Math.random() < kind.fillRatio }
            ));
        }
    });

    createSpiralLines();
    createSparkles();
    createGlows();
    star = createStar();
    mainGroup.add(star);
}

/** 按权重把 total 个名额分配给各种装饰物。 */
function rollKinds(kinds, total) {
    const counts = new Array(kinds.length).fill(0);
    for (let i = 0; i < total; i++) {
        let r = Math.random();
        let k = 0;
        while (k < kinds.length - 1 && (r -= kinds[k].weight) >= 0) k++;
        counts[k]++;
    }
    return counts;
}

function makeInstancedMesh(geometry, material, count) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mainGroup.add(mesh);
    return registerInstancedMesh(mesh);
}

/**
 * 整条螺旋光线：6 股主线 + 6 股内圈副线。
 * 光线段粒子是「珠子」，这层 Line 是把珠子串起来的「线」，
 * 参考图里那种连续扫过的光带主要靠它。
 */
function createSpiralLines() {
    const { spiralStrands } = CONFIG.particles;
    const pointsPerLine = 520;

    const addLine = (strand, radiusScale, baseOpacity) => {
        const positions = new Float32Array(pointsPerLine * 3);
        const colors = new Float32Array(pointsPerLine * 3);
        const p = new THREE.Vector3();
        const gold = new THREE.Color(0xffbe5a);

        for (let i = 0; i < pointsPerLine; i++) {
            const t = i / (pointsPerLine - 1);
            spiralPoint(t, strand, p);
            positions.set([p.x * radiusScale, p.y, p.z * radiusScale], i * 3);
            // 两端渐隐 + 沿线明暗起伏，避免一条均匀的死线
            const fade = Math.sin(Math.min(t * 6, 1) * Math.PI / 2)
                * Math.sin(Math.min((1 - t) * 10, 1) * Math.PI / 2);
            const shimmer = 0.75 + 0.25 * Math.sin(t * 90 + strand * 2.1);
            const c = gold.clone().multiplyScalar(fade * shimmer);
            colors.set([c.r, c.g, c.b], i * 3);
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        const material = new THREE.LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: baseOpacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
        });
        const line = new THREE.Line(geometry, material);
        line.frustumCulled = false;
        mainGroup.add(line);
        decorLayers.push({ material, baseOpacity });
    };

    for (let s = 0; s < spiralStrands; s++) addLine(s, 1.0, 0.26);
    for (let s = 0; s < spiralStrands; s++) addLine(s, 0.9, 0.07);
}

/** 沿锥面散布的星芒，两层大小交替闪烁。 */
function createSparkles() {
    const texture = createSparkleTexture(4);
    const { treeHeight: h } = CONFIG.particles;

    const addLayer = (count, size, baseOpacity, phase) => {
        const positions = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const t = 1 - Math.sqrt(1 - Math.random() * 0.98);
            const angle = Math.random() * Math.PI * 2;
            const r = treeRadiusAt(t) * (1.02 + Math.random() * 0.08);
            positions.set(
                [Math.cos(angle) * r, t * h - h / 2, Math.sin(angle) * r],
                i * 3
            );
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const material = new THREE.PointsMaterial({
            size,
            map: texture,
            color: 0xffe2a0,
            transparent: true,
            opacity: baseOpacity,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            fog: false,
        });
        const points = new THREE.Points(geometry, material);
        points.frustumCulled = false;
        mainGroup.add(points);
        decorLayers.push({
            material,
            baseOpacity,
            pulse: (time) => 0.65 + 0.35 * Math.sin(time * 2.4 + phase),
        });
    };

    addLayer(80, 1.15, 0.85, 0);
    addLayer(30, 2.0, 0.95, Math.PI);
}

/** 树后大光晕 + 地面反光，对应参考图中央的暖光和底部地平线微光。 */
function createGlows() {
    const texture = createGlowTexture();
    const { treeHeight: h } = CONFIG.particles;

    const backdropMat = new THREE.SpriteMaterial({
        map: texture, color: 0x5c1218, transparent: true, opacity: 0.22,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const backdrop = new THREE.Sprite(backdropMat);
    backdrop.scale.set(46, 46, 1);
    backdrop.position.set(0, 1, -16);
    scene.add(backdrop);
    decorLayers.push({ material: backdropMat, baseOpacity: 0.22, keepInScatter: 0.6 });

    const groundMat = new THREE.MeshBasicMaterial({
        map: texture, color: 0xd97a2e, transparent: true, opacity: 0.18,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(34, 15), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -h / 2 - 0.35;
    mainGroup.add(ground);
    decorLayers.push({ material: groundMat, baseOpacity: 0.18 });
}

/** 树顶星芒：Sprite 天然正对镜头，树怎么转都保持完整星形。 */
function createStar() {
    const material = new THREE.SpriteMaterial({
        map: createSparkleTexture(8),
        color: 0xffd977,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(3.8, 3.8, 1);
    sprite.position.set(0, CONFIG.particles.treeHeight / 2 + 0.9, 0);
    return sprite;
}

/**
 * 每帧更新装饰层：树形时全亮，散开/聚焦时淡出（背景光晕保留一部分）。
 * 树顶星芒的呼吸也在这里。
 */
export function updateTreeDecor(dt, mode) {
    const target = mode === 'TREE' ? 1 : mode === 'FOCUS' ? 0.12 : 0;
    formFactor += (target - formFactor) * damp(1.9, dt);

    const time = clock.elapsedTime;
    for (const layer of decorLayers) {
        const keep = layer.keepInScatter ?? 0;
        const visibility = keep + (1 - keep) * formFactor;
        const pulse = layer.pulse ? layer.pulse(time) : 1;
        layer.material.opacity = layer.baseOpacity * visibility * pulse;
    }

    if (star) {
        const breathe = 3.8 + 0.35 * Math.sin(time * 1.7);
        star.scale.set(breathe, breathe, 1);
        star.material.opacity = formFactor * (0.92 + 0.08 * Math.sin(time * 1.7));
    }
}

/** 悬浮的金色尘埃，只在「散开」状态下可见。 */
export function createDust() {
    const count = CONFIG.particles.dustCount;
    if (!count) return;

    const geometry = new THREE.TetrahedronGeometry(0.07, 0);
    const material = new THREE.MeshBasicMaterial({
        color: 0xffdf9e, transparent: true, opacity: 0.75, fog: false,
    });
    const instanced = makeInstancedMesh(geometry, material, count);

    for (let i = 0; i < count; i++) {
        const holder = new THREE.Object3D();
        holder.scale.setScalar(0.5 + Math.random());
        particleSystem.push(new Particle(holder, 'DUST', true, { mesh: instanced, index: i }));
        holder.position.copy(particleSystem[particleSystem.length - 1].posScatter);
        holder.scale.setScalar(0);   // 树形时藏起来，散开再长出来
    }
}
