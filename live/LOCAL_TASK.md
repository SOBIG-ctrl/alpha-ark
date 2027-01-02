# 雙擊安裝不順利時，給本機 task 的說明

把下面整段貼給在**你自己電腦上**執行的 Claude Code。

> 請在我的電腦上裝好「AI 隊友版」的複刻版。程式已經寫好也測過，你只負責安裝、啟動和找出失敗原因，不要改程式。
>
> 1. `D:\users\chester\` 底下有 `Stronghold-Protocol-v0.4.2` 和 `Stronghold-Protocol-dev`。**這兩個資料夾只能讀取，不要修改、移動或刪除。**
> 2. 確認有 Node.js 22 以上和 git；缺的話先告訴我，我同意後再裝。
> 3. 執行 `D:\users\chester\建立或更新AI隊友版.bat`。沒有這個檔案就改用：
>    `git clone --depth 1 --single-branch -b claude/ecstatic-heisenberg-tjxlcm https://github.com/SOBIG-ctrl/alpha-ark D:\users\chester\Stronghold-Protocol-AI`，
>    再到那個資料夾執行 `node live/setup.mjs --beside`。
> 4. 在 `D:\users\chester\Stronghold-Protocol-AI` 執行 `node --test live/server.test.mjs`，四項都要通過。
> 5. 執行 `node live/start.mjs --open`，請我建立同盟房間（規程 3.1.2、終極模擬）、加三個 AI 並開始，再看 `live/teammates.log` 確認三個 AI 是 Touch、阿米婭、陳。
> 6. 有任何錯誤，把訊息和 `live/teammates.log` 最後 30 行整理給我，不要自行修改遊戲或模型。
>
> 遊戲素材、`models/`、`third_party/` 都不要 commit；不要 push 任何東西。
