// 全站共用的 ASCII 海洋：一張固定在畫面上、不會捲動的畫布
//   1. 方格、小魚、主角鯨鯊（引擎來自 ascii-sharks，MIT 授權，見 vendor/ascii-sharks/README.md）
//   2. 湖（雷達）所在的地方由 lake.js 疊上紙色光暈、水域和節點；小魚會避開那個範圍
// 捲動時這張畫布不動，只有內容往上捲，所以格線永遠對齊。
import { OceanEngine } from "./vendor/ascii-sharks/index.js";

// ===== 主角：一隻鯊魚，旁邊是很多小魚 =====
// 可選的種類：
//   whale（鯨鯊，預設）、classic（經典鯊魚）、hammerhead（雙髻鯊）、greathammer（大雙髻鯊）、
//   tiger（虎鯊）、zebra（斑馬鯊）、mako（灰鯖鮫）、thresher（長尾鯊）、nurse（鉸口鯊）
// 預設用鯨鯊：體型最大、性情溫和，現實中也不獵食小魚，適合當「探索者」
const PROTAGONIST = { kind: "whale", size: 1 };

// 不改程式也能試不同種類：網址加 ?sharks=mako
function sharksFromUrl() {
  const param = new URLSearchParams(location.search).get("sharks");
  if (!param) return null;
  return [{ kind: param.split(",")[0], size: 1 }];
}

const oceanCanvas = document.querySelector("#ocean");

const engine = new OceanEngine(oceanCanvas, sharksFromUrl() ?? [PROTAGONIST], {
  theme: "light", // 淺色紙張風格
  contain: true, // 鯊魚整隻留在畫面裡
  clearCentre: true, // landing 時鯊魚會避開中間，讓標題不被擋住
  pointer: true, // 小魚會躲滑鼠，點一下會濺起水花
});
// 使用者如果在系統設定裡開了「減少動態效果」，引擎會自動只畫一張靜止畫面

const whale = engine.world.sharks[0];
const baseLength = whale.length;

// ===== 主角的目的地 =====
// goalFn 回傳畫面座標 { x, y, radius }，每一步模擬都重新讀一次，
// 所以目的地跟著捲動、放大中的雷達移動也沒問題
let goalFn = null;

