<script setup>
// 照片裁剪弹窗: 拖动平移 + 滚轮/滑杆缩放，精确定位头像区域
// 输出符合 300DPI 打印标准的高清裁剪图片
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";

const props = defineProps({
  imageSrc: { type: String, required: true },
  imageW: { type: Number, required: true },
  imageH: { type: Number, required: true },
  ratio: { type: Number, default: 25 / 35 },
});
const emit = defineEmits(["confirm", "cancel"]);

const VIEW_W = 540, VIEW_H = 420;
const CROP_W = 240;
const CROP_H = Math.round(CROP_W / props.ratio); // 336px

const scale = ref(1);
const offsetX = ref(0);
const offsetY = ref(0);

const wrapRef = ref(null);

// 基础缩放基准: 填满裁剪框
const baseScale = computed(() =>
  Math.max(CROP_W / props.imageW, CROP_H / props.imageH)
);
const totalScale = computed(() => baseScale.value * scale.value);
const dispW = computed(() => props.imageW * totalScale.value);
const dispH = computed(() => props.imageH * totalScale.value);

const imgStyle = computed(() => {
  const cx = VIEW_W / 2 + offsetX.value;
  const cy = VIEW_H / 2 + offsetY.value;
  return {
    left: `${cx - dispW.value / 2}px`,
    top: `${cy - dispH.value / 2}px`,
    width: `${dispW.value}px`,
    height: `${dispH.value}px`,
  };
});

function clampOffset() {
  const maxX = (dispW.value - CROP_W) / 2;
  const maxY = (dispH.value - CROP_H) / 2;
  offsetX.value = Math.max(-maxX, Math.min(maxX, offsetX.value));
  offsetY.value = Math.max(-maxY, Math.min(maxY, offsetY.value));
}

watch([scale], clampOffset);

// 拖拽平移
let dragging = false, lastX = 0, lastY = 0;
function onPointerDown(e) {
  dragging = true;
  lastX = e.clientX; lastY = e.clientY;
  e.target.setPointerCapture?.(e.pointerId);
}
function onPointerMove(e) {
  if (!dragging) return;
  offsetX.value += e.clientX - lastX;
  offsetY.value += e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  clampOffset();
}
function onPointerUp() { dragging = false; }

// 缩放
function onWheel(e) {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
  scale.value = Math.max(0.3, Math.min(8, +(scale.value * factor).toFixed(3)));
}
function zoomBy(delta) {
  scale.value = Math.max(0.3, Math.min(8, +(scale.value + delta).toFixed(3)));
}
function resetView() {
  scale.value = 1;
  offsetX.value = 0;
  offsetY.value = 0;
}

function onKeydown(e) {
  if (e.key === "Escape") emit("cancel");
}
onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));

// 导出高分辨率裁剪结果
function confirmCrop() {
  const imgLeft = VIEW_W / 2 + offsetX.value - dispW.value / 2;
  const imgTop = VIEW_H / 2 + offsetY.value - dispH.value / 2;
  const cropLeft = (VIEW_W - CROP_W) / 2;
  const cropTop = (VIEW_H - CROP_H) / 2;

  const srcX = (cropLeft - imgLeft) / totalScale.value;
  const srcY = (cropTop - imgTop) / totalScale.value;
  const srcW = CROP_W / totalScale.value;
  const srcH = CROP_H / totalScale.value;

  const outH = Math.max(579, Math.min(2400, Math.round(srcH * (300 / 96))));
  const outW = Math.round(outH * props.ratio);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  const img = new Image();
  img.onload = () => {
    ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, outW, outH);
    canvas.toBlob((blob) => {
      if (blob) emit("confirm", URL.createObjectURL(blob));
    }, "image/png");
  };
  img.src = props.imageSrc;
}
</script>

