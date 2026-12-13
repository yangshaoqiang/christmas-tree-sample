import * as THREE from 'three';

/**
 * 帧率无关的阻尼系数。
 * 用 1 - e^(-k·dt) 保证 60Hz 和 144Hz 下的手感一致。
 */
export function damp(k, dt) {
    return 1 - Math.exp(-k * dt);
}

/** 生成一个软边圆点，用作雪花 / 光晕贴图。 */
export function createSnowflakeTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');

    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);

    return new THREE.CanvasTexture(canvas);
}

/**
 * 星芒贴图：细长的四角星（上下长、左右短）+ 中心亮点，
 * 对应参考图里沿树身闪烁的星星和树顶的大星芒。
 * points=8 时再叠一层短的对角芒，树顶用。
 */
export function createSparkleTexture(points = 4) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const c = size / 2;

    const spike = (angle, length, width, alpha) => {
        ctx.save();
        ctx.translate(c, c);
        ctx.rotate(angle);
        const grad = ctx.createLinearGradient(0, 0, 0, -length);
        grad.addColorStop(0, `rgba(255,246,220,${alpha})`);
        grad.addColorStop(0.35, `rgba(255,214,120,${alpha * 0.75})`);
        grad.addColorStop(1, 'rgba(255,190,80,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(-width, 0);
        ctx.quadraticCurveTo(0, -length * 0.28, 0, -length);
        ctx.quadraticCurveTo(0, -length * 0.28, width, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    };

    // 主芒：竖直最长，水平次之
    spike(0, c, 7, 1);
    spike(Math.PI, c, 7, 1);
    spike(Math.PI / 2, c * 0.82, 6, 0.95);
    spike(-Math.PI / 2, c * 0.82, 6, 0.95);
    if (points === 8) {
        for (const a of [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]) {
            spike(a, c * 0.52, 5, 0.8);
        }
    }

    // 中心亮核 + 柔光
    const core = ctx.createRadialGradient(c, c, 0, c, c, 42);
    core.addColorStop(0, 'rgba(255,252,240,1)');
    core.addColorStop(0.25, 'rgba(255,230,160,0.85)');
    core.addColorStop(1, 'rgba(255,200,100,0)');
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, size, size);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

/** 大面积柔光贴图：树后光晕、地面反光用，颜色靠材质 tint。 */
export function createGlowTexture() {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.38)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(canvas);
}

/**
 * 生成一张占位「照片」。
 * 本地没有照片时兜底，保证树上永远挂得住东西，离线也能看到完整效果。
 * 配色跟酒红金主题走，不再随机色相（旧版会出现青绿紫色块，跟树打架）。
 */
export function createPlaceholderTexture(index) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const gradient = ctx.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, index % 2 ? '#4a0810' : '#3a050c');
    gradient.addColorStop(1, '#5c0d16');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    // 一颗金色星芒
    ctx.strokeStyle = 'rgba(255, 222, 150, 0.9)';
    ctx.lineCap = 'round';
    ctx.translate(size / 2, size / 2 - 14);
    for (const [angle, len, w] of [[0, 62, 5], [Math.PI / 2, 62, 5], [Math.PI / 4, 34, 4], [-Math.PI / 4, 34, 4]]) {
        ctx.save();
        ctx.rotate(angle);
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(0, -len);
        ctx.lineTo(0, len);
        ctx.stroke();
        ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    ctx.fillStyle = 'rgba(255, 228, 160, 0.85)';
    ctx.font = '500 17px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('YOUR PHOTO HERE', size / 2, size - 30);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}
