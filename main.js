async function loadData() {
  try {
    const response = await fetch("data/entries.json");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    render(data);
  } catch (error) {
    console.error("Could not load data:", error);
    document.querySelector("main").textContent =
      "Sorry, the data could not be loaded.";
  }
}

function render(data) {
  gsap.registerPlugin(ScrollTrigger);

  // 時間軸：先把六個階段走一遍
  drawIntro(data);
  drawTimeline(data);

  // 捲動敘事用的湖：一開始所有節點都隱藏，捲到哪一段才亮起來
  const storyNodes = drawRadar("#story-radar", data);
  drawStory(data, storyNodes);

  // 自由探索用的湖：可以點擊、可以篩選
  const nodes = drawRadar("#radar", data, { topicLabels: true });
  drawLegends(data);
  makeInteractive(nodes, data);
  drawStatusFilter(data);
  setupPopup();

  // 從捲動敘事接到探索區：湖放大到滿版，再出現標題和篩選
  drawExploreIntro(data);

  drawList(data);
}

// ===== 階段配色 =====
// 設計系統：stage 1 淺灰 → stage 6 深紫
const STAGE_COLORS = ["#e0e0e0", "#c7c5de", "#acaad1", "#8783b6", "#635ca0", "#524f78"];
const TEXT_DARK = "#1f1f1f";
const PAPER = "#f7f6f3"; // 紙張色，跟 CSS 的 --paper 一樣

// 點的顏色分工（跟 CSS 的 --ink / --journey-* 一樣）
// 墨灰 = 環境裡的資訊；紫色 = 你的旅程
const INK = "#3d3d3d";
const JOURNEY_NOW = "#635ca0"; // 你現在所在的階段
const JOURNEY_PAST = "#acaad1"; // 你走過的階段
const JOURNEY_DEEP = "#524f78"; // 主角、選中的點
const TEXT_LIGHT = "#ffffff";

// WCAG 相對亮度
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

// 對比度
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// 白字對比度達到 4.5（WCAG AA）就用白字，否則用深灰字
// 結果：stage 1–4 深灰字，stage 5–6 白字
function stageTheme(stageId) {
  const bg = STAGE_COLORS[stageId - 1];
  const fg = contrast(bg, TEXT_LIGHT) >= 4.5 ? TEXT_LIGHT : TEXT_DARK;
  return { bg, fg };
}

function applyStageTheme(element, stageId) {
  const { bg, fg } = stageTheme(stageId);
  element.style.background = bg;
  element.style.color = fg;
}

// 手機（直的畫面）用一座比較圓的湖，才不會只剩窄窄一條；載入時決定，之後不會跟著視窗大小改變
const NARROW = window.matchMedia("(max-width: 720px)").matches;

// 湖的尺寸設定（桌機的 viewBox 是橫的，因為整座湖是一個斜躺的橢圓）
const VIEW_W = NARROW ? 560 : 900;
const VIEW_H = NARROW ? 600 : 520;
// 每一環的邊界半徑：Act 0–100、Understand 100–180、Fit in 180–250
// 最內圈比較寬，因為它的周長最短，節點最容易擠在一起
const RING_EDGES = [0, 100, 180, 250];

// 湖的透視：先把圓壓扁成橢圓，再整體轉一個角度，最後放大
const ORBIT_SQUASH = NARROW ? 1 : 0.52; // 垂直方向壓扁的比例（越小湖越寬扁）
const ORBIT_TILT = (-10 * Math.PI) / 180; // 往右上斜
const ORBIT_SCALE = 1.6;

// 最後一步：把整座湖置中、放大到剛好填滿 viewBox（數值在湖的形狀決定之後才算，見 fitLake）
const LAKE_FIT = { scale: 1, dx: 0, dy: 0 };

// 壓扁 + 旋轉 + 放大（還沒置中）
function tilt(x, y) {
  const ys = y * ORBIT_SQUASH;
  return [
    ORBIT_SCALE * (x * Math.cos(ORBIT_TILT) - ys * Math.sin(ORBIT_TILT)),
    ORBIT_SCALE * (x * Math.sin(ORBIT_TILT) + ys * Math.cos(ORBIT_TILT)),
  ];
}

// 把「平面圓形座標」換算成畫面上的座標
function project(x, y) {
  const [tx, ty] = tilt(x, y);
  return [(tx - LAKE_FIT.dx) * LAKE_FIT.scale, (ty - LAKE_FIT.dy) * LAKE_FIT.scale];
}

// 極座標（角度 0 在正上方，順時針）→ 畫面座標
function polar(r, angle) {
  return project(r * Math.sin(angle), -r * Math.cos(angle));
}

// project 的反向：畫面座標 → 平面圓形座標
function unproject(X, Y) {
  const x0 = (X / LAKE_FIT.scale + LAKE_FIT.dx) / ORBIT_SCALE;
  const y0 = (Y / LAKE_FIT.scale + LAKE_FIT.dy) / ORBIT_SCALE;
  const cos = Math.cos(ORBIT_TILT);
  const sin = Math.sin(ORBIT_TILT);
  return [x0 * cos + y0 * sin, (-x0 * sin + y0 * cos) / ORBIT_SQUASH];
}

