<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import {
  PAPER_SPECS, DEFAULT_PAPER, getPaperPx, getPaperCapacity,
  getRecommendedPresets, computeLayout, maxFit1In, DPI,
  SIZE_1IN, SIZE_2IN
} from "./layout.js";
import CropDialog from "./CropDialog.vue";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { convertFileSrc } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";

// ============================================================
// 1. 基础全局引用与状态 (提升至最前，防止时序未初始化)
// ============================================================
const canvasRef = ref(null);
const fileInputRef = ref(null);
const savedPath = ref("");
const saving = ref(false);

const currentPaper = ref(DEFAULT_PAPER);
const paperOptions = ["5寸", "6寸", "8寸", "10寸"];

const darkMode = ref(localStorage.getItem("theme") === "dark");
function setTheme(isDark) {
  darkMode.value = isDark;
  localStorage.setItem("theme", isDark ? "dark" : "light");
}
watch(darkMode, (v) => {
  document.documentElement.classList.toggle("dark", v);
  if (canvasRef.value) renderCanvas();
}, { immediate: true });

// 当前相纸容量与预设列表
const paperCap = computed(() => getPaperCapacity(currentPaper.value));
const presets = computed(() => getRecommendedPresets(currentPaper.value));

// 照片数量
const count2 = ref(2);
const count1 = ref(8);
const showLine = ref(true);

// 切换相纸时，应用该相纸的第一个推荐预设
watch(currentPaper, (newPaper) => {
  const pList = getRecommendedPresets(newPaper);
  if (pList && pList.length > 0) {
    count2.value = pList[0].c2;
    count1.value = pList[0].c1;
  }
  savedPath.value = "";
  renderCanvas();
});

// ============================================================
// 2. 多人物素材池 (Person Pool)
// ============================================================
let personIdCounter = 1;
function createPerson(name, img = null, rawSrc = "", croppedSrc = "") {
  return {
    id: `p_${personIdCounter++}`,
    name: name || `人物 ${personIdCounter - 1}`,
    img,
    rawSrc,
    croppedSrc,
  };
}

// 初始默认单人模式
const persons = ref([createPerson("人物 1")]);
const activePersonId = ref(persons.value[0].id);

// 格子槽位的人员指派映射: { [slotId]: personId }
const slotAssignments = ref({});

// 当人物列表变化时，清理失效的 slot 指派
watch(persons, (newPersons) => {
  const validIds = new Set(newPersons.map(p => p.id));
  const newMap = { ...slotAssignments.value };
  let changed = false;
  for (const [slotId, pid] of Object.entries(newMap)) {
    if (!validIds.has(pid)) {
      delete newMap[slotId];
      changed = true;
    }
  }
  if (changed) slotAssignments.value = newMap;
  renderCanvas();
}, { deep: true });

// 添加新人物
function addPerson() {
  const nextNum = persons.value.length + 1;
  const p = createPerson(`人物 ${nextNum}`);
  persons.value.push(p);
  activePersonId.value = p.id;
  // 自动触发选图
  nextTick(() => {
    fileInputRef.value?.click();
  });
}

// 删除人物 (保留至少一人)
function removePerson(index, event) {
  event?.stopPropagation();
  if (persons.value.length <= 1) return;
  const removed = persons.value.splice(index, 1)[0];
  if (activePersonId.value === removed.id) {
    activePersonId.value = persons.value[0].id;
  }
  renderCanvas();
}

// 检查是否已有至少一张可用照片
const hasAnyPhoto = computed(() => persons.value.some(p => !!p.img));

// 获取某个格子绑定的 Person 对象
function getSlotPerson(slotIndex) {
  // 如果手动指派了
  const assignedId = slotAssignments.value[slotIndex];
  if (assignedId) {
    const found = persons.value.find(p => p.id === assignedId);
    if (found) return found;
  }
  // 默认模式：按人物列表轮流分配或全给第一个有照片的人
  const available = persons.value.filter(p => !!p.img);
  if (available.length === 0) return null;
  // 轮流分配已上传的人
  return available[slotIndex % available.length];
}

// ============================================================
// 3. 照片上传与裁剪控制
// ============================================================
const cropping = ref(false);
const cropSource = ref(null); // { personId, src, w, h, name }
const dropError = ref("");
const needPhotoTip = ref(false);
const dragOver = ref(false);

function triggerUploadFor(personId) {
  activePersonId.value = personId;
  fileInputRef.value?.click();
}

function onFileChange(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    dropError.value = "请选择图片格式文件 (JPG / PNG / WebP)";
    return;
  }
  const url = URL.createObjectURL(file);
  const probe = new Image();
  probe.onload = () => {
    openCropFor(activePersonId.value, url, probe.naturalWidth, probe.naturalHeight, file.name);
  };
  probe.onerror = () => { dropError.value = "图片解析失败，请尝试其他图片"; };
  probe.src = url;
}

function openCropFor(personId, src, w, h, name) {
  cropSource.value = { personId, src, w, h, name };
  cropping.value = true;
}

function reCropPerson(p) {
  if (!p || (!p.rawSrc && !p.croppedSrc)) return;
  const src = p.rawSrc || p.croppedSrc;
  const probe = new Image();
  probe.onload = () => {
    openCropFor(p.id, src, probe.naturalWidth, probe.naturalHeight, p.name);
  };
  probe.src = src;
}

function onCropConfirm(blobUrl) {
  const pid = cropSource.value?.personId;
  const target = persons.value.find(p => p.id === pid) || persons.value[0];
  if (target) {
    target.rawSrc = cropSource.value?.src || target.rawSrc;
    target.croppedSrc = blobUrl;
    const img = new Image();
    img.onload = () => {
      target.img = img;
      savedPath.value = "";
      dropError.value = "";
      cropping.value = false;
      renderCanvas();
    };
    img.src = blobUrl;
  }
}

