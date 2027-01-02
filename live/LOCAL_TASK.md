# 交接：在使用者的電腦上安裝「dev 更新強化版」（最新 dev + AI 隊友）

這份是給**在使用者電腦上執行**的 Claude Code task 看的。請用白話的繁體中文和使用者溝通。

## 分工

- **本機 task（你）**：安裝、做雙擊用的 bat、啟動、排除安裝問題。不訓練模型，不改 `ai-teammates` 裡的程式。
- **雲端對話**：訓練 AI 隊友、修改 `live/` 的程式，推送到 GitHub。本機用 `git pull` 取得新版。

## 使用者要的結果

雙擊 `D:\users\chester\Stronghold-Protocol-v0.4.2` 裡的一個新 bat，就會：

1. 把 `D:\users\chester\Stronghold-Protocol-dev` 更新到作者最新的 dev（沿用原有工具的做法，包含複製素材和套用「同盟休整期不限時」）；
2. 更新 AI 隊友；
3. 用 dev 啟動伺服器，房間裡的 AI 席位由練好的隊友來玩。

使用者當播報，三個 AI 隊友（Touch、阿米婭、陳）負責守住血量。

## 電腦上已經有的東西

| 路徑 | 內容 |
|---|---|
| `D:\users\chester\Stronghold-Protocol-v0.4.2` | 正式版 0.4.2，要保持能用 |
| `…\Stronghold-Protocol-v0.4.2\建立或更新開發版.bat` | 原有工具：下載或更新 dev、從 0.4.2 複製素材／本機提取素材／時裝插件／快取、套用不限時，**最後會自己啟動伺服器** |
| `…\Stronghold-Protocol-v0.4.2\setup-dev.log` | 原有工具的執行紀錄 |
| `D:\users\chester\Stronghold-Protocol-dev` | 開發版；`scripts\start-windows.bat` 可單獨啟動 |

以上來自使用者的描述，雲端沒看過實際檔案，**先讀過再動手**。所有版本都用 3000 埠，不能同時開。

## AI 隊友的程式

- 公開的 GitHub 專案 `https://github.com/SOBIG-ctrl/alpha-ark`，分支 `claude/ecstatic-heisenberg-tjxlcm`，不用登入。
- 裝在 `D:\users\chester\Stronghold-Protocol-v0.4.2\ai-teammates`（約 80 MB）。不要放進 dev 資料夾，免得被更新清掉。
- 需要 git 和 Node.js 22 以上。除了站位模型（約 10 MB，安裝程式會下載並核對），其他都在專案裡。
- 不修改任何遊戲檔案：`live\start.mjs` 用自己的方式啟動 dev 的伺服器，把隊友接到 AI 席位。用 dev 原本的 `start-windows.bat` 啟動則**不會**有隊友。

| 指令（在 `ai-teammates` 裡） | 作用 |
|---|---|
| `node live\setup.mjs --no-game` | 安裝：只下載站位模型；做過就跳過 |
| `node live\start.mjs --game "<dev 資料夾>" --check --open` | 先試開一房（約 15 秒），再啟動並開瀏覽器；隊友和新版 dev 不相容時，約一分鐘後改用遊戲內建的 AI 啟動並顯示原因 |
| `node --test live\server.test.mjs` | 完整測試，共四項，約三分鐘；先把環境變數 `SP_REPO` 設成 dev 資料夾 |
| `live\teammates.log` | 每回合四個席位的策略和血量。`AI` 是我們的隊友，`built-in` 是遊戲內建的，`player` 是真人 |

## 步驟

1. 讀 `建立或更新開發版.bat` 和它呼叫的腳本，弄清楚它怎麼更新、在哪一步啟動伺服器。確認 dev 資料夾存在、`git --version`、`node --version`（22 以上）。缺工具時先問使用者再裝。
2. 安裝隊友：
   `git clone --depth 1 --single-branch -b claude/ecstatic-heisenberg-tjxlcm https://github.com/SOBIG-ctrl/alpha-ark D:\users\chester\Stronghold-Protocol-v0.4.2\ai-teammates`
   接著在裡面執行 `node live\setup.mjs --no-game`。
3. 設 `SP_REPO=D:\users\chester\Stronghold-Protocol-dev`，執行 `node --test live\server.test.mjs`，四項都要通過。
4. 在 v0.4.2 資料夾新增 `建立或更新開發版+AI隊友.bat`，依序做：
   - 更新 dev，做法和原有工具相同，但**不要讓它啟動伺服器**；原有工具沒有這種選項時，把需要的步驟寫進新檔案，不要改原有的 bat；
   - `git -C ai-teammates pull --ff-only`；失敗就提示並沿用現有版本；
   - `node live\setup.mjs --no-game`；
   - dev 新增的依賴和素材：沿用 dev 自己的準備步驟（`npm ci`、`node tools\setup.mjs`）；
   - `node live\start.mjs --game "D:\users\chester\Stronghold-Protocol-dev" --check --open`。
   出錯時要停下來顯示訊息（`pause`），並寫進紀錄檔。
5. 再新增 `啟動開發版+AI隊友.bat`：不更新，只做最後一步。
6. 兩個 bat 都實際執行過。請使用者開同盟房間（規程 3.1.2、終極模擬）、加三個 AI 並開始，再從 `live\teammates.log` 確認三個 AI 是 Touch、阿米婭、陳。

## 規則

- v0.4.2 裡原有的檔案都不要修改、移動或刪除，只新增上面提到的檔案。dev 資料夾只由更新步驟更動。
- 不要改 `ai-teammates` 裡的檔案（不然之後 `git pull` 會失敗），不要 commit 或 push 任何東西。
- 遊戲素材不可以上傳到任何地方。這是非官方同人作品，僅限個人非商業使用。
- 只關閉自己啟動的伺服器；3000 埠被別的視窗占用時，請使用者自己關。

## 已經測過的，和還沒測過的

- 測過（雲端 Linux）：dev 提交 `9a1ffcc4`（2026-12-26；2027-01-02 時仍是 dev 最新版）。隊友會選對策略、能打完整場；`ai-teammates` 放在 v0.4.2 裡、遊戲用旁邊 dev 的配置；不相容時改用內建 AI 啟動；外觀插件；兩位真人同房時不限時。
- 沒測過：Windows、使用者實際的插件和主題、會改數值或規則的插件、終極模擬以外的難度強弱、真人一起玩。

## 出問題時

安裝、bat、路徑、素材的問題由你處理。下面這些屬於隊友程式或模型，請整理給使用者，讓使用者帶回雲端對話，不要自己改：

- `--check` 說不相容，或測試沒過：附上完整訊息、`git -C <dev> log -1 --format="%H %cd"`、`git -C ai-teammates log -1 --format=%h`；
- 隊友玩得不好（漏怪、掉血）：附上 `live\teammates.log` 裡那一局的內容，以及第幾回合、哪個席位、發生什麼事。