// 可重現的亂數：同一個種子每次都得到同一串數字，
// 所以兩張雷達、每次重新整理，點和軌道的位置都一樣
function seededRandom(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) {
    h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  }
  return function () {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ===== 湖 =====
// 雷達畫成一座湖：三層水域，一層包著一層，邊緣平滑但不規則。
// 三個環 = 三層水域（Act 在湖心 → Understand → Fit in 靠岸），只用顏色暗示，不另外寫字。
// 這裡只負責「形狀」；實際著色是 lake.js 一格一格填在背景的方格上。
//
// 每條水域邊界的半徑會隨角度起伏，像真的湖岸：
// - 一組「共用」的大起伏（湖床的形狀）：三條邊界都跟著它走，所以可以起伏很大也不會交叉
// - 每條邊界再加一點「自己的」小變化：形狀不會只是同一個圖案放大縮小，湖心也會偏向一邊
// 想換一座湖：改 seededRandom("lake") 裡的字；想要湖岸更曲折或更圓滑：調這兩組幅度
const SEABED_WAVES = [[1, 0.14], [2, 0.2], [3, 0.16], [4, 0.09], [5, 0.05]]; // [頻率, 最大幅度]
const OWN_WAVES = [[1, 0.1], [2, 0.05], [3, 0.04]];

function makeWaves(spec, rand) {
  return spec.map(([k, max]) => ({ k, a: max * (0.6 + rand() * 0.4), phase: rand() * Math.PI * 2 }));
}
const seabed = makeWaves(SEABED_WAVES, seededRandom("lake"));
const CONTOURS = RING_EDGES.slice(1).map((R, i) => ({
  R,
  waves: makeWaves(OWN_WAVES, seededRandom(`contour-${i}`)),
}));
const waveSum = (waves, angle) => waves.reduce((sum, w) => sum + w.a * Math.sin(w.k * angle + w.phase), 0);

// 起伏放大後最外圈會超出原本的大小；等比例縮回來，讓最外圈最遠約 1.05 倍，才不會超出畫面
const CONTOUR_FIT = (RING_EDGES[3] * 1.05) /
  d3.max(d3.range(720), (s) => {
    const a = (s / 720) * Math.PI * 2;
    return RING_EDGES[3] * (1 + waveSum(seabed, a) + waveSum(CONTOURS[2].waves, a));
  });

// 第 i 條等深線（第 i 環的外緣）在某個角度的半徑
function contourRadius(i, angle) {
  return CONTOURS[i].R * CONTOUR_FIT * (1 + waveSum(seabed, angle) + waveSum(CONTOURS[i].waves, angle));
}

// 第 i 環的內緣（最內環的內緣是中心）
function ringInner(i, angle) {
  return i === 0 ? 0 : contourRadius(i - 1, angle);
}

// 畫面上某一點（viewBox 座標）落在第幾層水域：0 = 湖心、1、2 = 靠岸；-1 = 岸上
function depthAt(X, Y) {
  const [x, y] = unproject(X, Y);
  const r = Math.hypot(x, y);
  const angle = Math.atan2(x, -y);
  for (let i = 0; i < CONTOURS.length; i++) {
    if (r <= contourRadius(i, angle)) return i;
  }
  return -1;
}

// lake.js 從這裡讀湖的形狀和每張雷達的節點
const LAKE = { depthAt, radars: [] };
window.LAKE = LAKE;

// 湖岸起伏之後，整座湖會偏向一邊、大小也不一定。
// 量出湖岸的範圍，把湖置中並放大到剛好填滿 viewBox（四周留 LAKE_MARGIN）
const LAKE_MARGIN = 24;
const shore = d3.range(360).map((s) => {
  const a = (s / 360) * Math.PI * 2;
  const r = contourRadius(2, a);
  return tilt(r * Math.sin(a), -r * Math.cos(a));
});
(function fitLake() {
  const xs = shore.map((p) => p[0]);
  const ys = shore.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  LAKE_FIT.dx = (x0 + x1) / 2;
  LAKE_FIT.dy = (y0 + y1) / 2;
  LAKE_FIT.scale = Math.min((VIEW_W - LAKE_MARGIN * 2) / (x1 - x0), (VIEW_H - LAKE_MARGIN * 2) / (y1 - y0));
})();

// 包住整座湖的橢圓（viewBox 單位）：lake.js 用它鋪紙色光暈，小魚也避開這個範圍
window.RADAR_SHAPE = (() => {
  const cos = Math.cos(-ORBIT_TILT);
  const sin = Math.sin(-ORBIT_TILT);
  // 把湖岸轉回水平，量它最遠伸到哪裡
  const flat = shore.map(([x, y]) => {
    const X = (x - LAKE_FIT.dx) * LAKE_FIT.scale;
    const Y = (y - LAKE_FIT.dy) * LAKE_FIT.scale;
    return [X * cos - Y * sin, X * sin + Y * cos];
  });
  return {
    rx: Math.max(...flat.map((p) => Math.abs(p[0]))),
    ry: Math.max(...flat.map((p) => Math.abs(p[1]))),
    tilt: ORBIT_TILT,
  };
})();

// SVG 的 viewBox 座標 → 畫面座標。
// 用 getBoundingClientRect（包含 GSAP 的放大和位移），再照 viewBox「等比例置中」換算
function viewBoxToScreen(svg) {
  const rect = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  const s = Math.min(rect.width / vb.width, rect.height / vb.height);
  const ox = rect.left + (rect.width - vb.width * s) / 2 - vb.x * s;
  const oy = rect.top + (rect.height - vb.height * s) / 2 - vb.y * s;
  return { s, map: (x, y) => [ox + x * s, oy + y * s], rect };
}

// 節點的形狀代表它在哪一環（lake.js 會照這個畫在方格裡）
const RING_GLYPHS = ["▲", "⬢", "✱"];

// 準備一張雷達：SVG 裡只放文字標籤，湖和節點交給 lake.js 畫在方格上。
// 回傳所有節點；節點的外觀（size、alpha…）之後用 gsap 改，lake.js 每一格畫面都會重讀。
// options.topicLabels：要不要顯示主題名稱（環的名稱在湖外面的圖例，見 drawLegends）
function drawRadar(selector, data, options = {}) {
  const rings = data.meta.rings;
  const topics = data.meta.topics;
  const angleStep = (2 * Math.PI) / topics.length;

  const svg = d3.select(selector)
    .attr("viewBox", [-VIEW_W / 2, -VIEW_H / 2, VIEW_W, VIEW_H]);

  // SVG 裡的字會跟著湖一起縮小；湖很小的時候（手機）把字放大回來，畫面上至少約 10px
  const box = svg.node().getBoundingClientRect();
  const shrink = Math.min(box.width / VIEW_W, box.height / VIEW_H) || 1;
  const fontSize = (px) => Math.max(px, 10 / shrink);

  if (options.topicLabels) {
    // 1. 主題名稱：沿著湖岸外側
    svg.append("g")
      .attr("class", "radar-labels")
      .selectAll("text")
      .data(topics)
      .join("text")
      .attr("x", (d, i) => polar(contourRadius(2, (i + 0.5) * angleStep) + 24, (i + 0.5) * angleStep)[0])
      .attr("y", (d, i) => polar(contourRadius(2, (i + 0.5) * angleStep) + 24, (i + 0.5) * angleStep)[1])
      .attr("text-anchor", "middle")
      .attr("dominant-baseline", "middle")
      .attr("font-size", fontSize(14))
      .attr("fill", INK)
      .text((d) => d.label.en);
  }

  // 2. 節點：每筆條目一個
  const nodes = layoutEntries(data.entries, rings, topics, angleStep).map((p) => ({
    entry: p.entry,
    x: p.x,
    y: p.y,
    ring: rings.findIndex((r) => r.id === p.entry.ring), // 決定形狀
    label: p.entry.label.en, // 節點旁邊的小標題
    // 外觀（0–1）：一開始全部隱藏
    size: 0.3, // 符號大小
    alpha: 0, // 透明度
    halo: 0, // 周圍一圈小符號（強調用）
    tag: 0, // 小標題的透明度
    tagOn: false, // 要不要幫小標題排位置
    color: INK,
    hollow: false, // 空心（還沒走到的階段）
    selected: false,
  }));

  LAKE.radars.push({ svg: svg.node(), nodes });
  return nodes;
}

// 圖例：三個環的名稱放在湖的外面（右下角），不佔湖的空間。
// 每一列 = 那層水域的顏色 + 節點的形狀 + 名稱
function drawLegends(data) {
  for (const list of document.querySelectorAll(".ring-legend")) {
    data.meta.rings.forEach((ring, i) => {
      const item = document.createElement("li");
      const water = document.createElement("span");
      water.className = `legend-water depth-${i}`;
      water.setAttribute("aria-hidden", "true");
      const glyph = document.createElement("span");
      glyph.className = "legend-glyph";
      glyph.setAttribute("aria-hidden", "true");
      glyph.textContent = RING_GLYPHS[i];
      item.append(water, glyph, ring.label.en);
      item.title = ring.legend.en; // 滑鼠停著會看到完整說明
      list.append(item);
    });
  }
}

// 讓探索區的節點可以點擊和用鍵盤操作。
// 節點本身畫在畫布上，所以在 SVG 放一個透明的圓當作點擊範圍
function makeInteractive(nodes, data) {
  // 滑鼠移上去或鍵盤移到時：節點變醒目，並顯示小標題
  const hot = (d, on) => {
    d.hot = on;
    emphasize(d);
  };

  d3.select("#radar").append("g")
    .selectAll("circle")
    .data(nodes)
    .join("circle")
    .attr("class", "dot")
    .attr("cx", (d) => d.x)
    .attr("cy", (d) => d.y)
    .attr("r", 11)
    // Tab 移到節點上，Enter 或空白鍵選取
    .attr("tabindex", 0)
    .attr("role", "button")
    .attr("aria-label", (d) => d.entry.title.en)
    .on("mouseenter focus", (event, d) => hot(d, true))
    .on("mouseleave blur", (event, d) => hot(d, false))
    .on("click", (event, d) => {
      event.stopPropagation(); // 不要被「點空白處關閉」接走
      selectEntry(d, data, event.currentTarget);
    })
    .on("keydown", (event, d) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectEntry(d, data, event.currentTarget);
      }
    });
}