// 原生系统拖拽图片监听
let unlisten = null;
onMounted(async () => {
  renderCanvas();
  try {
    unlisten = await getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over") {
        dragOver.value = true;
      } else if (event.payload.type === "drop") {
        dragOver.value = false;
        const paths = event.payload.paths;
        if (paths && paths.length > 0) loadPathForActive(paths[0]);
      } else if (event.payload.type === "leave") {
        dragOver.value = false;
      }
    });
  } catch (e) {
    // 浏览器测试环境忽略
  }
});
onBeforeUnmount(() => { unlisten?.(); });

function loadPathForActive(path) {
  if (!/\.(jpe?g|png|webp|bmp|gif|tiff?)$/i.test(path)) {
    dropError.value = "请拖入图片格式文件 (JPG / PNG / WebP)";
    return;
  }
  const url = convertFileSrc(path);
  const probe = new Image();
  probe.onload = () => {
    openCropFor(activePersonId.value, url, probe.naturalWidth, probe.naturalHeight, path.split("/").pop());
  };
  probe.onerror = () => { dropError.value = "图片加载失败: " + path.split("/").pop(); };
  probe.src = url;
}

function onDrop(e) {
  e.preventDefault();
  dragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) onFileChange({ target: { files: [file] } });
}

// ============================================================
// 4. 窗口拖拽处理
// ============================================================
function onHeaderMouseDown(e) {
  if (e.button !== 0) return;
  if (e.target.closest("button, input, select, textarea, a, label, .no-drag")) return;
  try {
    getCurrentWindow().startDragging();
  } catch (err) {}
}

// ============================================================
// 5. 排版计算与联动
// ============================================================
const layout = computed(() => computeLayout(count2.value, count1.value, currentPaper.value));
const fit1 = computed(() => maxFit1In(count2.value, currentPaper.value));
const currentPaperSpec = computed(() => PAPER_SPECS[currentPaper.value]);

const overflow = computed(
  () => layout.value.widthMm > currentPaperSpec.value.w + 0.05 && (count2.value + count1.value > 0)
);
const remain1 = computed(() => Math.max(0, fit1.value - count1.value));
const usagePct = computed(() => layout.value.usagePct);
const stat2 = computed(() => layout.value.slots.filter(s => s.kind === "2寸").length);
const stat1 = computed(() => layout.value.slots.filter(s => s.kind === "1寸").length);

function changeCount2(delta) {
  count2.value = Math.max(0, Math.min(paperCap.value.max2, count2.value + delta));
}
function changeCount1(delta) {
  count1.value = Math.max(0, Math.min(paperCap.value.max1, count1.value + delta));
}
function autoFill() {
  count1.value = fit1.value;
}

function applyPreset(pr) {
  count2.value = pr.c2;
  count1.value = pr.c1;
}

// ============================================================
// 6. 格子快速指派人物交互菜单
// ============================================================
const activeSlotMenu = ref(null); // { slotIndex, x, y }

function onSlotClick(slot, event) {
  event.stopPropagation();
  if (persons.value.length <= 1) return; // 单人模式无需选择
  const rect = event.currentTarget.getBoundingClientRect();
  activeSlotMenu.value = {
    slotIndex: slot.id,
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  };
}

function assignPersonToSlot(slotIndex, personId) {
  slotAssignments.value = {
    ...slotAssignments.value,
    [slotIndex]: personId,
  };
  activeSlotMenu.value = null;
  renderCanvas();
}

function closeSlotMenu() {
  activeSlotMenu.value = null;
}

// ============================================================
// 7. Canvas 渲染与 300 DPI 导出
// ============================================================
function drawCoverSlot(ctx, img, slot) {
  const targetRatio = slot.w / slot.h;
  const w = img.naturalWidth, h = img.naturalHeight;
  let sw, sh, sx, sy;
  if (w / h > targetRatio) {
    sh = h; sw = Math.round(h * targetRatio);
    sx = Math.round((w - sw) / 2); sy = 0;
  } else {
    sw = w; sh = Math.round(w / targetRatio);
    sx = 0; sy = Math.round((h - sh) / 2);
  }
  ctx.drawImage(img, sx, sy, sw, sh, slot.x, slot.y, slot.w, slot.h);
}

function renderCanvas() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const paperPx = layout.value.paperPx;
  canvas.width = paperPx.w;
  canvas.height = paperPx.h;
  const ctx = canvas.getContext("2d");

  // 纯白相纸底色
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, paperPx.w, paperPx.h);

  const isDark = darkMode.value;
  const phBg = isDark ? "#242a38" : "#f1f3f7";
  const phBorder = isDark ? "#384156" : "#e2e6ee";
  const phText1 = isDark ? "#a2adbe" : "#64748b";
  const phText2 = isDark ? "#627085" : "#94a3b8";

  for (const slot of layout.value.slots) {
    const slotPerson = getSlotPerson(slot.id);

    if (slotPerson && slotPerson.img) {
      drawCoverSlot(ctx, slotPerson.img, slot);
    } else {
      // 空白占位格
      ctx.fillStyle = phBg;
      ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
      ctx.strokeStyle = phBorder;
      ctx.lineWidth = 1;
      ctx.strokeRect(slot.x, slot.y, slot.w, slot.h);

      ctx.fillStyle = phText1;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = "bold 24px system-ui, -apple-system, sans-serif";
      const label = slotPerson ? slotPerson.name : `${slot.kind}照片`;
      ctx.fillText(label, slot.x + slot.w / 2, slot.y + slot.h / 2 - 14);

      ctx.fillStyle = phText2;
      ctx.font = "19px system-ui, -apple-system, sans-serif";
      ctx.fillText(
        `${slot.kind === "2寸" ? "35 × 49" : "25 × 35"} mm`,
        slot.x + slot.w / 2, slot.y + slot.h / 2 + 18
      );
    }

    // 裁剪线
    if (showLine.value) {
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(slot.x - 1, slot.y - 1, slot.w + 2, slot.h + 2);
    }
  }
}

watch(layout, () => { savedPath.value = ""; renderCanvas(); });
watch(showLine, () => { savedPath.value = ""; renderCanvas(); });

