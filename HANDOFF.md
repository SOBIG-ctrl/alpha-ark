# 交接：在 Claude Code 雲端用 alpha-ark 訓練衛戍協議 AI

> 給 Claude Code 的第一句話（使用者貼上）：
> 「請先完整讀 `HANDOFF.md`，照裡面的階段順序做。每完成一個階段，先回報結果並等我確認，再進下一階段。」

## 0. 背景與目標

- **使用者**：在自己電腦上用 [Stronghold-Protocol](https://github.com/sganggs/Stronghold-Protocol) 0.4.2（《明日方舟》「衛戍協議」的非官方網頁復刻）和朋友玩**同盟模擬**（4 人合作），長期想要一個能加入同盟的 AI 隊友。
- **參考專案**：本 repo 是 [Archettto/alpha-ark](https://github.com/Archettto/alpha-ark) 的 fork。它用 Rust 重寫了遊戲引擎（`engine/`，主程式 `sh_env`），再用 PPO 訓練注意力經濟模型和站位生成器。作者在顯卡上訓練，單人「規程 20」平均通關率約 98%；README 的「聯合模擬（終極模擬）」一節有 4 人合作的訓練方式（每個策略一個模型，`ppo_attn.py --coop-nets`）。
- **這次的任務**：在 **Claude Code 雲端（沒有顯卡）** 上，盡可能把訓練流程跑起來：
  1. 建好環境、確認引擎和作者發布的模型能正常運作；
  2. 量出這台機器的速度，估算訓練成本；
  3. 用 CPU 跑**小規模**的同盟模式續訓，確認整套流程可以「訓練 → 存檔 → 中斷 → 接續」，並和基準比較。
- **合理預期**：雲端只有 CPU，規模遠小於作者（作者每輪 PPO 打 800 至 1 萬局、連續數天）。這次的價值在於**驗證流程**和**估算成本**，不要期待能明顯超越作者發布的模型。

## 1. 使用者要先完成的設定（Claude Code 不能代做）

1. **Fork**：在 GitHub 把 `Archettto/alpha-ark` fork 到自己的帳號。
2. **連接 GitHub**：在 Claude Code（claude.ai/code）連接 GitHub，開工作階段時選這個 fork。
3. **雲端環境設定（可選，不設也能跑）**：預設環境（Limited 網路 + 套件管理器）已能連 GitHub（含 Releases 下載）、PyPI、crates.io。想更順可以再：
   - 在允許的網域加 `download.pytorch.org`，安裝較小的 CPU 版 PyTorch；
   - 加環境變數 `BASH_DEFAULT_TIMEOUT_MS=3600000`、`BASH_MAX_TIMEOUT_MS=7200000`，讓單一指令可以跑比較久。
   沒設的話，照第 4、7 節的「沒設時」做法即可。
4. **放入這份文件**：`HANDOFF.md` 已放在 fork 的根目錄。

## 2. 雲端環境限制（Claude Code 必須遵守）

依 Claude Code 官方文件（[Configure cloud environments](https://code.claude.com/docs/en/cloud-environments)）：

| 項目 | 限制 | 對策 |
|---|---|---|
| 資源 | 約 **4 vCPU、16 GB 記憶體、30 GB 硬碟**，**沒有顯卡** | 執行緒數用 4；同盟每輪局數壓在 200 左右 |
| 閒置 | 工作階段閒置幾分鐘，雲端機器就會**暫停**，之後可能被**回收**，未推送的檔案會遺失 | 每段訓練結束都要 commit 並 push 檢查點；訓練期間不要結束回合放著不管 |
| 指令時間 | 前景指令預設 2 分鐘、最多 10 分鐘；背景指令也有時間上限，調高要靠第 1 節的環境變數 | 長工作一律背景執行並監看；有設環境變數時每段 ≤ 100 分鐘，沒設時每段 ≤ 25 分鐘 |
| 硬碟 | 30 GB；作者的資料：同盟每局 rollout 約 12.5 MB，單人 1 萬局約 36 GB | 一律開 `ECON_ROLL_RM=1` |
| 用量 | 雲端機器本身不另外收費，但 Claude 的每次操作都算進使用者方案的用量 | 等待訓練時用長時間的單一指令，不要頻繁輪詢；回報保持精簡 |

## 3. 已確認的事實（2026-12-25 檢查）

- **Releases 裡的模型**（下載網址格式 `https://github.com/Archettto/alpha-ark/releases/download/<tag>/<檔名>`）：
  - `v0.3.2`：`econ-v0.3.2`（約 4.4 MB）、`econ-v0.3.2.json`、`econ-v0.3.2.pt`、`placement-v0.2.0.genrs`（約 9.6 MB）、`placement-v0.2.0.pt`（約 9.2 MB）
  - `v0.3.1`：`econ-v0.3.1.pt`（以及 README 提到的 `econ-v0.3.1`、`econ-v0.3.1.json`）
  - `v0.3.0`：`econ-v0.3.0`、`econ-v0.3.0.json`、`econ-v0.3.0.pt`（約 4.4 MB）
- **Releases 裡沒有 `result.json`**。這會影響第 7 節的續訓設定。
- `models/`、`runs/`、`third_party/`、`*.pt`、`*.genrs` 都在 `.gitignore` 裡。
- `sh_env` 的用法：`sh_env <out_dir> policy <games> <seed0> <net> [greedy=0] [jobs]`；同盟模式下，`games.json` 每局寫 4 筆（每個席位一筆）。
- `ppo_attn.py` 沒有 CUDA 時會自動用 CPU；`ECON_UPD_FRAC` < 1 是作者為純 CPU 更新準備的選項。`<run>/<策略>/state.pt` 存在時會**自動接續**；在 `<run>/stop` 放一個檔案，會在本輪結束、存檔後乾淨停止。
- 作者同盟訓練用的規則開關在 `scripts/coop_env.sh`（ROCm/WSL 的部分不要照抄），啟動方式在 `scripts/coop_alt.sh` 的 `econ_block`。

## 4. 階段 1：建置與驗證

1. 讀 `README.md`（特別是「快速開始」「聯合模擬」「訓練監控與內存」）、`env.sh`、`scripts/coop_env.sh`、`training/econ/full/attn/ppo_attn.py` 開頭的說明。
2. 執行 `check-tools`，記下 Python、Rust、Node 的版本。README 要求 Rust stable、Node 22 以上、Python 3.12；版本不符時用 `uv` 安裝 Python 3.12。
3. 執行 `scripts/fetch_upstream.sh`，確認 `third_party/Stronghold-Protocol` 已打好補丁。
4. 執行 `(cd engine && cargo build --release --bin sh_env)`，記下建置時間。
5. 把第 3 節的模型下載到 `models/`，記下檔案大小。
6. 建一個 Python 虛擬環境，安裝 `numpy`，以及 PyTorch：先試 CPU 版 `pip install torch --index-url https://download.pytorch.org/whl/cpu`；若網域被擋（使用者沒加 `download.pytorch.org`），改用 `pip install torch`（會多下載幾 GB 的 CUDA 套件，但在 CPU 上一樣能用）。

**完成條件**：`sh_env` 建置成功、模型齊全、`python -c "import torch; print(torch.__version__, torch.cuda.is_available())"` 印出 `False`。

## 5. 階段 2：冒煙測試與速度量測（單人）

```bash
SH_MAP_FEAT=1 RUNS=A bash training/econ/full/formal/formal_test.sh models/econ-v0.3.2 cloud-smoke 100 4
```

- 正式測試每局到隱藏核心回合時會分出 6 個分支，比一般對局重得多。
- 回報：耗時、通關率（README 的 1 萬局結果約 98%，100 局的誤差會很大），並換算成「每 100 局幾分鐘」。

## 6. 階段 3：同盟基準（不訓練）

建一個雲端版的同盟環境腳本，例如 `scripts/cloud_coop_env.sh`：沿用 `coop_env.sh` 的規則開關，但拿掉 venv 和 ROCm 那幾行。

```bash
export ECON_MODE=mode_multi_abyss     # 要先 export，再 source（README 有說明原因）
source env.sh
export SH_MAP_FEAT=1 ECON_OFFER_FEAT=1 ECON_MERGE_FEAT=1 ECON_OFFER_WAIT=1 SH_ITEM_ROW=1 SH_NO_AUTOSELL=1 SH_OFFER_LOCK=1 ECON_NO_ITEM_SELL=1
export SH_DEV_FIXES=all SH_REAL_FIXES=all,-solomove SH_COCOON_FIX=1 SH_LIVE_LAYERS=all
export ECON_SH_ENV=$PWD/engine/target/release/sh_env
```

用貪心決策、固定種子打一批基準：

```bash
$ECON_SH_ENV runs/coop-base policy 100 1 models/econ-v0.3.0 1 4
```

- 用 `training/econ/full/attn/coop_watch.py` 或自己寫的小腳本統計：首領勝率、隱藏核心到達率和通關率、每局聯防次數、各策略對隱藏核心的平均傷害。
- 回報：耗時（換算每 100 局幾分鐘）、上述指標，以及依此估算的「每輪 200 局」訓練一輪要多久。
- **停下來問使用者**：如果估算一輪超過 60 分鐘，先回報，請使用者決定要不要縮小規模或改到有顯卡的機器。

## 7. 階段 4：小規模同盟續訓（CPU）

**先處理初始權重的問題，再開始訓練：**

- `econ-v0.3.0.pt` 是**純 state_dict**（沒有 `net` 包裝）。`ppo_attn.py` 的 `load_init()` 會把它當成模仿學習的檢查點，要求旁邊有 `result.json`，或環境變數 `ECON_ATTN_RMU` / `ECON_ATTN_RSD`，用來重新縮放 value head。Releases 沒有這個檔案。
- 作者的 `coop_alt.sh` 直接用這個檔案、沒設環境變數，推測他本機的 `models/` 有 `result.json`。
- **建議做法（請先讀程式碼驗證）**：Releases 裡的經濟模型是 PPO 訓練過的，value head 應該已經是 PPO 單位。`full_net.REW = 0.1`，所以設 `ECON_ATTN_RMU=0`、`ECON_ATTN_RSD=10` 會讓重新縮放變成**恆等**、不改動 value head。
- **確認方式**：第一輪的 value loss 和 `ev`（解釋變異）不應該異常；若明顯不對，停下來回報。
- 拿不準時，向使用者回報，建議到 alpha-ark 開 Issue 問作者，不要亂填數值。

**啟動指令**（在階段 3 的環境變數之外再加）：

```bash
export ECON_CMD_CAND=1 ECON_ROLL_RM=1 ECON_SAVE_EVERY=1 ECON_EVAL_GAMES=100 ECON_EVAL_EVERY=5 ECON_UPD_FRAC=0.25
export ECON_ATTN_RMU=0 ECON_ATTN_RSD=10     # 依上面的驗證結果決定
python training/econ/full/attn/ppo_attn.py --mode multi_abyss --coop-nets models/econ-v0.3.0.pt runs/ppo_coop_cloud 100000 200 4
```

- 參數依序是：初始權重、輸出資料夾、輪數上限（用 `stop` 檔控制實際長度）、每輪局數、執行緒數。
- **不要開**：`ECON_GPU_ROLL`、`ECON_BF16`、`ECON_INFER`、`ECON_COMPILE*`（需要顯卡）；`ECON_OVERLAP`、`ECON_REF_CACHE`、`ECON_KEEP`、`ECON_VPROBE`（`--coop-nets` 不支援）。
- **分段執行**：用背景執行並監看 log。有設第 1 節的環境變數時每段 ≤ 100 分鐘，沒設時每段 ≤ 25 分鐘。快到時間時 `touch runs/ppo_coop_cloud/stop`，等本輪存檔後結束。下一段重跑同一條指令會自動從各策略的 `state.pt` 接續。
- **每段結束後保存成果**：建一個分支 `cloud-training`，把 `runs/ppo_coop_cloud/<策略>/state.pt`、`log.txt`、評估輸出、`coop_stats.jsonl` 強制加入（`git add -f`）、commit、push。單一檔案超過 90 MB 不要推，改為回報。
- **監看資源**：用 `free -g` 和 `df -h` 確認記憶體和硬碟。記憶體吃緊時把每輪局數降到 100。

**完成條件**：至少完成一次「訓練 → stop → 接續」並推送成功；每 5 輪評估一次，和階段 3 的基準比較。

## 8. 階段 5：比較與報告

- 用同一批種子比較續訓後的模型和 `econ-v0.3.0` 基準（可以參考 `training/econ/full/formal/paired_cmp.py` 的做法），寫清楚樣本數和誤差範圍，不要過度解讀小樣本。
- 在 `cloud-training` 分支寫 `CLOUD_TRAINING.md`，內容包括：環境版本、各階段耗時、吞吐量、基準與續訓結果、遇到的問題、下一步建議（例如規模放大後在有顯卡的機器上需要多久）。

## 9. 規則

- **不要修改** `engine/` 的遊戲規則或作者的訓練邏輯；需要的改動放在新腳本裡。若發現 bug，先回報。
- **不要 commit**：`third_party/`、rollout 陣列、`models/` 下載的檔案、任何遊戲美術或音效素材。
- **不要 push 到** `Archettto/alpha-ark` 或 `sganggs/Stronghold-Protocol`，只推到使用者的 fork。
- **不要把網路改成 Full**。
- 遵守兩個專案的聲明：非官方同人作品，**僅限個人非商業使用**。

## 10. 何時停下來問使用者

- 第 6 節估算一輪超過 60 分鐘；
- 初始權重的 value head 縮放無法確認；
- 記憶體不足（OOM）或硬碟不夠，降低規模後仍然發生；
- 任何步驟需要顯卡，或需要放寬網路權限；
- 階段 4 的指標明顯變差，例如連續 3 次評估都低於基準。

## 11. 不在這次範圍內（之後的工作）

讓訓練好的 AI **實際加入使用者的同盟房間**當隊友，需要另外做整合，例如透過 Stronghold-Protocol 開發分支的外部 AI 介面（`sp-ai/1`，見它的 `docs/EXTERNAL_AI.md`），或移植成伺服器的內建 AI 打法。alpha-ark 的 `training/demo/` 是在程式裡自己開一場**單人**對局，不是加入真人房間。這次不要做這部分，只在報告的「下一步」提出建議。