// 醒目狀態：滑鼠停著、鍵盤焦點、或被選中時，節點周圍多一圈小符號並顯示小標題
function emphasize(node) {
  const on = node.hot || node.selected;
  // 選中時 pop up 裡已經有完整標題，不用再顯示小標題（也免得被 pop up 蓋住一半）
  const tag = node.hot && !node.selected;
  node.tagOn = tag;
  gsap.to(node, { halo: on ? 1 : 0, tag: tag ? 1 : 0, duration: 0.2, overwrite: "auto" });
}

// ===== 開場 =====
// 時間軸之前的一個畫面：只有幾行字。用今天的日期說「現在準備出國的人正在做什麼」，
// 讓讀的人知道自己在這個年度循環的哪裡。鯨鯊從字的下方由左游到右、游出畫面（過場）。
// 「幾月在做什麼」來自 meta.journey.calendar（以秋季入學為準的大致時程，各校不同）。

// 申請季從九月開始：九月之後在準備的人，是明年秋天入學
const CYCLE_START_MONTH = 9;

const INTRO = { progress: 0 };
const INTRO_WHALE = { size: 0.75, opacity: 1 };
const INTRO_WHALE_Y = 0.78; // 鯨鯊游在畫面的這個高度（字的下方）
const INTRO_LEAVE_AT = 0.65; // 捲到這個進度之後，鯨鯊往右游出畫面

function drawIntro(data, today = new Date()) {
  const section = document.querySelector(".intro");
  const month = today.getMonth() + 1;
  const intakeYear = today.getFullYear() + (month >= CYCLE_START_MONTH ? 1 : 0);
  const phase = data.meta.journey.calendar.find((c) => c.months.includes(month));
  const date = today.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

  // 會隨日期改變的字用 <strong> 標出來
  const fill = (selector, parts) => {
    const el = section.querySelector(selector);
    el.textContent = "";
    parts.forEach((part) => {
      if (typeof part === "string") return el.append(part);
      const strong = document.createElement("strong");
      strong.textContent = part.strong;
      el.append(strong);
    });
  };
  fill(".intro-now", [
    "It's ", { strong: date }, `. People planning to start school in the US in fall ${intakeYear} are `,
    { strong: phase.doing.en }, " right now.",
  ]);
  fill(".intro-next", [
    "Only starting to think about it? The next application cycle starts around ",
    { strong: `September ${intakeYear}` }, ".",
  ]);

  // 捲進來：鯨鯊跟著捲動從左游到右；往回捲：放牠回 landing 漫遊
  ScrollTrigger.create({
    trigger: section,
    start: "top 60%",
    end: "bottom bottom",
    onUpdate: (self) => { INTRO.progress = self.progress; },
    onEnter: () => oceanCall("follow", introGoal, INTRO_WHALE),
    onLeaveBack: () => oceanCall("release"),
  });
}

function introGoal() {
  const y = window.innerHeight * INTRO_WHALE_Y;
  if (INTRO.progress > INTRO_LEAVE_AT) return { x: window.innerWidth + 500, y, leave: true };
  return { x: window.innerWidth * (0.12 + 0.88 * (INTRO.progress / INTRO_LEAVE_AT)), y };
}

// ===== 時間軸 =====
// 在湖之前，先用一條線把六個階段走一遍。
// 線的高低 = 心情（左邊有一條「Feelings」的軸）。形狀和文字都來自資料：
// - 每個 stage 的 t（在線上的位置，0–1）、mood（0 最低、1 最高）、labelSide（站名放在點的哪一側）
// - meta.journey：axis（軸的名稱）、highlights（亮點，例如拿到 offer）、arrival（抵達）、end（終點：Future）
// 桌機是橫的（左到右）；手機是直的（上到下，心情高低變成左右）。
// 線是平滑的 SVG 曲線（形狀本身就是資訊，所以不用方格畫）；站點是小方塊，呼應背景的方格。

const TIMELINE = {
  el: null, // 畫線的範圍（.timeline-track）
  walk: 0, // 主角走到哪裡（線上的位置 t）
  leaving: false, // 走完第六站之後：主角往右游出畫面
  samples: [], // 沿著曲線取樣的點 { key, x, y, len }，用來查「位置 t 在曲線的哪裡」
  // 線上的位置 t → el 裡的座標（px）和從起點到這裡的線長
  pointAt(t) {
    const key = NARROW ? yOfT(t, this.el.clientHeight) : xOfT(t, this.el.clientWidth);
    const list = this.samples;
    if (list.length === 0) return { x: 0, y: 0, len: 0 };
    let i = d3.bisector((p) => p.key).left(list, key);
    i = Math.max(1, Math.min(list.length - 1, i));
    const [a, b] = [list[i - 1], list[i]];
    const f = Math.max(0, Math.min(1, (key - a.key) / (b.key - a.key || 1)));
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, len: a.len + (b.len - a.len) * f };
  },
};