// 保存相片
async function savePng() {
  if (!hasAnyPhoto.value) {
    needPhotoTip.value = true;
    setTimeout(() => { needPhotoTip.value = false; }, 2400);
    return;
  }
  const canvas = canvasRef.value;
  if (!canvas || saving.value) return;

  const paperName = currentPaper.value;
  const outName = `${paperName}相纸_平铺打印.png`;
  saving.value = true;
  try {
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    const buf = new Uint8Array(await blob.arrayBuffer());
    const withDpi = injectDpi(buf);

    let target = null;
    try {
      target = await saveDialog({
        defaultPath: outName,
        filters: [{ name: "PNG 照片", extensions: ["png"] }],
      });
    } catch (e) {}

    if (target) {
      await writeFile(target, withDpi);
      savedPath.value = target;
    } else if (target !== null) {
      return;
    } else {
      const url = URL.createObjectURL(new Blob([withDpi], { type: "image/png" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = outName;
      a.click();
      URL.revokeObjectURL(url);
      savedPath.value = outName;
    }
  } finally {
    saving.value = false;
  }
}

function injectDpi(buf) {
  const ppm = Math.round(DPI / 0.0254);
  const chunk = new DataView(new ArrayBuffer(21));
  chunk.setUint32(0, 9);
  chunk.setUint32(4, 0x70485973); // pHYs
  chunk.setUint32(8, ppm);
  chunk.setUint32(12, ppm);
  chunk.setUint8(16, 1);
  chunk.setUint32(17, crc32(new Uint8Array(chunk.buffer, 4, 13)));
  const out = new Uint8Array(buf.length + 21);
  out.set(buf.subarray(0, 33), 0);
  out.set(new Uint8Array(chunk.buffer), 33);
  out.set(buf.subarray(33), 54);
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
</script>

<template>
  <div class="app-root" :class="{ dark: darkMode }" @click="closeSlotMenu">
    <!-- 沉浸式一体化顶栏 -->
    <header class="app-header" data-tauri-drag-region @mousedown="onHeaderMouseDown">
      <!-- macOS 红绿灯预留区 -->
      <div class="traffic-pad" data-tauri-drag-region></div>

      <!-- 应用 Logo 与主标题 -->
      <div class="brand-box" data-tauri-drag-region>
        <div class="brand-icon">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <!-- 倾斜微悬浮的纯白相纸 -->
            <g transform="rotate(-3 12 12)">
              <rect x="2.5" y="4" width="19" height="15" rx="2.2" fill="#ffffff"/>
              <!-- 左侧 2寸证件照 -->
              <rect x="3.8" y="5.3" width="7" height="12.4" rx="1.2" fill="#2563eb"/>
              <circle cx="7.3" cy="8.8" r="1.6" fill="#ffffff" fill-opacity="0.95"/>
              <path d="M4.5 16.5C4.5 13.8 5.8 12 7.3 12C8.8 12 10.1 13.8 10.1 16.5H4.5Z" fill="#ffffff" fill-opacity="0.95"/>
              <!-- 右侧 1寸阵列 -->
              <rect x="12.2" y="5.3" width="4" height="5.5" rx="0.9" fill="#8b5cf6"/>
              <rect x="16.8" y="5.3" width="4" height="5.5" rx="0.9" fill="#10b981"/>
              <rect x="12.2" y="11.8" width="4" height="5.5" rx="0.9" fill="#f97316"/>
              <rect x="16.8" y="11.8" width="4" height="5.5" rx="0.9" fill="#06b6d4"/>
            </g>
          </svg>
        </div>
        <div class="brand-text" data-tauri-drag-region>
          <span class="brand-title">证件照合成制作</span>
          <span class="brand-sub">1寸2寸 · 多规格相纸排版</span>
        </div>
      </div>

      <!-- 顶栏弹性可拖拽空白 -->
      <div class="header-spring" data-tauri-drag-region></div>

      <!-- 右侧控制组：相纸胶囊 + 胶囊日夜切换 + 规格统计 -->
      <div class="header-actions no-drag">
        <!-- 胶囊式日夜切换开关 -->
        <div class="theme-pill">
          <button
            class="pill-opt"
            :class="{ active: !darkMode }"
            @click="setTheme(false)"
            title="白天模式"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <circle cx="12" cy="12" r="4"/>
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>
            </svg>
            <span>白天</span>
          </button>
          <button
            class="pill-opt"
            :class="{ active: darkMode }"
            @click="setTheme(true)"
            title="夜间模式"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
            </svg>
            <span>夜间</span>
          </button>
        </div>

        <!-- 统计胶囊 -->
        <div class="stats-capsule">
          <div class="capsule-item">
            <span class="dot dot-purple"></span>
            <span class="cap-val">2寸: {{ stat2 }}张</span>
          </div>
          <span class="cap-div"></span>
          <div class="capsule-item">
            <span class="dot dot-blue"></span>
            <span class="cap-val">1寸: {{ stat1 }}张</span>
          </div>
          <span class="cap-div"></span>
          <div class="capsule-item">
            <span class="cap-rate" :class="{ 'rate-good': usagePct >= 90, 'rate-warn': overflow }">
              利用率 {{ usagePct }}%
            </span>
          </div>
        </div>
      </div>
    </header>

    <!-- 主工作区 -->
    <div class="app-body">
      <!-- 左侧卡片控制栏 -->
      <aside class="sidebar-panel">
        <!-- 卡片 0: 相纸尺寸选择胶囊 -->
        <div class="panel-card paper-select-card">
          <div class="card-header">
            <span class="card-title">相纸尺寸</span>
            <span class="card-sub-info">{{ currentPaperSpec.w }} × {{ currentPaperSpec.h }} mm</span>
          </div>
          <div class="paper-pill-grid">
            <button
              v-for="p in paperOptions"
              :key="p"
              class="paper-pill-btn"
              :class="{ active: currentPaper === p }"
              @click="currentPaper = p"
            >
              <span class="pill-name">{{ p }}</span>
              <span class="pill-tag">{{ PAPER_SPECS[p].label.split('(')[1]?.replace(')', '') }}</span>
            </button>
          </div>
          <div class="paper-desc-hint">
            <span>{{ currentPaperSpec.desc }}</span>
          </div>
        </div>

        <!-- 卡片 1: 人物素材管理 (多人物支持) -->
        <div class="panel-card persons-card">
          <div class="card-header">
            <div class="header-with-tag">
              <span class="card-title">人物素材</span>
              <span class="person-count-tag">{{ persons.length }} 人</span>
            </div>
            <button class="add-person-btn" @click="addPerson" title="添加新的人物照片">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              添加人物
            </button>
          </div>

          <!-- 人员横向滚动切换卡片池 -->
          <div class="persons-list">
            <div
              v-for="(p, idx) in persons"
              :key="p.id"
              class="person-chip"
              :class="{ 'is-active': activePersonId === p.id, 'has-img': !!p.img }"
              @click="activePersonId = p.id"
            >
              <div class="avatar-box" @click.stop="triggerUploadFor(p.id)">
                <img v-if="p.img" :src="p.croppedSrc || p.img.src" class="avatar-img" />
                <div v-else class="avatar-placeholder">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                </div>
              </div>
              <div class="person-details">
                <input
                  v-model="p.name"
                  class="person-name-input"
                  placeholder="姓名/备注"
                  @click.stop
                />
                <div class="person-action-row">
                  <button v-if="p.img" class="p-action-btn" @click.stop="reCropPerson(p)">裁剪</button>
                  <button v-else class="p-action-btn upload" @click.stop="triggerUploadFor(p.id)">传图</button>
                  <button
                    v-if="persons.length > 1"
                    class="p-action-btn del"
                    @click.stop="removePerson(idx, $event)"
                    title="删除该人物"
                  >×</button>
                </div>
              </div>
            </div>
          </div>

          <!-- 拖拽提示区 -->
          <div
            class="person-drop-zone"
            :class="{ 'is-over': dragOver, 'shake-tip': needPhotoTip }"
            @dragover.prevent="dragOver = true"
            @dragleave="dragOver = false"
            @drop="onDrop"
            @click="triggerUploadFor(activePersonId)"
          >
            <div class="pdrop-text">
              点击上传为【{{ persons.find(p => p.id === activePersonId)?.name }}】选图
            </div>
            <div class="pdrop-hint">或直接拖拽图片到此</div>
          </div>
          <div v-if="needPhotoTip" class="tip-banner error-banner">请至少为一位人物上传照片后再导出</div>
          <div v-else-if="dropError" class="tip-banner error-banner">{{ dropError }}</div>

          <input
            ref="fileInputRef"
            type="file"
            accept="image/*"
            style="display: none"
            @change="onFileChange"
          />
        </div>

        <!-- 卡片 2: 常用排版规格 -->
        <div class="panel-card">
          <div class="card-header">
            <span class="card-title">排版预设</span>
            <span class="card-badge">{{ currentPaper }}</span>
          </div>
          <div class="preset-grid">
            <button
              v-for="pr in presets"
              :key="pr.id"
              class="preset-item"
              :class="{ active: count2 === pr.c2 && count1 === pr.c1 }"
              @click="applyPreset(pr)"
            >
              <div class="preset-title">{{ pr.title }}</div>
              <div class="preset-sub">{{ pr.desc }}</div>
            </button>
          </div>
        </div>

        <!-- 卡片 3: 照片数量与空间利用率 -->
        <div class="panel-card">
          <div class="card-header">
            <span class="card-title">照片数量</span>
          </div>
          <!-- 2寸步进 -->
          <div class="stepper-row">
            <div class="stepper-info">
              <span class="dot dot-purple"></span>
              <span class="item-name">2寸照片</span>
              <span class="item-spec">35×49 mm</span>
            </div>
            <div class="stepper-box">
              <button class="step-btn" :disabled="count2 <= 0" @click="changeCount2(-1)">−</button>
              <span class="step-val">{{ count2 }}</span>
              <button class="step-btn" :disabled="count2 >= paperCap.max2" @click="changeCount2(1)">+</button>
            </div>
          </div>
          <!-- 1寸步进 -->
          <div class="stepper-row">
            <div class="stepper-info">
              <span class="dot dot-blue"></span>
              <span class="item-name">1寸照片</span>
              <span class="item-spec">25×35 mm</span>
            </div>
            <div class="stepper-box">
              <button class="step-btn" :disabled="count1 <= 0" @click="changeCount1(-1)">−</button>
              <span class="step-val">{{ count1 }}</span>
              <button class="step-btn" :disabled="count1 >= paperCap.max1" @click="changeCount1(1)">+</button>
            </div>
          </div>

          <!-- 容量进度条 -->
          <div class="capacity-section">
            <div class="cap-bar-track">
              <div
                class="cap-bar-fill"
                :class="{ 'is-overflow': overflow, 'is-full': usagePct >= 90 && !overflow }"
                :style="{ width: Math.min(100, usagePct) + '%' }"
              ></div>
            </div>
            <div v-if="overflow" class="cap-desc desc-warn">
              <span>超出宽度！2寸×{{ count2 }} 时最多放 1寸×{{ fit1 }}</span>
              <button class="mini-pill-btn" @click="autoFill">自动对齐</button>
            </div>
            <div v-else class="cap-desc">
              <span v-if="remain1 > 0">剩余还可放 1寸×{{ remain1 }} 张</span>
              <span v-else>空间已充分利用 ✓</span>
              <button v-if="remain1 > 0 && layout.slots.length > 0" class="mini-pill-btn" @click="autoFill">一键铺满</button>
            </div>
          </div>
        </div>

        <!-- 卡片 4: 排版选项 -->
        <div class="panel-card">
          <div class="card-header">
            <span class="card-title">排版选项</span>
          </div>
          <label class="option-toggle" @click.prevent="showLine = !showLine">
            <div class="toggle-label-wrap">
              <div class="toggle-name">绘制裁剪辅助线</div>
              <div class="toggle-hint">照片四周细线，方便剪刀剪开</div>
            </div>
            <div class="switch-pill" :class="{ active: showLine }">
              <span class="switch-handle"></span>
            </div>
          </label>
        </div>

        <!-- 卡片 5: 保存操作 -->
        <div class="panel-card action-card">
          <button class="primary-save-btn" :disabled="saving" @click="savePng">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            <span>{{ saving ? '正在生成...' : '保存 ' + currentPaper + '照片（300 DPI）' }}</span>
          </button>
          <div v-if="savedPath" class="save-success-tip">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
            <span>已保存至: {{ savedPath }}</span>
          </div>
        </div>
      </aside>

      <!-- 右侧主预览视窗 -->
      <section class="preview-stage">
        <!-- 视窗顶部面包屑信息条 -->
        <div class="stage-toolbar">
          <div class="toolbar-left">
            <span class="tb-title">{{ currentPaper }}相纸预览</span>
            <span class="tb-sep">/</span>
            <span class="tb-spec">{{ currentPaperSpec.w }} × {{ currentPaperSpec.h }} mm</span>
            <span class="tb-sep">/</span>
            <span class="tb-dpi">300 DPI · {{ layout.paperPx.w }} × {{ layout.paperPx.h }} px</span>
          </div>
          <div class="toolbar-right">
            <span v-if="persons.length > 1" class="tb-multi-hint">💡 点击相片格可单独切换人物</span>
            <span class="tb-stat-pill">已排版 {{ layout.slots.length }} 张</span>
            <span v-if="overflow" class="tb-overflow-tag">⚠ 宽度超出</span>
          </div>
        </div>

        <!-- 相纸画布承载区 (自适应缩放) -->
        <div class="canvas-viewport">
          <div class="paper-container" :class="{ 'paper-warn': overflow }">
            <canvas ref="canvasRef"></canvas>

            <!-- 覆盖层交互交互槽位 (支持点击独立切换人物) -->
            <div v-if="persons.length > 1" class="slots-interactive-layer">
              <div
                v-for="slot in layout.slots"
                :key="slot.id"
                class="slot-interactive-box"
                :style="{
                  left: `${(slot.x / layout.paperPx.w) * 100}%`,
                  top: `${(slot.y / layout.paperPx.h) * 100}%`,
                  width: `${(slot.w / layout.paperPx.w) * 100}%`,
                  height: `${(slot.h / layout.paperPx.h) * 100}%`,
                }"
                @click="onSlotClick(slot, $event)"
              >
                <span class="slot-person-tag">
                  {{ getSlotPerson(slot.id)?.name || '未选' }}
                </span>
              </div>
            </div>

            <!-- 拖拽高亮遮罩 -->
            <div v-if="dragOver" class="paper-drop-mask">
              <div class="mask-box">
                <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="3"/>
                  <circle cx="8.5" cy="8.5" r="1.5"/>
                  <polyline points="21 15 16 10 5 21"/>
                </svg>
                <div class="mask-text">松开放入【{{ persons.find(p => p.id === activePersonId)?.name }}】照片</div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- 多人模式: 格子人物选择弹出菜单 -->
    <div
      v-if="activeSlotMenu"
      class="slot-person-menu"
      :style="{ left: `${activeSlotMenu.x}px`, top: `${activeSlotMenu.y}px` }"
      @click.stop
    >
      <div class="menu-title">指派该格人物</div>
      <div
        v-for="p in persons"
        :key="p.id"
        class="menu-item"
        :class="{ active: (slotAssignments[activeSlotMenu.slotIndex] || getSlotPerson(activeSlotMenu.slotIndex)?.id) === p.id }"
        @click="assignPersonToSlot(activeSlotMenu.slotIndex, p.id)"
      >
        <span class="menu-avatar">
          <img v-if="p.img" :src="p.croppedSrc || p.img.src" />
          <span v-else class="empty-dot"></span>
        </span>
        <span class="menu-name">{{ p.name }}</span>
      </div>
    </div>

    <!-- 裁剪微调弹窗 -->
    <CropDialog
      v-if="cropping && cropSource"
      :image-src="cropSource.src"
      :image-w="cropSource.w"
      :image-h="cropSource.h"
      :ratio="25 / 35"
      @confirm="onCropConfirm"
      @cancel="cropping = false"
    />
  </div>
</template>

<style>
/* ============================================================
   全新设计规范与设计系统变量 (严格匹配参考 UI 图 789.jpg)
   ============================================================ */

:root {
  --c-primary: #3b82f6;
  --c-primary-hover: #2563eb;
  --c-purple: #8b5cf6;
  --c-purple-sub: #f3f0ff;
  --c-blue-sub: #eff6ff;
  --c-green: #10b981;
  --c-green-sub: #ecfdf5;
  --c-red: #ef4444;
  --c-red-sub: #fef2f2;

  /* 白天模式 */
  --c-window-bg: #f3f4f8;
  --c-header-bg: #ecedf2;
  --c-sidebar-bg: #ecedf2;
  --c-canvas-area-bg: #f8f9fc;
  --c-card-bg: #ffffff;
  --c-card-border: #e3e6ed;
  --c-card-shadow: 0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 2px rgba(15, 23, 42, 0.03);

  --c-text-main: #0f172a;
  --c-text-sub: #334155;
  --c-text-muted: #828fa3;

  --c-border: #dfe3ea;
  --c-divider: #e8ecf2;

  --c-btn-secondary-bg: #f3f5f9;
  --c-btn-secondary-hover: #e5e9f2;

  --c-pill-bg: #dedfe6;
  --c-pill-active-bg: #ffffff;
  --c-pill-active-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);

  --c-paper-shadow: 0 16px 40px rgba(15, 23, 42, 0.12), 0 4px 12px rgba(15, 23, 42, 0.04);
}

/* 夜间模式 */
html.dark, .app-root.dark {
  --c-window-bg: #181c24;
  --c-header-bg: #1e2430;
  --c-sidebar-bg: #181c24;
  --c-canvas-area-bg: #12151d;
  --c-card-bg: #222834;
  --c-card-border: #2d3545;
  --c-card-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);

  --c-text-main: #f8fafc;
  --c-text-sub: #cbd5e1;
  --c-text-muted: #79879e;

  --c-border: #29303e;
  --c-divider: #2a3242;

  --c-btn-secondary-bg: #2b3342;
  --c-btn-secondary-hover: #374154;

  --c-pill-bg: #28303e;
  --c-pill-active-bg: #3c475c;
  --c-pill-active-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);

  --c-purple-sub: #2c2547;
  --c-blue-sub: #1e2a44;
  --c-green-sub: #132a22;
  --c-red-sub: #34181b;

  --c-paper-shadow: 0 24px 56px rgba(0, 0, 0, 0.6), 0 6px 16px rgba(0, 0, 0, 0.4);
}

