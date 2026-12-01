// 通用参数化相纸排版引擎 (layout.js)
// 支持 5寸、6寸、8寸、10寸 相纸
// 照片规格: 1寸 (25x35mm), 2寸 (35x49mm), 默认间隙 2.0mm, 打印基准 300 DPI

export const DPI = 300;
export const MM_PER_INCH = 25.4;

export function mmToPx(mm) {
  return Math.round((mm / MM_PER_INCH) * DPI);
}

// 标准相纸物理尺寸表 (宽度取长边横放, 高度取短边)
export const PAPER_SPECS = {
  "5寸": {
    key: "5寸",
    label: "5寸 (3R)",
    w: 127.0, // 5 英寸
    h: 88.9,  // 3.5 英寸
    desc: "便携照片打印机常见规格",
  },
  "6寸": {
    key: "6寸",
    label: "6寸 (4R)",
    w: 152.4, // 6 英寸
    h: 101.6, // 4 英寸
    desc: "最常见的家用相纸规格",
  },
  "8寸": {
    key: "8寸",
    label: "8寸 (6R)",
    w: 203.2, // 8 英寸
    h: 152.4, // 6 英寸
    desc: "适合多张大号排版",
  },
  "10寸": {
    key: "10寸",
    label: "10寸 (8R)",
    w: 254.0, // 10 英寸
    h: 203.2, // 8 英寸
    desc: "整版冲印大图规格",
  },
};

export const DEFAULT_PAPER = "6寸";

export const GAP = 2.0; // mm 裁剪间隙

export const SIZE_1IN = { w: 25.0, h: 35.0, label: "1寸" };
export const SIZE_2IN = { w: 35.0, h: 49.0, label: "2寸" };

/**
 * 获取指定相纸的像素尺寸
 */
export function getPaperPx(paperKey = DEFAULT_PAPER) {
  const paper = PAPER_SPECS[paperKey] || PAPER_SPECS[DEFAULT_PAPER];
  return {
    w: mmToPx(paper.w),
    h: mmToPx(paper.h),
  };
}

/**
 * 计算某种相纸每列可容纳的照片行数（垂直高度限制）
 */
export function getMaxRowsPerCol(paperH, photoH) {
  // photoH * rows + (rows - 1) * GAP <= paperH
  // rows * (photoH + GAP) <= paperH + GAP
  return Math.max(1, Math.floor((paperH + GAP) / (photoH + GAP)));
}

/**
 * 计算纯放某种照片的最大容量
 */
export function getPaperCapacity(paperKey = DEFAULT_PAPER) {
  const paper = PAPER_SPECS[paperKey] || PAPER_SPECS[DEFAULT_PAPER];

  // 1寸容量
  const rows1 = getMaxRowsPerCol(paper.h, SIZE_1IN.h);
  const cols1 = Math.floor((paper.w + GAP) / (SIZE_1IN.w + GAP));
  const max1 = rows1 * cols1;

  // 2寸容量
  const rows2 = getMaxRowsPerCol(paper.h, SIZE_2IN.h);
  const cols2 = Math.floor((paper.w + GAP) / (SIZE_2IN.w + GAP));
  const max2 = rows2 * cols2;

  return {
    max1,
    max2,
    rows1,
    cols1,
    rows2,
    cols2,
  };
}

/**
 * 根据相纸规格自动生成优质的推荐预设组合
 */
export function getRecommendedPresets(paperKey = DEFAULT_PAPER) {
  const paper = PAPER_SPECS[paperKey] || PAPER_SPECS[DEFAULT_PAPER];
  const cap = getPaperCapacity(paperKey);

  if (paperKey === "5寸") {
    // 5寸: 高88.9mm, 2寸可排1行(49mm), 1寸可排2行(35*2+2=72mm)
    return [
      { id: "p1", title: "2寸×1 + 1寸×6", c2: 1, c1: 6, desc: "推荐混排" },
      { id: "p2", title: "纯1寸 ×8", c2: 0, c1: 8, desc: "4列×2排" },
      { id: "p3", title: "纯2寸 ×3", c2: 3, c1: 0, desc: "3列×1排" },
      { id: "p4", title: "2寸×2 + 1寸×2", c2: 2, c1: 2, desc: "2大2小" },
    ];
  } else if (paperKey === "6寸") {
    // 6寸: 经典组合
    return [
      { id: "p1", title: "2寸×2 + 1寸×8", c2: 2, c1: 8, desc: "推荐 94% 利用率" },
      { id: "p2", title: "纯1寸 ×10", c2: 0, c1: 10, desc: "5列×2排" },
      { id: "p3", title: "纯2寸 ×8", c2: 8, c1: 0, desc: "4列×2排" },
      { id: "p4", title: "2寸×1 + 1寸×8", c2: 1, c1: 8, desc: "灵活搭配" },
    ];
  } else if (paperKey === "8寸") {
    // 8寸: 203.2 x 152.4mm: 2寸(49mm)可排3排(151mm极度饱满), 1寸(35mm)可排4排(146mm)
    return [
      { id: "p1", title: "2寸×3 + 1寸×20", c2: 3, c1: 20, desc: "推荐大版混排" },
      { id: "p2", title: "纯1寸 ×28", c2: 0, c1: 28, desc: "7列×4排" },
      { id: "p3", title: "纯2寸 ×15", c2: 15, c1: 0, desc: "5列×3排" },
      { id: "p4", title: "2寸×6 + 1寸×12", c2: 6, c1: 12, desc: "家庭冲印" },
    ];
  } else {
    // 10寸: 254.0 x 203.2mm: 2寸可排4排(202mm极度饱满), 1寸可排5排(183mm)
    return [
      { id: "p1", title: "2寸×8 + 1寸×30", c2: 8, c1: 30, desc: "影楼整版混排" },
      { id: "p2", title: "纯1寸 ×45", c2: 0, c1: 45, desc: "9列×5排" },
      { id: "p3", title: "纯2寸 ×24", c2: 24, c1: 0, desc: "6列×4排" },
      { id: "p4", title: "2寸×12 + 1寸×20", c2: 12, c1: 20, desc: "大容量组合" },
    ];
  }
}