// 位置 t、心情 mood → 畫面座標。桌機：t 是左右、mood 是上下；手機：t 是上下、mood 是左右
// 桌機的線只用上面一半多一點的高度：下面留給站名，再下面是主角游的路線
const xOfT = (t, w) => t * w;
const yOfMood = (mood, h) => (0.2 + (1 - mood) * 0.38) * h;
const yOfT = (t, h) => (0.05 + 0.98 * t) * h;
const xOfMood = (mood, w) => (0.05 + mood * 0.24) * w;

// 主角游的路線：跟心情曲線同一個形狀，但整條往下移（佔範圍高度的比例），不擋到線和文字
const WHALE_BELOW = 0.36;

// 每個階段在時間軸上佔多少捲動距離（vh）；走完六站之後再多停留一段，主角游出畫面，下一個畫面才進來
const SCROLL_PER_STATION = 45;
const SCROLL_AFTER_LAST = 70;

function drawTimeline(data) {
  const section = document.querySelector(".timeline");
  const track = section.querySelector(".timeline-track");
  const list = section.querySelector(".timeline-stations");
  const svg = d3.select(section.querySelector(".timeline-svg"));
  const axisLabel = section.querySelector(".timeline-axis");
  const axisHigh = section.querySelector(".timeline-axis-end.is-high");
  const axisLow = section.querySelector(".timeline-axis-end.is-low");
  const highlightLabel = section.querySelector(".timeline-highlight");
  const arrivalLabel = section.querySelector(".timeline-arrival");
  const futureLabel = section.querySelector(".timeline-future");
  const caption = section.querySelector(".timeline-caption");
  const { axis, highlights, arrival, end } = data.meta.journey;
  const stages = data.stages;
  const n = stages.length;
  TIMELINE.el = track;

  // 曲線經過的點，照 t 排好：六個站 + 亮點 + 抵達 + 終點
  const curvePoints = [...stages, ...highlights, arrival, end].sort((a, b) => a.t - b.t);

  // 小工具：做一個有文字的元素
  const element = (tag, text, className) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    return el;
  };

  // 站名和說明（說明裡的換行照資料寫的顯示）
  const items = stages.map((stage) => {
    const item = document.createElement("li");
    item.className = `side-${stage.labelSide}`;
    item.append(
      element("span", String(stage.id).padStart(2, "0"), "detail-meta"),
      element("h3", stage.title.en),
      element("p", stage.narrative.en),
    );
    list.append(item);
    return item;
  });
  // 手機的軸是橫的、很短，兩端的字寫不下，改寫在軸名後面
  axisLabel.textContent = NARROW ? `${axis.en}: ${axis.low.en} → ${axis.high.en}` : axis.en;
  axisHigh.textContent = axis.high.en;
  axisLow.textContent = axis.low.en;
  highlightLabel.append(element("strong", highlights[0].label.en), element("span", highlights[0].note.en));
  arrivalLabel.textContent = arrival.label.en;
  futureLabel.append(element("h3", end.label.en), element("p", end.note.en));

  // SVG 的內容：心情軸、整條線（淡）、走過的線（紫）、終點的箭頭、抵達的小箭頭、亮點、站點
  const axisLine = svg.append("path").attr("class", "tl-axis");
  const fullPath = svg.append("path").attr("class", "tl-line");
  const walkedPath = svg.append("path").attr("class", "tl-line tl-walked");
  const arrow = svg.append("path").attr("class", "tl-arrow");
  const arrivalArrow = svg.append("path").attr("class", "tl-arrival");
  const spark = svg.append("text").attr("class", "tl-spark").text("✱");
  const marks = svg.append("g").selectAll("rect").data(stages).join("rect").attr("class", "tl-station");

  let totalLength = 0;

  // 依照現在的大小畫線、放文字（視窗大小改變時重畫）
  function layout() {
    const w = track.clientWidth;
    const h = track.clientHeight;
    if (w === 0 || h === 0) return;
    svg.attr("viewBox", [0, 0, w, h]);
    const place = (el, x, y) => Object.assign(el.style, { left: `${x}px`, top: `${y}px` });

    const px = (p) => (NARROW ? [xOfMood(p.mood, w), yOfT(p.t, h)] : [xOfT(p.t, w), yOfMood(p.mood, h)]);
    // 單調曲線：最高和最低點剛好落在資料給的點上，不會多出奇怪的起伏
    const d = d3.line().curve(NARROW ? d3.curveMonotoneY : d3.curveMonotoneX)(curvePoints.map(px));
    fullPath.attr("d", d);
    walkedPath.attr("d", d);

    // 沿著曲線取樣，之後就能查「位置 t 在曲線的哪裡、線走了多長」
    const node = fullPath.node();
    totalLength = node.getTotalLength();
    TIMELINE.samples = d3.range(401).map((i) => {
      const len = (i / 400) * totalLength;
      const { x, y } = node.getPointAtLength(len);
      return { key: NARROW ? y : x, x, y, len };
    });

    // 心情軸：桌機在左邊，由下往上的箭頭；手機在上面，由左往右的箭頭
    if (NARROW) {
      const [x0, x1] = [xOfMood(0, w) - 6, xOfMood(1, w) + 14];
      axisLine.attr("d", `M${x0},10 H${x1} M${x1 - 6},5 L${x1},10 L${x1 - 6},15`);
      place(axisLabel, x1 + 8, 10);
    } else {
      const [y0, y1] = [yOfMood(0, h) + 16, yOfMood(1, h) - 24];
      axisLine.attr("d", `M0,${y0} V${y1} M-5,${y1 + 6} L0,${y1} L5,${y1 + 6}`);
      place(axisLabel, -6, (y0 + y1) / 2); // 字沿著軸直著寫，放在軸的左邊，不會跟第一站的文字搶位置
      // 兩端各一個字：上面 lighter、下面 harder
      place(axisHigh, 0, y1 - 8);
      place(axisLow, 0, y0 + 8);
    }

    // 抵達：一個小箭頭指著線上那一點，上面一行小字（手機只留字）
    const at = TIMELINE.pointAt(arrival.t);
    arrivalArrow.attr("d", `M${at.x},${at.y - 34} V${at.y - 12} M${at.x - 4},${at.y - 17} L${at.x},${at.y - 11} L${at.x + 4},${at.y - 17}`);
    place(arrivalLabel, at.x, at.y);

    // 終點：箭頭 + Future
    const tip = TIMELINE.pointAt(end.t);
    const before = TIMELINE.pointAt(end.t - 0.01);
    const angle = (Math.atan2(tip.y - before.y, tip.x - before.x) * 180) / Math.PI;
    arrow.attr("d", "M-9,-6 L0,0 L-9,6").attr("transform", `translate(${tip.x},${tip.y}) rotate(${angle})`);
    place(futureLabel, tip.x, tip.y);

    // 亮點
    const peak = TIMELINE.pointAt(highlights[0].t);
    spark.attr("x", peak.x).attr("y", peak.y);
    place(highlightLabel, peak.x, peak.y);

    // 站點和站名（站名在點的哪一側由資料的 labelSide 決定，見 style.css）
    marks.each(function (stage, i) {
      const { x, y } = TIMELINE.pointAt(stage.t);
      d3.select(this).attr("x", x - 5).attr("y", y - 7).attr("width", 10).attr("height", 14);
      place(items[i], x, y);
    });
    paint();
  }

  // 走到哪裡：走過的線變紫色，到過的站亮起來，現在這一站最清楚
  let active = -1;
  let done = false;
  function paint() {
    const walked = TIMELINE.pointAt(TIMELINE.walk).len;
    walkedPath.attr("stroke-dasharray", `${walked} ${totalLength}`);
    done = TIMELINE.walk >= end.t - 0.001;
    arrow.classed("is-reached", done);
    futureLabel.classList.toggle("is-reached", done);
    const sparked = TIMELINE.walk >= highlights[0].t;
    spark.classed("is-reached", sparked);
    highlightLabel.classList.toggle("is-reached", sparked);
    arrivalLabel.classList.toggle("is-reached", TIMELINE.walk >= arrival.t);
    arrivalArrow.classed("is-reached", TIMELINE.walk >= arrival.t);
    // 手機：站和站靠得很近，說明放不下，改顯示在線下面的固定位置
    caption.textContent = done ? end.note.en.replaceAll("\n", " ") : stages[Math.max(0, active)].narrative.en;
  }

  // 捲動進度 → 走到哪裡。前段：每一站佔一樣長的捲動；後段（多停留的那段）：線繼續畫到終點的 Future
  const stationsShare = (n * SCROLL_PER_STATION) / (n * SCROLL_PER_STATION + SCROLL_AFTER_LAST);
  function update(progress) {
    const q = Math.min(1, progress / stationsShare) * (n - 1);
    const i = Math.min(n - 2, Math.floor(q));
    const after = Math.max(0, (progress - stationsShare) / (1 - stationsShare));
    TIMELINE.walk = after > 0
      ? stages[n - 1].t + (end.t - stages[n - 1].t) * Math.min(1, after * 2)
      : stages[i].t + (stages[i + 1].t - stages[i].t) * (q - i);
    TIMELINE.leaving = after > 0.05;

    const next = Math.round(q);
    if (next !== active) {
      active = next;
      items.forEach((item, k) => {
        item.classList.toggle("is-reached", k <= active);
        item.classList.toggle("is-active", k === active);
        // 螢幕閱讀器：告訴它現在在哪一站
        if (k === active) item.setAttribute("aria-current", "step");
        else item.removeAttribute("aria-current");
      });
      marks.classed("is-reached", (d, k) => k <= active).classed("is-active", (d, k) => k === active);
    }
    paint();
  }

  section.style.height = `calc(${n * SCROLL_PER_STATION + SCROLL_AFTER_LAST}vh + 100vh)`;
  layout();
  update(0);
  new ResizeObserver(layout).observe(track);

  // 時間軸捲進畫面時，鯨鯊縮小、變淡、游到線的下方；往回捲就回到開場的路線
  ScrollTrigger.create({
    trigger: section,
    start: "top 45%",
    onEnter: () => {
      oceanCall("enterFromLeft", timelineGoal); // 開場時游出右邊的話，從左邊游進來
      oceanCall("follow", timelineGoal, TIMELINE_WHALE);
    },
    onLeaveBack: () => oceanCall("follow", introGoal, INTRO_WHALE), // 往回捲：回到開場
  });

  ScrollTrigger.create({
    trigger: section,
    start: "top top",
    end: "bottom bottom",
    onUpdate: (self) => update(self.progress),
  });
}