* { box-sizing: border-box; margin: 0; padding: 0; }
html, body, #app { width: 100%; height: 100%; overflow: hidden; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  background: var(--c-window-bg);
  color: var(--c-text-main);
  user-select: none;
  cursor: default;
  -webkit-font-smoothing: antialiased;
}

button, input, select, textarea {
  font-family: inherit;
  color: var(--c-text-main); /* 强制继承文字颜色，防止浏览器夜间模式渲染默认黑色 */
}

button, .paper-pill-btn, .preset-item, .option-toggle, .pill-opt, .person-chip, .slot-interactive-box {
  cursor: pointer;
}
button:disabled { cursor: not-allowed; }

.app-root {
  width: 100%; height: 100%; display: flex; flex-direction: column;
  background: var(--c-window-bg);
  transition: background-color 0.2s ease, color 0.2s ease;
}

/* ============================================================
   沉浸式顶栏 Header
   ============================================================ */
.app-header {
  height: 52px; flex-shrink: 0; display: flex; align-items: center;
  padding: 0 18px 0 0; background: var(--c-header-bg);
  border-bottom: 1px solid var(--c-border); cursor: grab;
}
.app-header:active { cursor: grabbing; }

.traffic-pad { width: 80px; height: 100%; flex-shrink: 0; }

