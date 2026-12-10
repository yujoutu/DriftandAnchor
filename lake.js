// 湖：把雷達畫成一座「方格填色」的湖，疊在 ASCII 海洋上面。
// 這張畫布跟海洋一樣固定在畫面上、用同一組方格，所以湖的每一格都對齊背景的格線。
//   1. 紙色光暈：湖所在的地方，方格和鯨鯊都淡掉（看得出牠在那裡，但不干擾閱讀）
//   2. 水域：三層水深，一格一格填色，越靠湖心越深
//   3. 節點：每個節點佔一格，形狀代表它在哪一環（▲ Act、⬢ Understand、✱ Fit in；圖例在湖外面，見 style.css 的 .ring-legend）
//   4. 小標題：節點旁邊的一排格子
// 湖的形狀和節點資料來自 main.js（window.LAKE）；方格大小來自海洋引擎（window.ocean）。

const canvas = document.querySelector("#lake");
const ctx = canvas.getContext("2d");
const { engine } = window.ocean;
const grid = engine.renderer; // cw、ch：一格的寬和高；dpr：螢幕的像素密度
const FONT = getComputedStyle(canvas).fontFamily;

const PAPER_RGB = "247,246,243";
const INK = "#3d3d3d";
// 三層水域的顏色（半透明，底下的鯨鯊還隱約看得到）：湖心最深 → 靠岸最淺
// 改這裡的話，style.css 的 .legend-water 也要一起改
const WATER = ["rgba(72,104,134,0.5)", "rgba(104,136,170,0.34)", "rgba(120,126,138,0.2)"];

// ===== 找出現在畫面上的那張雷達 =====

function isShown(svg) {
  const style = getComputedStyle(svg);
  return style.visibility !== "hidden" && parseFloat(style.opacity) > 0.01;
}

// 回傳 { radar, cx, cy, s, rect }：湖心的畫面座標、viewBox → 畫面的縮放
function findRadar() {
  for (const radar of window.LAKE?.radars ?? []) {
    if (!isShown(radar.svg)) continue;
    const { s, map, rect } = window.viewBoxToScreen(radar.svg);
    if (rect.bottom < 0 || rect.top > innerHeight || s === 0) continue;
    const [cx, cy] = map(0, 0);
    return { radar, cx, cy, s, rect };
  }
  return null;
}

// ===== 1. 紙色光暈 =====