// 時間軸上的主角：小一點、淡一點，不要搶走線和文字的注意力
const TIMELINE_WHALE = { size: 0.5, opacity: 0.4 };

// 主角的目的地：跟著「走到的地方」，但游在線的下方（同一個形狀往下移），不擋到線和文字。
// 手機的文字在線的右邊，所以不用移。
// 走完第六站之後，目的地移到畫面右邊外面（leave: true 讓牠可以游出畫面）
function timelineGoal() {
  const rect = TIMELINE.el.getBoundingClientRect();
  const { x, y } = TIMELINE.pointAt(TIMELINE.walk);
  const below = NARROW ? 0 : rect.height * WHALE_BELOW;
  const goalY = Math.min(rect.top + y + below, window.innerHeight - 70);
  if (TIMELINE.leaving) return { x: window.innerWidth + 500, y: goalY, leave: true };
  return { x: rect.left + x, y: goalY };
}

// ===== scrolling =====

// 每個階段佔多少捲動距離（vh）
const SCROLL_PER_STAGE = 70;

// 為每個階段產生一張文字卡片。卡片疊在同一個位置，
// 捲動進度決定現在顯示哪一張：舊的往上淡出，新的從下面浮上來
function drawStory(data, storyNodes) {
  const story = document.querySelector(".story");
  const container = document.querySelector(".story-steps");
  const n = data.stages.length;

  const cards = data.stages.map((stage) => {
    const count = data.entries.filter((e) => e.stage === stage.id).length;

    const card = document.createElement("article");
    card.className = "step-card";

    // 縮小版的時間軸：六個小方塊，現在這一段是實心的（取代原本的「Stage 3 of 6」）
    const strip = document.createElement("p");
    strip.className = "stage-strip";
    for (const other of data.stages) {
      const box = document.createElement("span");
      box.className = other.id < stage.id ? "is-past" : other.id === stage.id ? "is-now" : "";
      box.setAttribute("aria-hidden", "true");
      strip.append(box);
    }
    const stripText = document.createElement("span");
    stripText.className = "detail-meta";
    stripText.textContent = `Stage ${stage.id} of ${n}`;
    strip.append(stripText);

    const title = document.createElement("h3");
    title.textContent = stage.title.en;

    // 階段的心情已經在時間軸講過；這裡講「這一段會遇到什麼」，符號跟湖上的節點一樣
    const intro = document.createElement("p");
    intro.textContent = `${count} things come up here:`;
    const list = document.createElement("ul");
    list.className = "ring-counts";
    const phrases = { act: "to act on", understand: "to understand", "fit-in": "to help you fit in" };
    data.meta.rings.forEach((ring, i) => {
      const k = data.entries.filter((e) => e.stage === stage.id && e.ring === ring.id).length;
      if (k === 0) return;
      const item = document.createElement("li");
      const glyph = document.createElement("span");
      glyph.setAttribute("aria-hidden", "true");
      glyph.textContent = RING_GLYPHS[i];
      item.append(glyph, ` ${k} ${phrases[ring.id] ?? ring.label.en}`);
      list.append(item);
    });

    card.append(strip, title, intro, list);
    applyStageTheme(card, stage.id);
    container.append(card);
    return card;
  });

  // 捲動長度：每個階段一段，再加上畫面本身的 100vh
  story.style.height = `calc(${n * SCROLL_PER_STAGE}vh + 100vh)`;

  // 一開始只顯示第一張；其他的用 autoAlpha 藏起來（visibility: hidden，螢幕閱讀器也跳過）
  gsap.set(cards, { autoAlpha: 0, y: 60 });
  gsap.set(cards[0], { autoAlpha: 1, y: 0 });
  // 走過的階段只留下少數幾個節點（每一段 2 個），其他的直接消失，畫面才不會越來越亂
  for (const stage of data.stages) {
    const rand = seededRandom(`keep-${stage.id}`);
    const mine = storyNodes.filter((n) => n.entry.stage === stage.id);
    d3.shuffler(rand)(mine).slice(0, PAST_KEPT).forEach((n) => { n.keep = true; });
  }
  highlightStage(data.stages[0].id, storyNodes);

  // 主角每個 stage 要去的位置（兩張雷達的排列一樣，探索區也用這組）
  STAGE_SPOTS = stageSpots(storyNodes, data.stages);

  let current = 0;

  function show(next) {
    if (next === current) return;
    // 往下捲：舊的往上走、新的從下面來；往回捲就反過來
    const dir = next > current ? 1 : -1;
    gsap.to(cards[current], {
      autoAlpha: 0, y: -60 * dir, duration: 0.4, ease: "power2.in", overwrite: true,
    });
    gsap.fromTo(cards[next],
      { autoAlpha: 0, y: 60 * dir },
      { autoAlpha: 1, y: 0, duration: 0.5, delay: 0.2, ease: "power2.out", overwrite: true });
    current = next;
    currentStage = next; // 主角的目的地會跟著換
    highlightStage(data.stages[next].id, storyNodes);
  }

  // 故事區的上緣捲到畫面 35% 時，鯨鯊縮小、游進雷達；往回捲就放牠回 landing 漫遊
  ScrollTrigger.create({
    trigger: story,
    start: "top 35%",
    // 主角在時間軸的最後往右游出畫面了；湖出現時，牠從左邊游進來
    onEnter: () => {
      oceanCall("enterFromLeft", storyGoal);
      oceanCall("follow", storyGoal);
    },
    onLeaveBack: () => oceanCall("follow", timelineGoal, TIMELINE_WHALE), // 往回捲：回到時間軸（又往右游出去）
  });

  ScrollTrigger.create({
    trigger: story,
    start: "top top",
    end: "bottom bottom",
    onUpdate: (self) => show(Math.min(n - 1, Math.floor(self.progress * n))),
  });

  ScrollTrigger.refresh();
}