.brand-box {
  display: flex; align-items: center; gap: 10px; padding-left: 2px;
  pointer-events: none;
}
.brand-icon {
  width: 32px; height: 32px; border-radius: 9px;
  background: linear-gradient(135deg, #38bdf8 0%, #2563eb 50%, #4338ca 100%);
  color: #ffffff; display: flex; align-items: center; justify-content: center;
  box-shadow: 0 3px 10px rgba(37, 99, 235, 0.38), inset 0 1px 1px rgba(255, 255, 255, 0.4);
  border: 1px solid rgba(255, 255, 255, 0.25);
}
.brand-text { display: flex; align-items: baseline; gap: 8px; }
.brand-title { font-size: 15px; font-weight: 700; color: var(--c-text-main); }
.brand-sub { font-size: 11px; font-weight: 500; color: var(--c-text-muted); }

.header-spring { flex: 1; height: 100%; }

.header-actions { display: flex; align-items: center; gap: 12px; pointer-events: auto; }

/* 胶囊日夜切换器 */
.theme-pill {
  display: flex; align-items: center; background: var(--c-pill-bg);
  padding: 3px; border-radius: 20px; gap: 2px;
}
.pill-opt {
  display: flex; align-items: center; gap: 5px; padding: 4px 11px;
  border: none; background: transparent; color: var(--c-text-muted);
  font-size: 11.5px; font-weight: 600; border-radius: 16px;
  transition: all 0.16s ease;
}
.pill-opt.active {
  background: var(--c-pill-active-bg); color: var(--c-text-main);
  box-shadow: var(--c-pill-active-shadow);
}

/* 统计胶囊 */
.stats-capsule {
  display: flex; align-items: center; gap: 10px; background: var(--c-card-bg);
  border: 1px solid var(--c-card-border); border-radius: 20px;
  padding: 5px 14px; box-shadow: var(--c-card-shadow);
}
.capsule-item { display: flex; align-items: center; gap: 6px; font-size: 11.5px; font-weight: 600; }
.dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
.dot-purple { background: var(--c-purple); }
.dot-blue { background: var(--c-primary); }

.cap-val { color: var(--c-text-sub); font-variant-numeric: tabular-nums; }
.cap-div { width: 1px; height: 14px; background: var(--c-divider); }
.cap-rate { color: var(--c-text-muted); font-variant-numeric: tabular-nums; }
.cap-rate.rate-good { color: var(--c-green); font-weight: 700; }
.cap-rate.rate-warn { color: var(--c-red); font-weight: 700; }

/* ============================================================
   主体双栏布局 Body
   ============================================================ */
.app-body { flex: 1; display: flex; min-height: 0; background: var(--c-window-bg); }

.sidebar-panel {
  width: 328px; flex-shrink: 0; padding: 14px 16px;
  display: flex; flex-direction: column; gap: 12px;
  overflow-y: auto; background: var(--c-sidebar-bg);
}
.sidebar-panel::-webkit-scrollbar { width: 5px; }
.sidebar-panel::-webkit-scrollbar-thumb { background: var(--c-border); border-radius: 3px; }

.panel-card {
  background: var(--c-card-bg); border: 1px solid var(--c-card-border);
  border-radius: 12px; padding: 13px 15px; box-shadow: var(--c-card-shadow);
  display: flex; flex-direction: column; gap: 10px;
}
.card-header { display: flex; align-items: center; justify-content: space-between; }
.card-title { font-size: 12px; font-weight: 700; color: var(--c-text-main); }
.card-sub-info { font-size: 10.5px; color: var(--c-text-muted); }
.card-badge {
  font-size: 10px; font-weight: 700; color: #ffffff;
  background: var(--c-primary); padding: 1px 6px; border-radius: 4px;
}
.header-with-tag { display: flex; align-items: center; gap: 6px; }
.person-count-tag {
  font-size: 10.5px; font-weight: 700; color: var(--c-primary);
  background: var(--c-blue-sub); padding: 1px 6px; border-radius: 4px;
}

/* 相纸切换卡片 */
.paper-pill-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  background: var(--c-btn-secondary-bg);
  padding: 3px;
  border-radius: 9px;
  border: 1px solid var(--c-card-border);
}
.paper-pill-btn {
  border: none;
  background: transparent;
  color: var(--c-text-sub);
  border-radius: 6px;
  padding: 6px 2px;
  text-align: center;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  transition: all 0.14s ease;
}
.paper-pill-btn:hover:not(.active) {
  background: var(--c-card-bg);
  color: var(--c-text-main);
}
.paper-pill-btn.active {
  background: var(--c-primary);
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(59, 130, 246, 0.35);
}
.pill-name {
  font-size: 12px;
  font-weight: 700;
  color: inherit;
}
.pill-tag {
  font-size: 9.5px;
  font-weight: 600;
  opacity: 0.65;
  color: inherit;
}
.paper-desc-hint {
  font-size: 10.5px;
  color: var(--c-text-muted);
  line-height: 1.3;
  padding: 2px 1px 0;
}

