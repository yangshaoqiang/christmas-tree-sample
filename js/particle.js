/**
 * 单个粒子的行为：在「树形」「散开」「聚焦」三种目标位置之间插值。
 *
 * 树形位置按参考图改版：装饰物不再随机撒在锥面上（旧版角度加了随机 π，
 * 螺旋结构被完全打散，看起来是一团杂点），而是沿 6 股并行金色螺旋线排布，
 * 形成一层层横向光带；另有约三成粒子填在锥体内部给树身厚度。
 */
import * as THREE from 'three';
import { CONFIG, STATE, treeRadiusAt } from './config.js';
import { camera, mainGroup, clock } from './scene.js';
import { damp } from './utils.js';

/** 复用的临时对象，避免每帧给几千个粒子分配一次性对象。 */
const _tmpScale = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3();
const _invMatrix = new THREE.Matrix4();
const _xAxis = new THREE.Vector3(1, 0, 0);

/** FOCUS 模式下被选中照片飞到的位置（世界坐标）。 */
const FOCUS_WORLD_POS = new THREE.Vector3(0, 1.5, 35);

export const particleSystem = [];

/** 所有 InstancedMesh，每帧统一置一次 needsUpdate。 */
export const instancedMeshes = [];

export function registerInstancedMesh(mesh) {
    instancedMeshes.push(mesh);
    return mesh;
}

/** 螺旋线上 t 处的点。strand 是并行股编号，靠沿 t 的小偏移形成平行线。 */
export function spiralPoint(t, strand, out) {
    const { treeHeight: h, spiralTurns, spiralStrands } = CONFIG.particles;
    const ts = Math.min(t, 1);
    // 六股螺旋彼此错开 60° 交错排布：正面看到的是层层横向光带，
    // 而不是一根绕着树转的开瓶器。
    const angle = ts * spiralTurns * Math.PI * 2 + strand * (Math.PI * 2 / spiralStrands);
    const r = treeRadiusAt(ts);
    out.set(Math.cos(angle) * r, ts * h - h / 2, Math.sin(angle) * r);
    return out;
}

export class Particle {
    /**
     * @param {THREE.Object3D} mesh
     *   照片是场景图里的 Group；装饰物和金尘是游离 Object3D，只当变换容器，
     *   每帧把矩阵写进对应 InstancedMesh 的实例。
     * @param {{mesh: THREE.InstancedMesh, index: number} | null} instanced
     * @param {{slot?: number, total?: number, fill?: boolean}} options
     *   slot/total 决定粒子在螺旋上的位置（均匀铺满整棵树）；
     *   fill=true 的粒子填进锥体内部，不贴螺旋线。
     */
    constructor(mesh, type, isDust = false, instanced = null, options = {}) {
        this.mesh = mesh;
        this.type = type;
        this.isDust = isDust;
        this.instanced = instanced;
        this.slot = options.slot ?? 0;
        this.total = options.total ?? 1;
        this.fill = options.fill ?? false;

        this.posTree = new THREE.Vector3();
        this.posScatter = new THREE.Vector3();
        this.baseScale = mesh.scale.x;
        // 树形姿态：光线段沿螺旋切线方向，聚成树时平滑转回这个姿态，
        // 不再像旧版那样每颗装饰物自己乱转。
        this.treeQuaternion = new THREE.Quaternion();

        const speedMult = type === 'PHOTO' ? 0.3 : 1.6;
        this.spinSpeed = new THREE.Vector3(
            (Math.random() - 0.5) * speedMult,
            (Math.random() - 0.5) * speedMult,
            (Math.random() - 0.5) * speedMult
        );

        this.calculatePositions();

        // 初始就站在树形位置附近轻微浮动入场。
        // 旧版所有粒子从原点 (0,0,0) 出发，开场几秒是一团挤在树心的 blob。
        if (type !== 'PHOTO' && !isDust) {
            this.mesh.position.copy(this.posTree).add(
                new THREE.Vector3(
                    (Math.random() - 0.5) * 1.6,
                    (Math.random() - 0.5) * 1.6,
                    (Math.random() - 0.5) * 1.6
                )
            );
            this.mesh.quaternion.copy(this.treeQuaternion);
        }
    }