// ===== 主角（你在這裡） =====
// 主角就是 ocean.js 裡那隻 ASCII 鯨鯊本身。這裡只決定牠要游去哪裡：
// 回傳畫面座標的函式交給 window.ocean.follow()，引擎每一步都會重新讀，
// 所以雷達在捲動或放大時，目的地也會跟著移動。

let STAGE_SPOTS = []; // 每個 stage 的停留位置（viewBox 座標）
let currentStage = 0; // 捲動敘事現在在哪一段
let currentStatus = null; // 探索區選的身份

// ocean.js 是 module，會比較晚載入；還沒好的話先記下來，等它發出 "ocean-ready" 再照順序補做
// （例如在頁面中間重新整理時，捲動的觸發點會在 ocean.js 載入前就先觸發）。
// 注意：ocean.js 還沒好時，window.ocean 是 <canvas id="ocean"> 那個元素，所以要檢查 engine
const oceanWaiting = [];
function oceanCall(method, ...args) {
  if (window.ocean && window.ocean.engine) window.ocean[method](...args);
  else oceanWaiting.push([method, args]);
}
window.addEventListener("ocean-ready", () => {
  oceanWaiting.splice(0).forEach(([method, args]) => window.ocean[method](...args));
});

// viewBox 座標 → 畫面座標的目的地；radius 是繞圈的半徑（viewBox 單位，可省略）
function goalOn(selector, point, radius) {
  const svg = document.querySelector(selector);
  const { map, s } = window.viewBoxToScreen(svg);
  const [x, y] = map(point.x, point.y);
  return { x, y, radius: radius ? radius * s : undefined };
}

// 捲動敘事：游到現在這一段
const storyGoal = () => goalOn("#story-radar", STAGE_SPOTS[currentStage]);

// 探索區：選了身份就游到「你在這裡」的階段；沒選就繞著整個系統慢慢游
function exploreGoal() {
  if (currentStatus?.here) {
    const spots = currentStatus.here.map((id) => STAGE_SPOTS[id - 1]);
    return goalOn("#radar", { x: d3.mean(spots, (p) => p.x), y: d3.mean(spots, (p) => p.y) });
  }
  return goalOn("#radar", { x: 0, y: 0 }, 210);
}

// 算出每個 stage 主角要停的位置：那一段的點的中心，再往外找一塊不會蓋住點的空位
function stageSpots(points, stages) {
  const MIN_GAP = 30;
  const isFree = (x, y) => points.every((p) => Math.hypot(p.x - x, p.y - y) >= MIN_GAP);
  return stages.map((stage) => {
    const mine = points.filter((p) => p.entry.stage === stage.id);
    const cx = d3.mean(mine, (p) => p.x);
    const cy = d3.mean(mine, (p) => p.y);
    for (let r = 0; r <= 160; r += 6) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = cx + r * Math.cos(a);
        const y = cy + r * Math.sin(a) * 0.62; // 跟軌道一樣壓扁，往左右找比較自然
        if (isFree(x, y)) return { x, y };
      }
    }
    return { x: cx, y: cy };
  });
}

// 走過的每個階段留下幾個節點
const PAST_KEPT = 2;

// 亮起某一段：
// - 這一段的節點：紫色、最大、周圍一圈小符號，旁邊有小標題
// - 走過的階段：只留下少數幾個，縮小、變淡、沒有標題
// - 後面的階段：先藏起來
function highlightStage(stageId, nodes) {
  for (const node of nodes) {
    const stage = node.entry.stage;
    const now = stage === stageId;
    const look = now
      ? { size: 1, alpha: 1, halo: 1, tag: 1 }
      : stage < stageId && node.keep
        ? { size: 0.6, alpha: 0.55, halo: 0, tag: 0 }
        : { size: 0.3, alpha: 0, halo: 0, tag: 0 };
    node.color = now ? JOURNEY_NOW : JOURNEY_DEEP;
    node.tagOn = now;
    gsap.to(node, { ...look, duration: 0.5, overwrite: true });
  }
}

// ===== 點旁邊的 pop up =====

let lastDot = null; // 關閉後把鍵盤焦點還給這個點

// 選取一個節點：標出它，並在旁邊打開 pop up
function selectEntry(node, data, dotElement) {
  setSelected(node);
  lastDot = dotElement;
  showDetail(node.entry, data);
  placePopup(dotElement);
  document.querySelector("#detail .popup-close").focus();
}