/* 多人物卡片 */
.add-person-btn {
  border: none; background: var(--c-blue-sub); color: var(--c-primary);
  font-size: 11px; font-weight: 700; border-radius: 6px; padding: 3px 8px;
  display: flex; align-items: center; gap: 3px;
  transition: all 0.14s;
}
.add-person-btn:hover { background: var(--c-primary); color: #ffffff; }

.persons-list {
  display: flex; flex-direction: column; gap: 6px; max-height: 180px;
  overflow-y: auto; padding-right: 2px;
}
.person-chip {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px;
  border-radius: 8px; border: 1px solid var(--c-card-border);
  background: var(--c-btn-secondary-bg); transition: all 0.14s ease;
}
.person-chip.is-active {
  border-color: var(--c-primary);
  box-shadow: 0 0 0 1px var(--c-primary);
  background: var(--c-card-bg);
}
.avatar-box {
  width: 32px; height: 32px; border-radius: 6px; overflow: hidden;
  background: var(--c-border); display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.avatar-img { width: 100%; height: 100%; object-fit: cover; }
.avatar-placeholder { color: var(--c-text-muted); }

.person-details { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.person-name-input {
  border: none; background: transparent; font-size: 12px; font-weight: 700;
  color: var(--c-text-main); outline: none; width: 90px;
}
.person-name-input:focus { border-bottom: 1px solid var(--c-primary); }
.person-action-row { display: flex; align-items: center; gap: 4px; }
.p-action-btn {
  border: none; background: var(--c-card-bg); font-size: 10.5px; font-weight: 600;
  color: var(--c-text-sub); padding: 2px 6px; border-radius: 4px;
}
.p-action-btn:hover { color: var(--c-primary); }
.p-action-btn.upload { color: var(--c-primary); background: var(--c-blue-sub); }
.p-action-btn.del { color: var(--c-red); font-size: 13px; padding: 0 5px; }

.person-drop-zone {
  border: 1.5px dashed var(--c-border); border-radius: 8px;
  padding: 10px; text-align: center; cursor: pointer; transition: all 0.14s;
}
.person-drop-zone:hover, .person-drop-zone.is-over {
  border-color: var(--c-primary); background: var(--c-blue-sub);
}
.pdrop-text { font-size: 11.5px; font-weight: 700; color: var(--c-text-main); }
.pdrop-hint { font-size: 10px; color: var(--c-text-muted); margin-top: 2px; }

.tip-banner {
  font-size: 11px; font-weight: 600; padding: 6px 10px; border-radius: 6px; text-align: center;
}
.error-banner { background: var(--c-red-sub); color: var(--c-red); }

/* 预设网格 */
.preset-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.preset-item {
  border: 1px solid var(--c-card-border); background: var(--c-btn-secondary-bg);
  border-radius: 9px; padding: 8px 10px; text-align: left;
  display: flex; flex-direction: column; gap: 2px; transition: all 0.14s ease;
  color: var(--c-text-main);
}
.preset-item:hover:not(.active) {
  border-color: var(--c-primary);
  background: var(--c-card-bg);
}
.preset-item.active {
  border-color: var(--c-primary); background: var(--c-blue-sub);
  box-shadow: 0 0 0 1px var(--c-primary);
}
.preset-item .preset-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--c-text-main);
}
.preset-item.active .preset-title {
  color: var(--c-primary);
}
.preset-item .preset-sub {
  font-size: 10px;
  color: var(--c-text-muted);
}
.preset-item.active .preset-sub {
  color: var(--c-primary);
  opacity: 0.85;
}

/* 照片计数器 */
.stepper-row { display: flex; align-items: center; justify-content: space-between; padding: 3px 0; }
.stepper-info { display: flex; align-items: center; gap: 7px; }
.item-name { font-size: 12.5px; font-weight: 700; color: var(--c-text-main); }
.item-spec { font-size: 10px; color: var(--c-text-muted); }

.stepper-box {
  display: flex; align-items: center; gap: 2px; background: var(--c-btn-secondary-bg);
  border: 1px solid var(--c-card-border); border-radius: 8px; padding: 2px;
}
.step-btn {
  width: 26px; height: 26px; border: none; background: var(--c-card-bg);
  color: var(--c-text-main); border-radius: 6px; font-size: 15px; font-weight: 700;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.12s ease;
}
.step-btn:hover:not(:disabled) { background: var(--c-primary); color: #ffffff; }
.step-btn:disabled { opacity: 0.3; }
.step-val {
  min-width: 32px; text-align: center; font-size: 13.5px; font-weight: 700;
  font-variant-numeric: tabular-nums; color: var(--c-text-main);
}

/* 进度条 */
.capacity-section {
  display: flex; flex-direction: column; gap: 6px; margin-top: 4px;
  padding-top: 8px; border-top: 1px solid var(--c-divider);
}
.cap-bar-track {
  width: 100%; height: 6px; background: var(--c-btn-secondary-bg);
  border-radius: 3px; overflow: hidden;
}
.cap-bar-fill {
  height: 100%; background: var(--c-primary); border-radius: 3px;
  transition: width 0.22s ease, background 0.22s ease;
}
.cap-bar-fill.is-full { background: var(--c-green); }
.cap-bar-fill.is-overflow { background: var(--c-red); }

.cap-desc {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 11px; color: var(--c-text-muted);
}
.cap-desc.desc-warn { color: var(--c-red); font-weight: 600; }
.mini-pill-btn {
  border: none; background: var(--c-primary); color: #ffffff;
  font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 12px;
}

/* 选项 */
.option-toggle { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.toggle-name { font-size: 12px; font-weight: 700; color: var(--c-text-main); }
.toggle-hint { font-size: 10.5px; color: var(--c-text-muted); margin-top: 1px; }
.switch-pill {
  width: 38px; height: 22px; border-radius: 12px; background: var(--c-pill-bg);
  position: relative; flex-shrink: 0; transition: background-color 0.18s ease;
}
.switch-pill.active { background: var(--c-primary); }
.switch-handle {
  position: absolute; top: 2px; left: 2px; width: 18px; height: 18px;
  border-radius: 50%; background: #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.25);
  transition: transform 0.18s cubic-bezier(0.4, 0, 0.2, 1);
}
.switch-pill.active .switch-handle { transform: translateX(16px); }

/* 保存操作 */
.action-card { margin-top: auto; padding: 12px 14px; }
.primary-save-btn {
  width: 100%; padding: 12px; border: none; border-radius: 10px;
  background: var(--c-primary); color: #ffffff; font-size: 13.5px;
  font-weight: 700; display: flex; align-items: center; justify-content: center;
  gap: 8px; box-shadow: 0 4px 12px rgba(59, 130, 246, 0.32);
  transition: all 0.14s ease;
}
.primary-save-btn:hover:not(:disabled) {
  background: var(--c-primary-hover); transform: translateY(-1px);
}
.primary-save-btn:disabled { opacity: 0.6; cursor: wait; }
.save-success-tip {
  font-size: 11px; font-weight: 600; color: var(--c-green);
  display: flex; align-items: center; justify-content: center;
  gap: 5px; word-break: break-all; text-align: center;
}

/* ============================================================
   右侧主预览视窗 Stage
   ============================================================ */
.preview-stage {
  flex: 1; min-width: 0; display: flex; flex-direction: column;
  background: var(--c-canvas-area-bg); border-left: 1px solid var(--c-border);
}

.stage-toolbar {
  height: 42px; flex-shrink: 0; display: flex; align-items: center;
  justify-content: space-between; padding: 0 20px;
  border-bottom: 1px solid var(--c-border); font-size: 11.5px;
}
.toolbar-left { display: flex; align-items: center; gap: 8px; }
.tb-title { font-weight: 700; color: var(--c-text-main); }
.tb-sep { color: var(--c-divider); }
.tb-spec, .tb-dpi { color: var(--c-text-muted); }
.toolbar-right { display: flex; align-items: center; gap: 8px; }
.tb-multi-hint { font-size: 10.5px; color: var(--c-text-muted); }
.tb-stat-pill {
  font-weight: 600; color: var(--c-primary); background: var(--c-blue-sub);
  padding: 2px 8px; border-radius: 10px;
}
.tb-overflow-tag {
  font-weight: 700; color: var(--c-red); background: var(--c-red-sub);
  padding: 2px 8px; border-radius: 10px;
}

.canvas-viewport {
  flex: 1; display: flex; align-items: center; justify-content: center;
  padding: 24px; min-height: 0; overflow: hidden; position: relative;
}

.paper-container {
  position: relative; background: #ffffff; padding: 10px; border-radius: 6px;
  box-shadow: var(--c-paper-shadow); max-width: 100%; max-height: 100%;
  display: flex; align-items: center; justify-content: center;
  transition: box-shadow 0.2s ease;
}
.paper-container.paper-warn {
  box-shadow: 0 0 0 2px var(--c-red), 0 16px 38px rgba(239, 68, 68, 0.2);
}
.paper-container canvas {
  display: block; max-width: 100%; max-height: calc(100vh - 150px);
  width: auto; height: auto; border-radius: 2px;
}

/* 多人模式下的可交互覆盖层 */
.slots-interactive-layer {
  position: absolute; inset: 10px; pointer-events: none;
}
.slot-interactive-box {
  position: absolute; pointer-events: auto;
  border: 1px dashed transparent;
  transition: all 0.12s;
  display: flex; align-items: flex-start; justify-content: flex-end;
  padding: 3px;
}
.slot-interactive-box:hover {
  border-color: var(--c-primary);
  background: rgba(59, 130, 246, 0.15);
}
.slot-person-tag {
  font-size: 10px; font-weight: 700; color: #ffffff;
  background: rgba(15, 23, 42, 0.72); backdrop-filter: blur(4px);
  padding: 1px 5px; border-radius: 4px; pointer-events: none;
  opacity: 0.85;
}
.slot-interactive-box:hover .slot-person-tag {
  opacity: 1; background: var(--c-primary);
}

/* 单格人物选择浮动菜单 */
.slot-person-menu {
  position: fixed; z-index: 50; transform: translate(-50%, -50%);
  background: var(--c-card-bg); border: 1px solid var(--c-card-border);
  border-radius: 10px; padding: 6px; box-shadow: 0 12px 32px rgba(0,0,0,0.22);
  min-width: 120px; display: flex; flex-direction: column; gap: 3px;
}
.menu-title {
  font-size: 10.5px; font-weight: 700; color: var(--c-text-muted);
  padding: 4px 8px 2px;
}
.menu-item {
  display: flex; align-items: center; gap: 6px; padding: 5px 8px;
  border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 600;
  color: var(--c-text-main); transition: all 0.12s;
}
.menu-item:hover { background: var(--c-btn-secondary-bg); color: var(--c-primary); }
.menu-item.active { background: var(--c-blue-sub); color: var(--c-primary); }
.menu-avatar {
  width: 18px; height: 18px; border-radius: 4px; overflow: hidden;
  background: var(--c-border); display: flex; align-items: center; justify-content: center;
}
.menu-avatar img { width: 100%; height: 100%; object-fit: cover; }
.empty-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--c-text-muted); }

/* 拖拽提示遮罩 */
.paper-drop-mask {
  position: absolute; inset: 0; background: rgba(59, 130, 246, 0.9);
  backdrop-filter: blur(4px); border-radius: 6px;
  display: flex; align-items: center; justify-content: center;
  color: #ffffff; z-index: 20;
}
.mask-box { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.mask-text { font-size: 15px; font-weight: 700; }
</style>