function drawVeil(view) {
  const shape = window.RADAR_SHAPE;
  const rx = shape.rx * view.s;
  const ry = shape.ry * view.s;
  ctx.save();
  ctx.translate(view.cx, view.cy);
  ctx.rotate(shape.tilt);
  ctx.scale(1, ry / rx);
  const R = rx * 1.3; // 比湖再大一點，邊緣才會柔和地淡出
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  grad.addColorStop(0, `rgba(${PAPER_RGB},0.86)`);
  grad.addColorStop(0.7, `rgba(${PAPER_RGB},0.8)`);
  grad.addColorStop(1, `rgba(${PAPER_RGB},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(-R, -R, R * 2, R * 2);
  ctx.restore();
}

// ===== 2. 水域 =====
// 每一格看它的中心落在第幾層水域。湖沒有移動時不用重算，所以把結果記下來

let waterKey = "";
let waterCells = [[], [], []]; // 每一層水域的格子：[col, row, col, row, ...]

function updateWater(view) {
  const { cw, ch } = grid;
  const key = [view.cx.toFixed(1), view.cy.toFixed(1), view.s.toFixed(4), cw, ch, innerWidth, innerHeight].join();
  if (key === waterKey) return;
  waterKey = key;
  waterCells = [[], [], []];

  // 只看湖的 viewBox 範圍，而且不超出畫面
  const vb = view.radar.svg.viewBox.baseVal;
  const c0 = Math.max(0, Math.floor((view.cx + vb.x * view.s) / cw));
  const c1 = Math.min(Math.ceil(innerWidth / cw), Math.ceil((view.cx + (vb.x + vb.width) * view.s) / cw));
  const r0 = Math.max(0, Math.floor((view.cy + vb.y * view.s) / ch));
  const r1 = Math.min(Math.ceil(innerHeight / ch), Math.ceil((view.cy + (vb.y + vb.height) * view.s) / ch));

  for (let r = r0; r < r1; r++) {
    for (let c = c0; c < c1; c++) {
      const depth = window.LAKE.depthAt(((c + 0.5) * cw - view.cx) / view.s, ((r + 0.5) * ch - view.cy) / view.s);
      if (depth >= 0) waterCells[depth].push(c, r);
    }
  }
}

function drawWater() {
  const { cw, ch, dpr } = grid;
  const line = 1 / dpr; // 留下格線不蓋住
  waterCells.forEach((cells, depth) => {
    ctx.fillStyle = WATER[depth];
    for (let i = 0; i < cells.length; i += 2) {
      ctx.fillRect(cells[i] * cw + line, cells[i + 1] * ch + line, cw - line, ch - line);
    }
  });
}

// ===== 3. 節點 =====

// 在 (x, y) 畫一個符號；R 是大小，ring 決定形狀
function drawGlyph(ring, x, y, R, hollow) {
  ctx.beginPath();
  if (ring === 2) {
    // ✱：三條交叉的線
    for (let k = 0; k < 3; k++) {
      const a = Math.PI / 2 + (k * Math.PI) / 3;
      ctx.moveTo(x - Math.cos(a) * R, y - Math.sin(a) * R);
      ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
    }
    ctx.lineWidth = hollow ? 1 : Math.max(1.2, R * 0.42);
    ctx.stroke();
    return;
  }
  if (ring === 0) {
    // ▲
    ctx.moveTo(x, y - R);
    ctx.lineTo(x + R * 0.95, y + R * 0.78);
    ctx.lineTo(x - R * 0.95, y + R * 0.78);
  } else {
    // ⬢
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 2 + (k * Math.PI) / 3;
      ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R);
    }
  }
  ctx.closePath();
  if (hollow) {
    ctx.lineWidth = 1.3;
    ctx.stroke();
  } else {
    ctx.fill();
  }
}

// 每個節點落在哪一格：離它最近、還沒被佔用、而且屬於它那一層水域的格子
// （湖比較小的時候，一格可能就跨過水域的邊界，或是兩個節點擠到同一格）
const NEIGHBOURS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

function placeNodes(view) {
  const { cw, ch } = grid;
  const taken = new Set();
  const depthOf = (col, row) =>
    window.LAKE.depthAt(((col + 0.5) * cw - view.cx) / view.s, ((row + 0.5) * ch - view.cy) / view.s);
  const visible = view.radar.nodes.filter((n) => n.alpha > 0.01);
  // 醒目的先選位置
  visible.sort((a, b) => b.alpha * b.size - a.alpha * a.size);
  for (const node of visible) {
    const col = Math.floor((view.cx + node.x * view.s) / cw);
    const row = Math.floor((view.cy + node.y * view.s) / ch);
    const free = NEIGHBOURS.filter(([dc, dr]) => !taken.has(`${col + dc},${row + dr}`));
    const [dc, dr] = free.find(([dc, dr]) => depthOf(col + dc, row + dr) === node.ring) ?? free[0] ?? [0, 0];
    node.col = col + dc;
    node.row = row + dr;
    taken.add(`${node.col},${node.row}`);
  }
  return visible;
}

function drawNodes(nodes) {
  const { cw, ch } = grid;
  for (const node of nodes) {
    const x = (node.col + 0.5) * cw;
    const y = (node.row + 0.5) * ch;
    ctx.fillStyle = ctx.strokeStyle = node.color;

    // 周圍一圈小符號：上下左右比較大，四個角比較小，像網點一樣往外淡出
    if (node.halo > 0.02) {
      for (const [dc, dr] of NEIGHBOURS.slice(1)) {
        const corner = dc !== 0 && dr !== 0;
        ctx.globalAlpha = node.alpha * node.halo * (corner ? 0.4 : 0.7);
        drawGlyph(node.ring, x + dc * cw, y + dr * ch, cw * (corner ? 0.2 : 0.34) * node.halo, false);
      }
    }

    ctx.globalAlpha = node.alpha;
    drawGlyph(node.ring, x, y, cw * 0.6 * node.size, node.hollow);

    // 選中的節點：外面加一個方框
    if (node.selected) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.strokeRect((node.col - 1) * cw, (node.row - 1) * ch, cw * 3, ch * 3);
    }
  }
  ctx.globalAlpha = 1;
}

// ===== 4. 小標題 =====
// 每個標題是一排格子（紙色底 + 等寬字），放在節點的右邊；
// 右邊被擋住或超出範圍，就改放左邊、上面或下面，挑擋到最少東西的位置

let tagKey = "";

function layoutTags(view, nodes) {
  const { cw, ch } = grid;
  const tagged = nodes.filter((n) => n.tagOn);
  const key = waterKey + tagged.map((n) => `${n.entry.id}@${n.col},${n.row}`).join();
  if (key === tagKey) return;
  tagKey = key;

  // 已經被佔用的格子：所有看得到的節點（醒目的連周圍一圈）
  const used = new Set();
  const mark = (c0, r0, w, h = 1) => {
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) used.add(`${c},${r}`);
  };
  for (const n of nodes) {
    if (n.tagOn) mark(n.col - 1, n.row - 1, 3, 3);
    else mark(n.col, n.row, 1);
  }
  // 標題可以用的範圍：湖的 SVG 再往外一點，不要跑到旁邊的卡片上
  const minCol = Math.ceil(Math.max(4, view.rect.left - 24) / cw);
  const maxCol = Math.floor(Math.min(innerWidth - 4, view.rect.right + 24) / cw);
  const minRow = Math.ceil(Math.max(4, view.rect.top) / ch);
  const maxRow = Math.floor(Math.min(innerHeight - 4, view.rect.bottom) / ch);

  ctx.font = tagFont();
  tagged.sort((a, b) => a.row - b.row || a.col - b.col);
  for (const node of tagged) {
    const w = Math.ceil((ctx.measureText(node.label).width + 8) / cw);
    const mid = Math.floor(w / 2);
    // [往右幾格, 往下幾格, 文字靠哪一邊]，越前面越優先
    const options = [
      [2, 0, "left"], [-1 - w, 0, "right"],
      [0, -2, "left"], [0, 2, "left"],
      [1 - w, -2, "right"], [1 - w, 2, "right"],
      [-mid, -2, "left"], [-mid, 2, "left"],
      [2, -1, "left"], [2, 1, "left"], [-1 - w, -1, "right"], [-1 - w, 1, "right"],
    ];
    let best = null;
    options.forEach(([dc, dr, align], i) => {
      const c0 = node.col + dc;
      const r = node.row + dr;
      let cost = i;
      for (let c = c0; c < c0 + w; c++) if (used.has(`${c},${r}`)) cost += 10;
      if (c0 < minCol || c0 + w > maxCol || r < minRow || r >= maxRow) cost += 1000;
      if (!best || cost < best.cost) best = { dc, dr, w, align, cost };
    });
    node.tagAt = best; // 記的是「相對於節點」的位置，節點移動時標題跟著走
    mark(node.col + best.dc, node.row + best.dr, w);
  }
}

function tagFont() {
  return `500 ${Math.max(10, Math.round(grid.ch * 0.66))}px ${FONT}`;
}

function drawTags(nodes) {
  const { cw, ch, dpr } = grid;
  const line = 1 / dpr;
  ctx.font = tagFont();
  ctx.textBaseline = "middle";
  for (const node of nodes) {
    if (node.tag < 0.02 || !node.tagAt) continue;
    const { dc, dr, w, align } = node.tagAt;
    const x = (node.col + dc) * cw;
    const y = (node.row + dr) * ch;
    ctx.globalAlpha = node.tag * Math.min(1, node.alpha * 2);
    ctx.fillStyle = `rgba(${PAPER_RGB},0.94)`;
    ctx.fillRect(x + line, y + line, w * cw - line, ch - line);
    ctx.fillStyle = INK;
    ctx.textAlign = align;
    ctx.fillText(node.label, align === "left" ? x + 4 : x + w * cw - 4, y + ch / 2 + 0.5);
  }
  ctx.globalAlpha = 1;
}

// ===== 每一格畫面 =====

let drawn = false; // 上一格有沒有畫東西（沒有就不用清）

function frame() {
  requestAnimationFrame(frame);
  if (!window.LAKE || !window.RADAR_SHAPE || grid.cols === 0) return;

  // 畫布大小跟海洋的畫布一樣
  const W = Math.round(grid.width * grid.dpr);
  const H = Math.round(grid.height * grid.dpr);
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
    waterKey = "";
  }

  const view = findRadar();

  // 同一個範圍也交給引擎，讓小魚避開
  const shape = window.RADAR_SHAPE;
  engine.world.avoid = view && {
    cx: view.cx, cy: view.cy, rx: shape.rx * view.s, ry: shape.ry * view.s, tilt: shape.tilt,
  };

  if (drawn) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawn = false;
  }
  ctx.setTransform(grid.dpr, 0, 0, grid.dpr, 0, 0);
  if (!view) return;

  drawVeil(view);
  updateWater(view);
  drawWater();
  const nodes = placeNodes(view);
  drawNodes(nodes);
  layoutTags(view, nodes);
  drawTags(nodes);
  drawn = true;
}
requestAnimationFrame(frame);