// 被選中的節點（一次只有一個）
let selectedNode = null;
function setSelected(node) {
  const previous = selectedNode;
  selectedNode = node;
  if (previous) {
    previous.selected = false;
    emphasize(previous);
  }
  if (node) {
    node.selected = true;
    emphasize(node);
  }
}

// 把 pop up 放在點的旁邊：通常在右邊；點在畫面右側時改放左邊
function placePopup(dotElement) {
  const panel = document.querySelector("#detail");
  const section = document.querySelector(".explore").getBoundingClientRect();
  const dot = dotElement.getBoundingClientRect();
  const GAP = 26; // 讓出節點周圍那一圈小符號
  const MARGIN = 16;

  panel.hidden = false;
  const w = panel.offsetWidth;
  const h = panel.offsetHeight;
  const dotX = dot.left + dot.width / 2 - section.left;
  const dotY = dot.top + dot.height / 2 - section.top;

  const onRightSide = dotX > section.width * 0.6;
  let left = onRightSide
    ? dot.left - section.left - GAP - w
    : dot.right - section.left + GAP;
  // 不要超出畫面
  left = Math.max(MARGIN, Math.min(left, section.width - w - MARGIN));
  const top = Math.max(MARGIN, Math.min(dotY - h / 2, section.height - h - MARGIN));

  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.classList.toggle("from-left", onRightSide);

  // 用 opacity 而不是 autoAlpha：autoAlpha 會先設 visibility: hidden，focus() 會失敗
  gsap.fromTo(panel, { opacity: 0, scale: 0.92 }, { opacity: 1, scale: 1, duration: 0.25, ease: "back.out(1.6)" });
}

function closePopup() {
  const panel = document.querySelector("#detail");
  if (panel.hidden) return;
  panel.hidden = true;
  setSelected(null);
  if (lastDot) lastDot.focus();
  lastDot = null;
}

// 關閉方式：× 按鈕、Esc、點 pop up 以外的地方
function setupPopup() {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closePopup();
  });
  document.addEventListener("click", (event) => {
    const panel = document.querySelector("#detail");
    if (!panel.hidden && !panel.contains(event.target)) closePopup();
  });
}

// 把條目內容放進 pop up
function showDetail(entry, data) {
  const panel = document.querySelector("#detail");
  panel.replaceChildren(); // 先清空面板
  applyStageTheme(panel, entry.stage);

  // 關閉按鈕
  const close = document.createElement("button");
  close.type = "button";
  close.className = "popup-close";
  close.setAttribute("aria-label", "Close");
  close.textContent = "×";
  close.addEventListener("click", closePopup);
  panel.append(close);

  // 從 meta 查出階段、環、主題的名稱
  const stage = data.stages.find((s) => s.id === entry.stage);
  const ring = data.meta.rings.find((r) => r.id === entry.ring);
  const topic = data.meta.topics.find((t) => t.id === entry.topic);

  // 第一行：階段 · 環 · 主題
  const meta = document.createElement("p");
  meta.className = "detail-meta";
  meta.textContent =
    `Stage ${stage.id}: ${stage.title.en} · ${ring.label.en} · ${topic.label.en}`;
  panel.append(meta);

  // 標題
  const title = document.createElement("h2");
  title.id = "detail-title";
  title.textContent = entry.title.en;
  panel.append(title);

  // 摘要
  const summary = document.createElement("p");
  summary.textContent = entry.summary.en;
  panel.append(summary);

  // 展開層：只有 more 存在時才顯示
  if (entry.more && entry.more.en) {
    const details = document.createElement("details");
    const label = document.createElement("summary");
    label.textContent = "Learn more";
    const moreText = document.createElement("p");
    moreText.textContent = entry.more.en;
    details.append(label, moreText);
    panel.append(details);
  }

  // 來源：有網址才做成連結，沒有就只顯示名稱
  const source = document.createElement("p");
  source.className = "detail-meta";
  source.append("Source: ");
  if (entry.source.url) {
    const link = document.createElement("a");
    link.href = entry.source.url;
    link.textContent = entry.source.name;
    link.target = "_blank";
    link.rel = "noopener";
    source.append(link);
  } else {
    source.append(entry.source.name);
  }
  panel.append(source);
}

// 身份篩選：用 meta.statuses 產生一組選項按鈕
function drawStatusFilter(data) {
  const container = document.querySelector(".status-options");
  // 第一個選項「全部顯示」不是資料裡的身份，自己加上去
  const options = [
    { id: "all", label: { en: "Show everything" }, here: null },
    ...data.meta.statuses,
  ];

  for (const option of options) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "status";
    input.value = option.id;
    if (option.id === "all") {
      input.checked = true;
    }
    input.addEventListener("change", () => applyStatus(option, data));
    label.append(input, " ", option.label.en);
    container.append(label);
  }

  applyStatus(options[0], data);
}

// 判斷某個階段對這個身份來說是「已走過」、「現在」還是「之後」
function journeyPosition(stage, option) {
  if (!option.here) {
    return "now";
  }
  if (stage < Math.min(...option.here)) {
    return "past";
  }
  if (stage > Math.max(...option.here)) {
    return "ahead";
  }
  return "now";
}

// 套用身份：更新說明文字，並改變每個節點的樣子
function applyStatus(option, data) {
  currentStatus = option; // 主角在探索區會游到這個身份所在的階段
  const note = document.querySelector("#status-note");
  if (!option.here) {
    note.textContent = "Showing every stage of the journey.";
  } else {
    const names = option.here
      .map((id) => data.stages.find((s) => s.id === id).title.en)
      .join(" and ");
    note.textContent =
      `You are here: ${names}. Purple marks are where you are now, ` +
      `faded marks are behind you, and outlined marks are still ahead.`;
  }

  const position = (d) => journeyPosition(d.entry.stage, option);

  // 螢幕閱讀器看不到深淺，所以把狀態寫進 aria-label
  const suffix = { now: "", past: " (behind you)", ahead: " (ahead of you)" };
  d3.selectAll("#radar .dot").attr("aria-label", (d) => d.entry.title.en + suffix[position(d)]);

  // 沒選身份時全部是環境的墨灰；選了身份後：現在 = 紫色實心、走過 = 縮小變淡、之後 = 墨色空心
  const looks = {
    now: { size: 1, alpha: 1 },
    past: { size: 0.6, alpha: 0.55 },
    ahead: { size: 0.85, alpha: 0.9 },
  };
  for (const node of LAKE.radars[1].nodes) {
    const pos = position(node);
    node.hollow = Boolean(option.here) && pos === "ahead";
    // Show everything：全部用跟上面湖一樣的紫色；選了身份：還沒到的是墨色空心，現在的是紫色，走過的是深紫
    node.color = !option.here ? JOURNEY_NOW : pos === "ahead" ? INK : pos === "now" ? JOURNEY_NOW : JOURNEY_DEEP;
    gsap.to(node, { ...(option.here ? looks[pos] : { size: 0.85, alpha: 1 }), duration: 0.4, overwrite: "auto" });
    emphasize(node);
  }
}

