# 給本機新 task 的說明

把下面整段貼給在**你自己電腦上**執行的 Claude Code。

> 請在我的電腦上安裝並啟動「AI 隊友版」的複刻版。程式已經寫好也測過，你只負責安裝、啟動和確認能開房，不要改程式。
>
> 1. 確認有 Node.js 22 以上和 git；缺的話先告訴我，我同意後再裝。
> 2. 把 `https://github.com/SOBIG-ctrl/alpha-ark` 的分支 `claude/ecstatic-heisenberg-tjxlcm` clone 到一個新資料夾，先讀 `live/README.md`。
> 3. 找出我原本下載的複刻版資料夾（裡面有 `public/assets`）。找到後先跟我確認路徑。**那份只能讀取，不要修改、移動或刪除。**
> 4. 執行 `node live/setup.mjs --art "那個資料夾"`。
> 5. 執行 `node --test live/server.test.mjs`，兩項都要通過。
> 6. 執行 `node live/start.mjs`，讓我用瀏覽器開 `http://localhost:3000`。請我建立同盟房間（規程 3.1.2、終極模擬）、加三個 AI 並開始，再看 `live/teammates.log` 確認三個 AI 是 Touch、阿米婭、陳。
> 7. 有任何錯誤，把訊息和 `live/teammates.log` 最後 30 行整理給我，不要自行修改遊戲或模型。
>
> 遊戲素材和 `models/`、`third_party/` 都不要 commit；不要 push 任何東西。
