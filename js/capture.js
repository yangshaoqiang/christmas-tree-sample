/**
 * 把当前画面导出成一张可以直接发出去的图片。
 * 用户把照片挂上树之后最自然的下一步就是截图分享——给一张干净的成品图，
 * 而不是让他们用系统截图拍到一堆按钮。
 */
import { composer, renderer } from './scene.js';

const TITLE = '圣 诞 快 乐';
const WATERMARK = '基于 Timo8848 开源项目改版（MIT）';

/**
 * @returns {Promise<boolean>} 是否成功触发保存
 */
export async function saveImage() {
    // iOS 上必须在用户点击的同步上下文里先把新标签打开：
    // 旧版 await 完 toBlob 再 window.open，会被弹窗拦截直接吞掉，
    // 界面还显示「已保存」。先开空白页，blob 好了再把地址填进去。
    const iosTab = isIOS() ? window.open('', '_blank') : null;
    if (isIOS() && !iosTab) return false;

    const gl = renderer.domElement;

    // WebGL 默认会在合成后清空绘制缓冲，所以必须在同一个任务里先重绘再取像素
    composer.render();

    const canvas = document.createElement('canvas');
    canvas.width = gl.width;
    canvas.height = gl.height;
    const ctx = canvas.getContext('2d');

    ctx.drawImage(gl, 0, 0);
    drawTitle(ctx, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) {
        iosTab?.close();
        return false;
    }

    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `christmas-tree-${stamp}.png`;

    if (iosTab) {
        iosTab.location.href = url;   // 长按图片保存
    } else {
        clickDownload(url, filename);
    }

    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
}

function clickDownload(url, filename) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    link.click();
}

function isIOS() {
    // iPadOS 13 起 userAgent 伪装成 Mac，得靠触摸点数量再确认一次
    const ua = navigator.userAgent;
    return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function drawTitle(ctx, width, height) {
    const scale = width / 1600;

    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(255, 205, 110, 0.55)';
    ctx.shadowBlur = 36 * scale;

    const size = Math.round(54 * scale);
    ctx.font = `400 ${size}px "Songti SC", "STSong", "SimSun", serif`;

    const gradient = ctx.createLinearGradient(0, 56 * scale, 0, 56 * scale + size);
    gradient.addColorStop(0, '#fff6dd');
    gradient.addColorStop(1, '#e8b45a');
    ctx.fillStyle = gradient;
    ctx.fillText(TITLE, width / 2, (56 + 54) * scale);

    ctx.shadowBlur = 0;
    ctx.font = `400 ${Math.round(15 * scale)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillStyle = 'rgba(232, 180, 90, 0.45)';
    ctx.textAlign = 'right';
    ctx.fillText(WATERMARK, width - 28 * scale, height - 24 * scale);
}
