/**
 * 全局配置与运行时状态。
 * 想调效果基本只改这一个文件就够了。
 */

export const CONFIG = {
    colors: {
        bg: 0x520005,            // 深酒红（按参考图取色 #3e0003~#560108，渲染后约落在这个区间）
        fog: 0x520005,
        champagneGold: 0xffd966,
        deepGreen: 0x0e5a30,
        accentRed: 0xa31621,
    },

    /**
     * 粒子数量按设备能力分档。
     * 装饰物全部走 InstancedMesh，draw call 只有个位数；瓶颈是每帧在 JS 里
     * 合成矩阵的数量。改版后单颗装饰物变小了（金色光线感），所以各档数量
     * 比旧版上调，低档 pixelRatio 也不再压到 1——Retina 屏上会糊成一团。
     */
    quality: {
        high:   { count: 2200, dustCount: 1400, snowCount: 500, pixelRatio: 2 },
        medium: { count: 1600, dustCount: 1000, snowCount: 350, pixelRatio: 1.75 },
        low:    { count: 1150, dustCount: 700,  snowCount: 220, pixelRatio: 1.5 },
    },

    particles: {
        // count / dustCount / snowCount 由 applyQuality() 在启动时按设备填入
        treeHeight: 23,
        treeRadius: 7.6,
        spiralTurns: 6.5,          // 金色螺旋绕树几圈（参考图的横向光带层数）
        spiralStrands: 6,        // 并行光线股数，每层看到多条平行线
    },

    render: {
        // pixelRatio 同样由 applyQuality() 填入
    },

    camera: {
        z: 46,                   // 只是兜底值，实际距离由 scene.js 按屏幕比例算
        minDistance: 15,
        maxDistance: 120,
    },

    photos: {
        maxCount: 120,           // 上限，防止选中一个上千张的文件夹后显存爆掉
        loops: 3,                // 照片沿树身螺旋绕几圈
        placeholderCount: 5,     // 一张照片都加载不到时挂几张占位图
    },

    preload: {
        /**
         * 把照片放进 ./images/，再建一个 images/manifest.json 列出文件名即可自动加载。
         * 参考 images/manifest.example.json。没有这个文件就静默跳过 —— 不会产生 404 刷屏。
         * 加载不到任何照片时用本地生成的占位图兜底，不再引用 Unsplash 外链：
         * 国内打开慢、且图片版权不在自己手里，卖定制时不能靠它。
         */
        manifest: './images/manifest.json',
    },

    gestures: {
        fistExtensionRatio: 1.5,   // 低于此值判定为握拳
        openExtensionRatio: 1.7,   // 高于此值判定为张开
        pinchRatio: 0.35,          // 低于此值判定为捏合
        minHandSize: 0.02,         // 手太小（太远）时忽略，避免抖动
    },
};

/**
 * 树身锥面半径：t=0 树底，t=1 树尖。
 * 指数 0.9 让轮廓略带弧度、底部微微外张，接近参考图的剪影，
 * 而不是一条生硬的直线锥。粒子、光线、照片排布共用这一个函数，
 * 保证它们贴在同一个锥面上。
 */
export function treeRadiusAt(t) {
    const clamped = Math.min(Math.max(t, 0), 1);
    return Math.max(CONFIG.particles.treeRadius * Math.pow(1 - clamped, 0.9), 0.12);
}

/** 运行时状态，模块之间共享读写。 */
export const STATE = {
    mode: 'TREE',                  // TREE | SCATTER | FOCUS
    focusTarget: null,
    hand: { detected: false, x: 0, y: 0, cursorX: 0.5, cursorY: 0.5, aiming: false },
    hoverTarget: null,             // 手势光标当前对准的照片（捏合就放大它）
    rotation: { x: 0, y: 0 },
    userControllingCamera: false,  // 鼠标拖拽期间暂停自转
};

/**
 * 按设备能力挑一档画质，并把结果写回 CONFIG.particles。
 * 想强制某一档可以加 URL 参数：?quality=high|medium|low
 */
export function applyQuality() {
    const forced = new URLSearchParams(location.search).get('quality');
    // 必须用 hasOwnProperty：CONFIG.quality 是普通对象字面量，?quality=toString
    // 之类会顺着原型链取到函数，通过真值判断后解构出一堆 undefined，
    // 最终 setPixelRatio(NaN) 把画布尺寸变成 0，用户看到的是一片空白。
    const valid = forced !== null && Object.prototype.hasOwnProperty.call(CONFIG.quality, forced);
    const tier = valid ? forced : detectTier();

    const { count, dustCount, snowCount, pixelRatio } = CONFIG.quality[tier];
    Object.assign(CONFIG.particles, { count, dustCount, snowCount });
    Object.assign(CONFIG.render, { pixelRatio });
    CONFIG.activeQuality = tier;

    return tier;
}

function detectTier() {
    // 粗略指针 = 触摸屏，基本等同于手机 / 平板
    const isTouch = window.matchMedia?.('(pointer: coarse)').matches;
    const cores = navigator.hardwareConcurrency || 4;
    const narrow = Math.min(window.innerWidth, window.innerHeight) < 500;

    if (isTouch && (narrow || cores <= 4)) return 'low';
    if (isTouch || cores <= 4) return 'medium';
    return 'high';
}