// 算出每個點的 x、y 座標和大小
// 點仍然落在正確的「環 × 主題」扇形裡，但位置和大小帶一點隨機，像散落的星星
function layoutEntries(entries, rings, topics, angleStep) {
  const placed = [];
  const MIN_GAP = 26; // 兩顆星至少相距多少（畫面座標）

  for (const entry of entries) {
    const rand = seededRandom(entry.id);
    const ringIndex = rings.findIndex((r) => r.id === entry.ring);
    const topicIndex = topics.findIndex((t) => t.id === entry.topic);
    // 最內環的中心太擠，從 35% 開始放
    const radialMin = ringIndex === 0 ? 0.35 : 0.15;

    // 試 30 個候選位置，挑離其他星星最遠的那一個
    let best = null;
    for (let t = 0; t < 30; t++) {
      const angle = (topicIndex + 0.1 + rand() * 0.8) * angleStep;
      // 環的內外緣跟著等深線起伏，所以每個角度都要重新算
      const inner = ringInner(ringIndex, angle);
      const outer = contourRadius(ringIndex, angle);
      const r = inner + (outer - inner) * (radialMin + rand() * (0.85 - radialMin));
      const [x, y] = polar(r, angle);
      const gap = d3.min(placed, (p) => Math.hypot(p.x - x, p.y - y)) ?? Infinity;
      if (!best || gap > best.gap) best = { x, y, gap };
      if (gap > MIN_GAP * 1.6) break; // 夠寬鬆了就不用再找
    }

    placed.push({ entry, x: best.x, y: best.y });
  }
  return placed;
}

// ===== 從捲動敘事接到探索區 =====
// 探索區往上疊住捲動區的最後一個畫面。它固定（pin）在畫面上時：
// 1. 探索雷達從「捲動雷達的位置和大小」開始，等比例放大到滿版
// 2. 主題/環的名稱淡入
// 3. 標題和篩選淡入
function drawExploreIntro(data) {
  const storySvg = document.querySelector("#story-radar");
  const svg = document.querySelector("#radar");
  const section = document.querySelector(".explore");
  const head = document.querySelector(".explore-head");
  // 主題名稱和圖例：湖放大完才淡入
  const labels = [...svg.querySelectorAll(".radar-labels"), section.querySelector(".ring-legend")];

  // 算出「捲動雷達」相對於滿版雷達的位移和縮放
  // 兩張 svg 的 viewBox 一樣，所以只要對齊內容框的中心和比例
  function startTransform() {
    const a = storySvg.getBoundingClientRect();
    // 以黏住的整個畫面為基準：pin 開始時它剛好在畫面頂端
    const sticky = storySvg.closest(".story-sticky").getBoundingClientRect();
    const W = svg.clientWidth;
    const H = svg.clientHeight;
    const scaleA = Math.min(a.width / VIEW_W, a.height / VIEW_H);
    const scaleB = Math.min(W / VIEW_W, H / VIEW_H);
    // 探索區的湖四周有留白（CSS 的 inset），它的中心不在畫面正中央
    const style = getComputedStyle(svg);
    return {
      x: a.left + a.width / 2 - (parseFloat(style.left) + W / 2),
      y: a.top - sticky.top + a.height / 2 - (parseFloat(style.top) + H / 2),
      scale: scaleA / scaleB,
    };
  }

  gsap.set(svg, { autoAlpha: 0, transformOrigin: "50% 50%" });
  gsap.set(head, { autoAlpha: 0, y: 16 });
  gsap.set(labels, { opacity: 0 });

  // 換手：pin 一開始就用探索雷達取代捲動雷達
  // 主角也跟著換目的地：探索區用 exploreGoal，回到捲動敘事用 storyGoal
  const [storyRadar, exploreRadar] = LAKE.radars;
  const swap = (showExplore) => {
    if (showExplore) {
      // 兩張雷達的節點排列一樣：先讓探索區的節點長得跟捲動區最後一幕一樣，再慢慢變成探索區的樣子
      exploreRadar.nodes.forEach((node, i) => {
        const { size, alpha, halo, color } = storyRadar.nodes[i];
        gsap.killTweensOf(node);
        Object.assign(node, { size, alpha, halo, color, hollow: false, tag: 0, tagOn: false });
      });
      applyStatus(currentStatus, data);
    }
    gsap.set(svg, { autoAlpha: showExplore ? 1 : 0 });
    gsap.set(storySvg, { autoAlpha: showExplore ? 0 : 1 });
    oceanCall("follow", showExplore ? exploreGoal : storyGoal, { size: showExplore ? 0.55 : 0.5 });
    if (!showExplore) closePopup();
  };

  const tl = gsap.timeline({
    scrollTrigger: {
      trigger: section,
      start: "top top",
      end: "+=150%",
      pin: true,
      scrub: 0.6,
      invalidateOnRefresh: true,
      onEnter: () => swap(true),
      onLeaveBack: () => swap(false),
    },
  });

  // 探索區是透明的，背景的方格會透出來；捲動區最後一張卡片在一開始淡出，不會跟探索區疊在一起
  tl.to(".story-steps", { autoAlpha: 0, duration: 0.12, ease: "none" }, 0)
    .fromTo(svg,
      { x: () => startTransform().x, y: () => startTransform().y, scale: () => startTransform().scale },
      { x: 0, y: 0, scale: 1, duration: 0.6, ease: "power2.inOut" }, 0)
    .to(labels, { opacity: 1, duration: 0.15 }, 0.6)
    .to(head, { autoAlpha: 1, y: 0, duration: 0.2 }, 0.75);

  // 探索區整個捲到畫面上半部之外，才放主角自由漫遊；捲回來再游回雷達
  // （不用 pin 的結束點：在探索區裡稍微多捲一點很常見，主角不該因此突然變大）
  ScrollTrigger.create({
    trigger: ".explore-wrap",
    start: "bottom 50%",
    // 最後一個畫面：主角自由漫遊，小魚圍過來排成一隻大鯨鯊（鯤）
    onEnter: () => oceanCall("gather"),
    onLeaveBack: () => {
      oceanCall("scatter");
      oceanCall("follow", exploreGoal, { size: 0.55 });
    },
  });

  ScrollTrigger.refresh();
}

// 所有條目的標題清單：畫面上看不到，只給螢幕閱讀器（湖上的節點用看的，這裡用聽的）
function drawList(data) {
  const list = document.querySelector(".entry-list");
  for (const entry of data.entries) {
    const item = document.createElement("li");
    item.textContent = entry.title.en;
    list.append(item);
  }
}

loadData();