<template>
  <div class="crop-modal-overlay" @wheel.prevent>
    <div class="crop-modal-box">
      <!-- 弹窗标题 -->
      <div class="crop-modal-head">
        <div class="head-titles">
          <h3>调整照片与裁剪区域</h3>
          <p>拖动平移位置 · 滚轮或滑块放大缩小 · 对准人像居中</p>
        </div>
        <button class="close-x-btn" @click="emit('cancel')" title="关闭 (Esc)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <!-- 视口操作区 -->
      <div
        ref="wrapRef"
        class="crop-viewport"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @wheel="onWheel"
      >
        <img :src="props.imageSrc" class="crop-target-img" :style="imgStyle" draggable="false" />

        <!-- 取景框与四角指示 -->
        <div class="crop-frame-box" :style="{
          left: `${(VIEW_W - CROP_W) / 2}px`,
          top: `${(VIEW_H - CROP_H) / 2}px`,
          width: `${CROP_W}px`,
          height: `${CROP_H}px`,
        }">
          <div class="frame-tag">1寸标准比例</div>
          <span class="corner c-tl"></span><span class="corner c-tr"></span>
          <span class="corner c-bl"></span><span class="corner c-br"></span>
        </div>
      </div>

      <!-- 缩放控制工具栏 -->
      <div class="crop-tools">
        <button class="tool-btn" title="缩小" @click="zoomBy(-0.15)">
          <svg width="14" height="14" viewBox="0 0 14 14"><line x1="2" y1="7" x2="12" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <input
          type="range" min="0.3" max="8" step="0.01"
          :value="scale" class="zoom-range"
          @input="scale = +$event.target.value"
        />
        <button class="tool-btn" title="放大" @click="zoomBy(0.15)">
          <svg width="14" height="14" viewBox="0 0 14 14"><line x1="2" y1="7" x2="12" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="7" y1="2" x2="7" y2="12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <span class="zoom-percent">{{ Math.round(scale * 100) }}%</span>
        <button class="reset-link" @click="resetView">重置</button>
      </div>

      <!-- 底部确认操作 -->
      <div class="crop-modal-foot">
        <button class="btn btn-secondary" @click="emit('cancel')">取消</button>
        <button class="btn btn-primary" @click="confirmCrop">确认应用</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.crop-modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(15, 23, 42, 0.6);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: center;
  justify-content: center;
}
.crop-modal-box {
  background: var(--c-card-bg);
  border: 1px solid var(--c-card-border);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35);
  width: 590px;
  max-width: 94vw;
}

.crop-modal-head {
  padding: 16px 22px 12px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
.head-titles h3 {
  font-size: 15px;
  font-weight: 700;
  color: var(--c-text-main);
}
.head-titles p {
  font-size: 11.5px;
  color: var(--c-text-muted);
  margin-top: 3px;
}
.close-x-btn {
  border: none;
  background: var(--c-btn-secondary-bg);
  color: var(--c-text-muted);
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.14s ease;
}
.close-x-btn:hover {
  background: var(--c-btn-secondary-hover);
  color: var(--c-text-main);
}

.crop-viewport {
  position: relative;
  width: 540px;
  height: 420px;
  margin: 0 auto;
  overflow: hidden;
  background: #0b0f19;
  cursor: grab;
  touch-action: none;
}
.crop-viewport:active {
  cursor: grabbing;
}
.crop-target-img {
  position: absolute;
  user-select: none;
  -webkit-user-drag: none;
  will-change: transform;
}

.crop-frame-box {
  position: absolute;
  box-shadow: 0 0 0 2000px rgba(11, 15, 25, 0.65);
  border: 1.5px solid rgba(255, 255, 255, 0.85);
  pointer-events: none;
}
.frame-tag {
  position: absolute;
  bottom: 8px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(15, 23, 42, 0.7);
  color: rgba(255, 255, 255, 0.85);
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 4px;
}
.corner {
  position: absolute;
  width: 14px;
  height: 14px;
  border: 2.5px solid #ffffff;
}
.c-tl { left: -2px; top: -2px; border-right: none; border-bottom: none; }
.c-tr { right: -2px; top: -2px; border-left: none; border-bottom: none; }
.c-bl { left: -2px; bottom: -2px; border-right: none; border-top: none; }
.c-br { right: -2px; bottom: -2px; border-left: none; border-top: none; }

.crop-tools {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 22px 6px;
}
.tool-btn {
  width: 28px;
  height: 28px;
  border: 1px solid var(--c-card-border);
  background: var(--c-btn-secondary-bg);
  border-radius: 7px;
  color: var(--c-text-main);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.12s;
}
.tool-btn:hover {
  border-color: var(--c-primary);
  color: var(--c-primary);
}
.zoom-range {
  flex: 1;
  accent-color: var(--c-primary);
  height: 4px;
}
.zoom-percent {
  font-size: 12px;
  font-weight: 600;
  color: var(--c-text-sub);
  min-width: 44px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.reset-link {
  border: none;
  background: transparent;
  color: var(--c-primary);
  font-size: 12px;
  font-weight: 600;
  padding: 2px 6px;
}

.crop-modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 22px 16px;
}
.btn {
  padding: 8px 20px;
  font-size: 13px;
  font-weight: 600;
  border-radius: 8px;
  border: none;
  transition: all 0.14s ease;
}
.btn-secondary {
  background: var(--c-btn-secondary-bg);
  color: var(--c-text-sub);
}
.btn-secondary:hover {
  background: var(--c-btn-secondary-hover);
}
.btn-primary {
  background: var(--c-primary);
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(59, 130, 246, 0.3);
}
.btn-primary:hover {
  background: var(--c-primary-hover);
}
</style>
