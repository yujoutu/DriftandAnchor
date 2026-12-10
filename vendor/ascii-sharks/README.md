# ascii-sharks（第三方程式碼）

- 來源：https://github.com/stackedlol/ascii-sharks （commit `fff1af0`，2026-11-19）
- 作者：drewdi
- 授權：MIT，全文見同資料夾的 `LICENSE`。使用時必須保留這份授權聲明。

## 和原版的差別

原版是 TypeScript，需要 Vite 打包。這個專案沒有 build 工具，所以把 `src/` 裡的檔案轉成瀏覽器可以直接載入的 ES module：

1. 用 Node 內建的 `stripTypeScriptTypes` 拿掉型別（這一步只拿掉型別；對邏輯的修改另外列在下面）
2. `import "./world"` 這類路徑補上 `.js`
3. `constructor(private canvas)` 這種寫法無法單純去型別，改寫成一般的欄位加指定
4. 沒有複製 `react.tsx`（用不到）

去型別後留下的空白是故意保留的，這樣行號和原版 TypeScript 一致，要對照原始碼比較容易。

## 本專案對邏輯的修改

`world.js` 裡標了 `[newcomer-guide 修改]` 的地方：

- 鯊魚可以設定目的地 `shark.goal = { x, y, radius }`（畫布座標）。有目的地時，牠會游過去，到了之後在 `radius` 範圍附近繞圈（鯊魚不能停在原地），離得越遠游得越快。
- 有目的地時，不追小魚、不吃小魚，也不受 `clearCentre`（中央留白）影響。
- `shark.goal = null` 就回到原本的行為。
- `shark.goal.leave = true` 時，鯊魚可以游出畫面（原本一出畫面就會被拉回來）。只在 `world.contain = false` 時有作用。
- 有目的地時，鯊魚加速比較快。
- 小魚可以避開一塊區域：`world.avoid = { cx, cy, rx, ry, tilt }`（一個斜躺的橢圓，畫布座標）。小魚進到裡面就會被往外推；`null` 表示不避開。

## 怎麼用

在本專案裡由 `ocean.js` 載入，鯊魚種類和設定都在 `ocean.js` 開頭。
- `world.js`：`world.formation` 和 `fish.slot`。小魚有 `slot = { x, y }` 而且 `world.formation > 0` 時，
  不群游、不躲鯊魚，直接游向自己的位置（頁面最後小魚排成一隻大魚用，位置由 `ocean.js` 每一步計算）。
