# 同盟角色第一批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 用角色獎勵續訓阿米婭（聯防）、複奏（播報）、小賈斯汀和華法琳（綜合）。

**Architecture:** 新腳本包住 `ppo_attn.py --coop-nets`：換掉 `full_net.game_R`，並在載入原始碼時替換策略名單和網路名單。作者的檔案和 `engine/` 不改。

**Tech Stack:** Python 3.12、PyTorch 2.16（CPU）、`sh_env`

**Spec:** `docs/superpowers/specs/2026-12-27-coop-roles-design.md`

## Global Constraints

- 起點 `models/econ-v0.3.2.pt`；每輪 200 局、4 執行緒；`ECON_VWARM=3`、`ECON_UPD_FRAC=0.25`、`ECON_CMD_CAND=1`、`ECON_ROLL_RM=1`、`ECON_SAVE_EVERY=1`、`ECON_EVAL_GAMES=100`、`ECON_EVAL_EVERY=5`
- 權重照規格第 6 節，訓練開始後不改
- 檢查點推到 `cloud-training`，程式碼推到工作分支

## Review Focus

- 席位提早出局：沒打的回合不能當成守住
- 掉了生命但沒有聯防紀錄：要算漏怪
- 隊友都沒漏怪：聯防項等於守住，不能除以零
- 接續訓練時角色設定不同：拒絕執行
- 作者的程式更新、替換文字對不上：拒絕執行，不能默默用原本的獎勵

### Task 1: 角色獎勵

**Files:** Create `scripts/role_reward.py`；Test `scripts/test_role_reward.py`

**Interfaces:** Produces `parts(g) -> dict`（`clean help lp clear hc lay`）、`score(role, p) -> float`、`parse_roles(s) -> dict[str, str]`、`WEIGHTS`

- [ ] 寫測試（涵蓋 Review Focus 前三項和權重），執行 `python scripts/test_role_reward.py`，確認失敗
- [ ] 實作，測試通過，commit

### Task 2: 訓練包裝

**Files:** Create `scripts/train_roles.py`

**Interfaces:** Consumes Task 1。用法 `python scripts/train_roles.py <run dir> <iters> <games> <jobs>`；`ROLES`、`FIXED_NETS`、`INIT` 可用環境變數覆蓋。Produces `<run>/role_stats.jsonl`、`<run>/eval_NNN.json`、`<run>/start/<策略>`、`<run>/roles.json`

- [ ] 測試 `patch_source(src, bands, fixed)`：對不上時丟出 `SystemExit`
- [ ] 4 局試跑一輪再接續一輪：四個策略都有 `state.pt`；log 的 `R` 等於角色分數平均；commit

### Task 3: 比較工具

**Files:** Create `scripts/eval_roles.py`

**Interfaces:** `run <out> <games> <seed0> [策略=網路 …]`、`compare <基準> <新>`（同種子配對差和 95% 範圍）

- [ ] 同一組網路跑兩次，配對差全為 0；commit

### Task 4: 訓練

- [ ] 起點模型在種子 9,200,000 打 100 局
- [ ] 分段訓練到 20 輪，每段推送檢查點；第 3 輪後檢查 `ev`
- [ ] 換人測試，種子 5,000,000 起，每個模型 200 局；回報