/**
 * 给定 2寸数量，计算当前相纸剩余宽度还能最多放多少张 1寸
 */
export function maxFit1In(count2, paperKey = DEFAULT_PAPER) {
  const paper = PAPER_SPECS[paperKey] || PAPER_SPECS[DEFAULT_PAPER];
  const rows2 = getMaxRowsPerCol(paper.h, SIZE_2IN.h);
  const rows1 = getMaxRowsPerCol(paper.h, SIZE_1IN.h);

  const c2cols = Math.ceil(Math.max(0, count2) / rows2);
  const availW = paper.w + GAP - c2cols * (SIZE_2IN.w + GAP);
  const maxCols1 = Math.floor(availW / (SIZE_1IN.w + GAP));
  return Math.max(0, maxCols1) * rows1;
}

/**
 * 通用列模型排版算法
 * @param count2 2寸张数
 * @param count1 1寸张数
 * @param paperKey 相纸规格: "5寸" | "6寸" | "8寸" | "10寸"
 */
export function computeLayout(count2, count1, paperKey = DEFAULT_PAPER) {
  const paper = PAPER_SPECS[paperKey] || PAPER_SPECS[DEFAULT_PAPER];
  const cap = getPaperCapacity(paperKey);
  const warnings = [];
  const slots = [];

  const gapPx = mmToPx(GAP);
  const w2 = mmToPx(SIZE_2IN.w), h2 = mmToPx(SIZE_2IN.h);
  const w1 = mmToPx(SIZE_1IN.w), h1 = mmToPx(SIZE_1IN.h);

  const rows2 = cap.rows2;
  const rows1 = cap.rows1;

  const c2 = Math.max(0, Math.min(cap.max2, Math.floor(count2)));
  const c1 = Math.max(0, Math.min(cap.max1, Math.floor(count1)));

  if (c2 !== count2) warnings.push(`2寸数量超出该相纸上限，已调整为 ${c2} 张`);
  if (c1 !== count1) warnings.push(`1寸数量超出该相纸上限，已调整为 ${c1} 张`);

  const c2cols = Math.ceil(c2 / rows2);
  const c1cols = Math.ceil(c1 / rows1);
  const totalCols = c2cols + c1cols;

  const widthMm =
    c2cols * SIZE_2IN.w + c1cols * SIZE_1IN.w + Math.max(totalCols - 1, 0) * GAP;

  if (widthMm > paper.w + 0.05 && c2 + c1 > 0) {
    const fit1 = maxFit1In(c2, paperKey);
    warnings.push(
      `空间不足：当前组合需要 ${widthMm.toFixed(1)}mm 宽度，超出相纸 (${paper.w}mm)。` +
      `2寸×${c2} 时 1寸最多容纳 ${fit1} 张`
    );
  }

  if (c2 + c1 === 0) {
    warnings.push("请至少选择 1 张照片");
  }

  const paperPx = getPaperPx(paperKey);
  let startX = Math.round((paperPx.w - mmToPx(widthMm)) / 2);

  let slotIndex = 0;

  // 1. 排布 2寸列 (放置在左侧)
  for (let col = 0; col < c2cols; col++) {
    const nInCol = Math.min(rows2, c2 - col * rows2);
    const colH = nInCol * h2 + (nInCol - 1) * gapPx;
    let y = Math.round((paperPx.h - colH) / 2);

    for (let r = 0; r < nInCol; r++) {
      slots.push({
        id: slotIndex++,
        x: startX,
        y,
        w: w2,
        h: h2,
        kind: "2寸",
        colIndex: col,
        rowIndex: r,
      });
      y += h2 + gapPx;
    }
    startX += w2 + gapPx;
  }

  // 2. 排布 1寸列 (放置在右侧)
  for (let col = 0; col < c1cols; col++) {
    const nInCol = Math.min(rows1, c1 - col * rows1);
    const colH = nInCol * h1 + (nInCol - 1) * gapPx;
    let y = Math.round((paperPx.h - colH) / 2);

    for (let r = 0; r < nInCol; r++) {
      slots.push({
        id: slotIndex++,
        x: startX,
        y,
        w: w1,
        h: h1,
        kind: "1寸",
        colIndex: c2cols + col,
        rowIndex: r,
      });
      y += h1 + gapPx;
    }
    startX += w1 + gapPx;
  }

  return {
    paper,
    paperPx,
    slots,
    warnings,
    widthMm,
    usagePct: Math.min(100, Math.round((widthMm / paper.w) * 100)),
  };
}