// ===== 鯤：小魚圍著主角，排成一隻很大的鯨鯊 =====
// 頁面最後用。每條小魚在「大魚」身上有一個固定的位置 (s, r)：
//   s = 沿著身體，0 是頭、1 是尾；r = 離脊椎多遠（左右，單位是大魚的身長）
// 大魚有自己的脊椎，自己到處游（見下面的 kunFollow）；主角游在牠的身體裡。
// 鯨鯊身體的半寬（沿身體的位置, 半寬），跟 vendor/ascii-sharks/renderer.js 的 WHALE_OUTLINE 一樣
const KUN_OUTLINE = [
  [0, 0.074], [0.025, 0.1], [0.06, 0.115], [0.12, 0.125], [0.22, 0.128], [0.35, 0.118],
  [0.5, 0.096], [0.62, 0.074], [0.74, 0.05], [0.82, 0.032], [0.88, 0.024], [1, 0.012],
];
function kunHalfWidth(s) {
  for (let i = 1; i < KUN_OUTLINE.length; i++) {
    const [s1, w1] = KUN_OUTLINE[i];
    if (s > s1) continue;
    const [s0, w0] = KUN_OUTLINE[i - 1];
    return w0 + ((w1 - w0) * (s - s0)) / (s1 - s0);
  }
  return 0.012;
}
// 點 (s, r) 在不在三角形裡
function inTriangle(s, r, [a, b, c]) {
  const side = (p, q) => (s - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (r - q[1]);
  const [d1, d2, d3] = [side(a, b), side(b, c), side(c, a)];
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
// 胸鰭（左右各一）和尾巴的兩片
const KUN_FINS = [
  [[0.17, 0.12], [0.38, 0.1], [0.52, 0.3]],
  [[0.17, -0.12], [0.38, -0.1], [0.52, -0.3]],
  [[0.84, 0], [0.97, 0], [1.0, 0.27]],
  [[0.85, 0], [0.97, 0], [0.99, -0.18]],
];
const inKun = (s, r) => (s >= 0 && s <= 1 && Math.abs(r) <= kunHalfWidth(s)) || KUN_FINS.some((fin) => inTriangle(s, r, fin));

// 大魚有多大（px）：整隻剛好放得進畫面。直的畫面（手機）大魚頭朝上，才放得下
const kunUpright = () => engine.world.height > engine.world.width;
function kunSize() {
  const { width, height } = engine.world;
  return Math.min(0.66 * Math.max(width, height), 1.2 * Math.min(width, height));
}

// 在大魚的輪廓裡放位置：一格背景方格一個（列和列交錯半格），小魚排滿就是一整片剪影
const KUN_MAX_FISH = 1300;
const KUN_JOIN = 0.25; // 原本的小魚有多少加入大魚（0、0.25、0.5、0.75 或 1）；其他的留在畫面上各游各的
function kunSlots() {
  const size = kunSize();
  const fill = (ds, dr) => {
    const points = [];
    for (let row = 0, r = -0.32; r <= 0.32; r += dr, row++) {
      for (let s = row % 2 ? ds / 2 : 0; s <= 1.01; s += ds) {
        if (inKun(s, r)) points.push({ s, r });
      }
    }
    return points;
  };
  // 橫的大魚：沿身體一格寬、左右一格高；直的大魚反過來
  const { cw, ch } = engine.renderer;
  let [ds, dr] = kunUpright() ? [ch / size, cw / size] : [cw / size, ch / size];
  let points = fill(ds, dr);
  while (points.length > KUN_MAX_FISH) points = fill((ds *= 1.05), (dr *= 1.05));
  return points;
}

// 大魚自己的脊椎：一串等距的點，頭在最前面慢慢地游（隨意轉彎），後面的點一個拉一個跟著走，
// 所以轉彎時身體會順順地彎過去。游出畫面沒關係，離太遠才慢慢轉回來。
// 不直接放大主角的脊椎：主角轉彎很急，放大之後大魚會整隻折起來、看不出形狀
const KUN_NODES = 28;
const KUN_SPEED = 75; // 每秒游多少 px
const KUN_TURN = 0.28; // 最小的轉彎半徑（身長的幾倍）：越大彎得越緩
// 頭游到離畫面邊緣多遠就開始轉回來（身長的幾倍；負的 = 還沒到邊緣就開始轉）。
// 轉彎要一段距離，所以牠還是會游出去一部分。用這組數字試算：
// 九成的時間有半隻以上在畫面裡，幾乎不會整隻消失
const KUN_ROAM = -0.05;
const kun = { on: false, size: 0, time: 0, pin: 0, heading: 0, wander: 0, spine: new Float32Array(KUN_NODES * 2) };

// 開始：整隻擺直，放在畫面正中間（橫的畫面頭朝右，直的畫面頭朝上）
function kunStart() {
  const { width, height } = engine.world;
  kun.size = kunSize();
  kun.heading = kunUpright() ? -Math.PI / 2 : 0;
  kun.wander = 0;
  for (let k = 0; k < KUN_NODES; k++) {
    const back = (k / (KUN_NODES - 1) - 0.5) * kun.size;
    kun.spine[k * 2] = width / 2 - Math.cos(kun.heading) * back;
    kun.spine[k * 2 + 1] = height / 2 - Math.sin(kun.heading) * back;
  }
}

function kunFollow(dt) {
  const { width, height } = engine.world;
  const { spine } = kun;
  kun.time += dt;
  kun.size = kunSize();

  // 頭：平常隨意地左右轉；游到畫面外面太遠，就往畫面中間轉回來
  const maxTurn = KUN_SPEED / (KUN_TURN * kun.size);
  kun.wander = Math.max(-1, Math.min(1, kun.wander + (Math.random() - 0.5) * dt * 1.2));
  let turn = kun.wander * maxTurn;
  const roam = KUN_ROAM * kun.size;
  if (spine[0] < -roam || spine[0] > width + roam || spine[1] < -roam || spine[1] > height + roam) {
    const home = Math.atan2(height / 2 - spine[1], width / 2 - spine[0]) - kun.heading;
    turn = Math.max(-1, Math.min(1, Math.atan2(Math.sin(home), Math.cos(home)))) * maxTurn;
  }
  kun.heading += turn * dt;
  spine[0] += Math.cos(kun.heading) * KUN_SPEED * dt;
  spine[1] += Math.sin(kun.heading) * KUN_SPEED * dt;

  // 身體：每個點被前一個點拉著走，保持固定的距離
  const seg = kun.size / (KUN_NODES - 1);
  for (let k = 1; k < KUN_NODES; k++) {
    const dx = spine[k * 2] - spine[k * 2 - 2];
    const dy = spine[k * 2 + 1] - spine[k * 2 - 1];
    const d = Math.hypot(dx, dy) || 1;
    spine[k * 2] = spine[k * 2 - 2] + (dx / d) * seg;
    spine[k * 2 + 1] = spine[k * 2 - 1] + (dy / d) * seg;
  }
}

// 位置 (s, r) → 畫面座標，寫進 out.x、out.y。尾巴那一段慢慢左右擺
function kunPoint(slot, out) {
  const { spine } = kun;
  const f = Math.max(0, Math.min(1, slot.s)) * (KUN_NODES - 1);
  const i = Math.min(KUN_NODES - 2, Math.floor(f));
  const t = f - i;
  // 這一段脊椎的方向（尾 → 頭）；轉 90 度就是往旁邊
  const dx = spine[i * 2] - spine[i * 2 + 2];
  const dy = spine[i * 2 + 1] - spine[i * 2 + 3];
  const d = Math.hypot(dx, dy) || 1;
  const wag = 0.035 * slot.s * slot.s * Math.sin(kun.time * 1.3 - slot.s * 3.5);
  const across = (slot.r + wag) * kun.size;
  out.x = spine[i * 2] - dx * t - (dy / d) * across;
  out.y = spine[i * 2 + 1] - dy * t + (dx / d) * across;
}

// 分配位置：每個位置找離它最近、還沒有位置的小魚，游過去的路最短、最不亂。
// 小魚不夠時，從畫面外面游進來新的（追隨者），解散時牠們會離開
function kunAssign() {
  const world = engine.world;
  kunFollow(0);
  const slots = kunSlots();
  // 原本的小魚只有一部分加入（一群一群地選，大約每 30 條是一群）；其他的留在畫面上各游各的，顏色淡一點
  const fish = [];
  world.fish.forEach((f, i) => {
    if (!f.alive) return;
    if (Math.floor(i / 30) % 4 < KUN_JOIN * 4) return fish.push(f);
    f.depthBefore ??= f.depth;
    f.depth = 0.55 + (f.depth - 0.55) * 0.3;
  });
  const template = world.fish[0];
  while (template && fish.length < slots.length) {
    const edge = Math.random() * 2 * (world.width + world.height);
    const [x, y] = edge < world.width ? [edge, -50]
      : edge < 2 * world.width ? [edge - world.width, world.height + 50]
      : edge < 2 * world.width + world.height ? [-50, edge - 2 * world.width]
      : [world.width + 50, edge - 2 * world.width - world.height];
    const extra = { ...template, x, y, vx: 0, vy: 0, depth: 0.75 + Math.random() * 0.25, extra: true };
    delete extra.depthBefore;
    world.fish.push(extra);
    fish.push(extra);
  }
  const free = new Set(fish);
  const spot = {};
  for (const slot of slots) {
    kunPoint(slot, spot);
    let best = null;
    let bestD = Infinity;
    for (const f of free) {
      const d = (f.x - spot.x) ** 2 + (f.y - spot.y) ** 2;
      if (d < bestD) [best, bestD] = [f, d];
    }
    if (!best) break;
    free.delete(best);
    best.slot = { ...slot, x: spot.x, y: spot.y };
  }
}

// 聚成大魚時的主角：游到大魚的身體裡，跟大魚朝同一個方向，在原地輕輕擺尾（牠是大魚的心）。
// 引擎的鯊魚不會停在原地，所以這裡直接擺牠的脊椎：kun.pin 從 0 到 1，越來越貼近這個姿勢
const KUN_HEART = 0.2; // 主角的頭在大魚身上的位置（0 頭、1 尾）
const kunSpot = {};
function kunPinWhale() {
  const { nodes } = whale;
  const last = nodes.length / 2 - 1;
  for (let k = 0; k <= last; k++) {
    const u = k / last;
    const wag = 0.05 * u * u * Math.sin(kun.time * 2.4 - u * 5) * (whale.length / kun.size);
    kunPoint({ s: KUN_HEART + (u * whale.length) / kun.size, r: wag }, kunSpot);
    nodes[k * 2] += (kunSpot.x - nodes[k * 2]) * kun.pin;
    nodes[k * 2 + 1] += (kunSpot.y - nodes[k * 2 + 1]) * kun.pin;
  }
  if (kun.pin > 0.5) whale.heading = Math.atan2(nodes[1] - nodes[3], nodes[0] - nodes[2]);
}
// 還沒貼到位之前，主角自己先往那裡游
function kunGoal() {
  kunPoint({ s: KUN_HEART, r: 0 }, kunSpot);
  return { x: kunSpot.x, y: kunSpot.y, leave: true }; // leave：大魚游出畫面時，主角可以跟著出去
}

const step = engine.world.step.bind(engine.world);
engine.world.step = (dt) => {
  whale.goal = goalFn ? goalFn() : null;
  if (kun.on) {
    // 視窗大小改變時引擎會重新放小魚，位置要重新分配
    if (!engine.world.fish.some((f) => f.slot)) kunAssign();
    kunFollow(dt);
    for (const f of engine.world.fish) if (f.slot) kunPoint(f.slot, f.slot);
  }
  step(dt);
  if (kun.on) kunPinWhale();
  // 主角不獵食：原版的鯊魚餓了會追小魚，這裡把飢餓值一直歸零
  whale.hunger = 0;
};

// 小魚的深淺：引擎事先算好一組顏色（fishStyles），這裡按比例調淡
const FISH_ALPHAS = engine.renderer.fishStyles.map((s) => parseFloat(s.split(",")[3]));
const fishLook = { strength: 1 };
function applyFishLook() {
  engine.renderer.fishStyles = FISH_ALPHAS.map((a) => `rgba(35,35,35,${(a * fishLook.strength).toFixed(3)})`);
}

// 主角的深淺：引擎的 sharkOpacity（1 = 原本的樣子）
const whaleLook = engine.renderer;

window.ocean = {
  engine,
  // 讓主角游向某個地方，並縮小到 size 倍；opacity < 1 會把牠淡化（時間軸上用）
  // 小魚變淡，畫面上的資訊才不會跟牠們混在一起
  follow(fn, { size = 0.5, opacity = 1 } = {}) {
    goalFn = fn;
    engine.world.clearCentre = false;
    engine.world.contain = false; // 有目的地時不用硬留在畫面裡（牠會游出畫面再游回來）
    gsap.to(whale, { length: baseLength * size, duration: 1.6, ease: "power2.inOut", overwrite: true });
    gsap.to(whaleLook, { sharkOpacity: opacity, duration: 1, overwrite: true });
    gsap.to(fishLook, { strength: 0.3, duration: 1, overwrite: true, onUpdate: applyFishLook });
  },
  // 放主角自由漫遊，恢復原本的大小和深淺
  release() {
    goalFn = null;
    engine.world.clearCentre = true;
    engine.world.contain = true;
    gsap.to(whale, { length: baseLength, duration: 1.6, ease: "power2.inOut", overwrite: true });
    gsap.to(whaleLook, { sharkOpacity: 1, duration: 1, overwrite: true });
    gsap.to(fishLook, { strength: 1, duration: 1, overwrite: true, onUpdate: applyFishLook });
  },
  // 鯤：主角恢復原本的大小；小魚變深、游過來排成一隻大鯨鯊，然後整隻到處游
  gather() {
    this.release();
    goalFn = kunGoal;
    engine.world.clearCentre = false;
    engine.world.contain = false; // 大魚會游出畫面，主角跟著牠
    kun.on = true;
    kunStart();
    kunAssign();
    gsap.to(engine.world, { formation: 1, duration: 4, ease: "power1.inOut", overwrite: true });
    gsap.fromTo(kun, { pin: 0 }, { pin: 1, duration: 5, ease: "power3.in", overwrite: true });
    gsap.to(fishLook, { strength: 1.5, duration: 2, overwrite: true, onUpdate: applyFishLook });
  },
  // 解散：小魚回去各游各的，多出來的追隨者離開
  scatter() {
    kun.on = false;
    gsap.killTweensOf(engine.world);
    gsap.killTweensOf(kun);
    engine.world.formation = 0;
    engine.world.fish = engine.world.fish.filter((f) => !f.extra);
    for (const f of engine.world.fish) {
      delete f.slot;
      if (f.depthBefore) f.depth = f.depthBefore;
      delete f.depthBefore;
    }
  },
  // 主角如果在畫面外面，把牠搬到畫面左邊外面、頭朝右，高度對齊目的地：看起來就是從左邊游進來
  enterFromLeft(fn) {
    const { nodes } = whale;
    const count = nodes.length / 2;
    const xs = Array.from({ length: count }, (_, k) => nodes[k * 2]);
    const offscreen = Math.min(...xs) > engine.world.width || Math.max(...xs) < 0;
    if (!offscreen) return;
    const seg = Math.hypot(nodes[2] - nodes[0], nodes[3] - nodes[1]);
    const y = fn().y;
    for (let k = 0; k < count; k++) {
      nodes[k * 2] = -40 - seg * k;
      nodes[k * 2 + 1] = y;
    }
    whale.heading = 0;
  },
};

// 告訴 main.js：可以用 window.ocean 了（在這之前收到的指令會在這時候補做）
window.dispatchEvent(new Event("ocean-ready"));