    calculatePositions() {
        this.randomizeScatterPosition(this.isDust ? 12 : 8, this.isDust ? 20 : 12);

        if (this.type === 'PHOTO' || this.isDust) {
            // 照片的树形位置由 photos.js 的 updatePhotoLayout() 统一排布；
            // 金尘只在散开时出现，树形位置无意义。
            this.posTree.set(0, 0, 0);
            return;
        }

        const { treeHeight: h, spiralStrands } = CONFIG.particles;
        // u 均匀铺开后换算成 t：锥面面积往下越来越大，
        // t = 1-√(1-u) 让粒子沿光线的间距大致恒定，树底不会稀、树尖不会挤。
        const u = (this.slot + Math.random() * 0.9) / this.total;
        const t = 1 - Math.sqrt(1 - Math.min(u, 0.999));

        if (this.fill) {
            const angle = Math.random() * Math.PI * 2;
            const r = treeRadiusAt(t) * Math.sqrt(Math.random()) * 0.88;
            this.posTree.set(Math.cos(angle) * r, t * h - h / 2, Math.sin(angle) * r);
            // 内部光线段也沿水平切线躺平，不随机戳着
            const tangent = new THREE.Vector3(-Math.sin(angle), 0.06, Math.cos(angle)).normalize();
            this.treeQuaternion.setFromUnitVectors(_xAxis, tangent);
            return;
        }

        const strand = this.slot % spiralStrands;
        spiralPoint(t, strand, this.posTree);
        // 贴线但带一点点抖动，避免机械感；半径方向只往外飘，不往里塌
        const radial = 1 + Math.random() * 0.05;
        this.posTree.x *= radial;
        this.posTree.z *= radial;
        this.posTree.y += (Math.random() - 0.5) * 0.14;

        // 切线方向：螺旋线上前后两点之差，光线段沿它躺平
        const ahead = spiralPoint(Math.min(t + 0.004, 1), strand, new THREE.Vector3());
        const behind = spiralPoint(Math.max(t - 0.004, 0), strand, new THREE.Vector3());
        const tangent = ahead.sub(behind).normalize();
        this.treeQuaternion.setFromUnitVectors(_xAxis, tangent);
    }

    /** 在一个球壳里均匀取点，作为散开时的位置。 */
    randomizeScatterPosition(minR, spread) {
        const r = minR + Math.random() * spread;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        this.posScatter.set(
            r * Math.sin(phi) * Math.cos(theta),
            r * Math.sin(phi) * Math.sin(theta),
            r * Math.cos(phi)
        );
    }

    update(dt, mode, focusTargetMesh) {
        const isFocused = mode === 'FOCUS' && this.mesh === focusTargetMesh;

        let target;
        if (isFocused) {
            // 把世界坐标换算回 mainGroup 的局部坐标，这样树怎么转照片都停在镜头前
            _invMatrix.copy(mainGroup.matrixWorld).invert();
            target = _tmpTarget.copy(FOCUS_WORLD_POS).applyMatrix4(_invMatrix);
        } else if (mode === 'SCATTER' || mode === 'FOCUS') {
            target = this.posScatter;
        } else {
            target = this.posTree;
        }

        this.mesh.position.lerp(target, damp(isFocused ? 5.0 : 2.0, dt));

        if (mode === 'SCATTER') {
            this.mesh.rotation.x += this.spinSpeed.x * dt;
            this.mesh.rotation.y += this.spinSpeed.y * dt;
            this.mesh.rotation.z += this.spinSpeed.z * dt;
        } else if (mode === 'TREE') {
            if (this.type === 'PHOTO') {
                this.mesh.lookAt(0, this.mesh.position.y, 0);
                this.mesh.rotateY(Math.PI);
            } else {
                this.mesh.quaternion.slerp(this.treeQuaternion, damp(2.5, dt));
            }
        }

        if (isFocused) this.mesh.lookAt(camera.position);

        this.mesh.scale.lerp(_tmpScale.setScalar(this.targetScale(mode, isFocused)), damp(4, dt));

        if (this.instanced) {
            this.mesh.updateMatrix();
            this.instanced.mesh.setMatrixAt(this.instanced.index, this.mesh.matrix);
        }
    }

    targetScale(mode, isFocused) {
        if (this.isDust) {
            // 金尘只在散开时出现，聚成树时缩到 0 藏起来
            if (mode === 'TREE') return 0;
            return this.baseScale * (0.8 + 0.4 * Math.sin(clock.elapsedTime * 4 + this.mesh.id));
        }
        if (this.type === 'PHOTO' && STATE.hoverTarget === this.mesh && mode !== 'FOCUS') {
            // 光标对准的照片胀大一圈并轻微脉动，捏合前就知道会放大哪张
            const pulse = 1 + 0.05 * Math.sin(clock.elapsedTime * 6);
            return this.baseScale * (mode === 'SCATTER' ? 2.7 : 1.32) * pulse;
        }
        if (mode === 'SCATTER' && this.type === 'PHOTO') return this.baseScale * 2.2;
        if (mode === 'FOCUS') {
            if (!isFocused) return this.baseScale * 0.8;
            // 竖屏可视宽度小，旧版固定 4.5 会让照片溢出屏幕两侧
            return camera.aspect < 1 ? 3.1 : 4.5;
        }
        if (mode === 'TREE' && this.type !== 'PHOTO') {
            // 轻微呼吸闪烁，让光线活起来，但幅度小到不破坏线条感
            return this.baseScale * (1 + 0.07 * Math.sin(clock.elapsedTime * 2.2 + this.mesh.id * 1.7));
        }
        return this.baseScale;
    }
}

/** 每帧更新全部粒子，最后统一提交实例矩阵。 */
export function updateParticles(dt, mode, focusTarget) {
    for (const p of particleSystem) p.update(dt, mode, focusTarget);
    for (const m of instancedMeshes) m.instanceMatrix.needsUpdate = true;
}
