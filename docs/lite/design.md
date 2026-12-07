# OpenScience 輕量 Web 工作區設計

建議在 OpenScience 的 SolidJS 工作區增加一個精簡入口，沿用同一套 Bun 服務、對話紀錄、權限與模型連線。打開專案就能輸入，送出後能看到是否已接單、哪個 agent 正在工作，以及產生了哪些檔案。第一版以單人使用為假設，瀏覽器連到工作區所在機器的服務。本機直接用 localhost，從另一台電腦使用可走 SSH 轉送。

開發順序是 **P0 量基準 → P1 精簡對話入口 → P2 角色設定 → P3 多 agent 與審查 → P4 檔案預覽 → P5 GitHub**。P1、P2 可從 P0 平行開工。P3 需要 P1、P2，P4、P5 只需 P1。先交付 P1，就能在自己的專案試用並判斷是否變順。

## 一次實際操作

例如你輸入「請分析最近的變更、產生含圖的報告，再請 reviewer 檢查」。平常畫面只需顯示專案、目前的模型、對話和輸入框。有產物時，直接從回覆裡開啟預覽。

```text
my-project ／ 主對話                          角色設定
主對話模型  Codex 訂閱 · 中

你     分析最近變更，產生含圖的報告，再請 reviewer 檢查。
主對話  已開始。正在比對兩個版本。
       ▸ 查找資料     本機模型 A       已完成
       ▸ 撰寫報告     本機模型 B       執行中    停止
       ▸ Reviewer    Codex 訂閱 · 高   等待報告版本

產物   reports/summary.md     figures/timing.png     report.pdf
       [開啟檔案]              [檢視 diff]             [GitHub]

輸入訊息…                                          送出
```

點開 agent 才讀取它的完整對話。點開 Markdown，右側直接呈現排版與圖片，主對話保留輸入內容和捲動位置。點選「GitHub」才查詢遠端資料。窄螢幕讓預覽覆蓋對話，返回時回到原位置。

## 現有程式提供的依據

以下以 [OpenScience c3aacb5](https://github.com/synthetic-sciences/openscience/tree/c3aacb5da3befeea370d89b2dbde8aadab60128c) 為基準。已讀取原始碼，並用上游指定的 Bun 1.3.14 執行兩組測試。使用者機器上的延遲仍待 P0 量測。

| 路徑                 | 已確認的行為                                                                                                      | 對設計的影響                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 開啟專案             | 在標記專案可互動前，會等目前專案、模型目錄、agent 清單和設定四項請求。                                            | 先呈現可輸入的對話框。送出時僅需確認專案與所選模型，完整目錄留給模型選單。[專案載入程式](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/workspace/src/context/global-sync.tsx#L859-L889)                                                                                                                                   |
| 開啟已有子任務的對話 | 畫面會逐一同步已知子對話，即使使用者沒打開子任務頁。既有介面已會將串流事件分批更新，也可分頁讀舊訊息。            | 保留既有分批與分頁邏輯，優先移除未展開子對話的歷史請求。[子對話載入](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/workspace/src/pages/session.tsx#L443-L455) · [事件分批](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/workspace/src/context/global-sdk.tsx) |
| 送出主對話           | Research 已用訊息 ID 作為請求 ID。17 項送出流程測試通過，涵蓋斷線、取消和避免重送。                               | 即時顯示「正在送出」，收到伺服器回執才顯示「已接單」。沿用現有請求 ID。[送出流程](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/workspace/src/components/prompt-runtime.ts)                                                                                                                                               |
| 圖片與 PDF           | 上游有檔案預覽器與受專案權限保護的原始檔案路由。14 項 Markdown 資產路徑測試通過，涵蓋相對路徑、空格與工作區範圍。 | 沿用解析器和預覽器，在真實瀏覽器驗收顯圖與 PDF 翻頁。[圖片解析](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/workspace/src/utils/markdown-assets.ts) · [檔案預覽](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/workspace/src/atlas/FilePreview.tsx)          |

### 為什麼在現有工作區加入口

另一個可行方案是用 headless server 配全新的薄前端。它能精準控制首屏載入內容，代價是重新接上權限詢問、斷線同步、檔案授權與舊對話。現有 Solid 工作區已經處理這些行為，首版共用 SDK、資料同步與元件比較省工。用獨立路由切斷不必要的匯入；只在 CSS 隱藏面板，仍會支付其載入成本。若 P1 的瀏覽器追蹤顯示主要成本仍來自共用入口無法拆開的依賴，再評估獨立前端。兩種方案都可使用現有後端。[上游架構](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/ARCHITECTURE.md)

## 模型、角色與權限

後端用一個設定物件記錄每個具名角色的連線、模型與推理強度。可以新增多個 subagent，也可以讓好幾個角色使用同一模型。以下是使用者設定的例子，模型名稱由實際連線列出。

| 角色          | 模型連線           | 推理強度       | 工作範圍                               |
| ------------- | ------------------ | -------------- | -------------------------------------- |
| 主對話        | Codex 訂閱的模型 A | 中             | 對話、指派任務、整合結果               |
| 搜尋 subagent | 本機模型 B         | 服務端預設     | 讀檔與比對資料                         |
| 開發 subagent | 本機模型 C         | 低，端點支援時 | 在獨立工作目錄修改檔案                 |
| Reviewer      | 同一個訂閱模型 A   | 高             | 唯讀審查指定版本，回報檔案、位置與依據 |

- **連線。** 沿用上游的 ChatGPT 登入與 `openai-codex` 路徑。使用者可從 Web 新增 OpenAI 相容的本機 `/v1` 端點，填入位址與選用金鑰，由後端列出模型並測試串流與工具呼叫。本次設計採用 OpenScience 現有訂閱整合。OAuth 過期或訂閱額度用完，顯示原因並讓使用者選擇下一步。[訂閱連線](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/docs/src/content/openscience/models.mdx) · [本機端點](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/docs/src/content/openscience/local-models.mdx)
- **選擇生效。** 保留 Research 主對話；角色設定決定它使用哪條模型路徑。送出前後端以「本次明確選擇 → 具名角色設定 → 現有預設」解析一次，將連線、模型、實際推理檔位與設定版本存入該次執行。已明確選定的連線失效就顯示錯誤。更改角色設定只影響新任務，重新連線仍顯示原本的選擇。舊專案若沒有具名設定，就照原有 Deep/Fast 清單與派工方式執行。[既有子任務派工](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/tool/task.ts#L909-L934)
- **推理強度。** 模型切換後重新取得可選檔位。端點只提供固定行為就顯示「由模型決定」，送出時略過該參數。要求工具的角色只可使用通過工具呼叫檢查的連線。UI 將模型推理強度與研究任務的委派深度分開，避免調高錯誤的選項。
- **Skills 與 rules。** 沿用 `SKILL.md` 與 `AGENTS.md` 的載入器，提供使用者和專案兩個範圍。角色頁可挑選技能，查看這次實際套用的規則、來源與順序。規則依上游信任機制載入，只在選用技能時加入全文。若要共用已安裝的 pstack，提供明確選取本機技能目錄的匯入方式，保留其相對資源路徑。技能不會替角色取得額外工具權限。[技能載入器](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/skill/skill.ts) · [專案指示](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/session/instruction.ts)
- **多 agent 與審查。** 保留父子 session 與現有併發上限。第一版建議同時最多兩個 worker，本機模型端點預設一次產生一個回覆，避免多個模型搶同一張 GPU。容量不足時顯示忙碌並提供手動重試。寫入型 worker 等自己的 Git worktree 建好後才開始；無 Git 的專案一次只允許一個寫入者。Reviewer 讀指定的 base/head commit 或已凍結的檔案版本，只能使用唯讀工具。收到修改後標記「待重新審查」。使用者可以單獨停止 worker，也能停止整組任務。上游已有多人審查頁，AI reviewer 應使用獨立角色 ID 與 child session。[Worker 行為](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/docs/src/content/openscience/agents.mdx) · [既有 reviewer 移除測試](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/test/agent/reviewer-removal.test.ts)

## 回覆、檔案與 GitHub

**回覆。** 瀏覽器先顯示送出狀態，再分別呈現已接單、等待模型及回覆串流。伺服器以現有 run ID、session ID 和事件序號負責狀態。子任務摘要取自父任務紀錄和事件，詳細對話按需讀取。重新整理時依游標補事件；游標過期就重讀 run 快照、待處理權限和當前對話的最新訊息。伺服器重啟後呈現已中斷及最後保存的輸出。這能避免使用者因等待而重送同一個任務。[Runtime 路由與事件](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/server/routes/runtime.ts)

**檔案。** 點 PNG 可放大。點 PDF 才載入預覽器，先顯示第一頁，支援翻頁及開啟原檔。Markdown 的圖片以文件所在目錄解析，例如 `reports/summary.md` 內的 `![耗時](./figures/timing.png)` 會顯示 `reports/figures/timing.png`。聊天內以工作區為基準，agent 產物則保留產生時的 session 或檔案引用。兩個同名圖片要能分辨來源。沿用已清理 HTML 的 Markdown 元件，檔案讀取在後端驗證專案及 session 權限。圖片不存在時，保留替代文字與可檢查的相對路徑。[Markdown 元件](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/frontend/ui/src/components/markdown.tsx) · [原始檔路由](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/server/routes/file.ts)

**GitHub。** 第一版支援查看 repo 狀態、變更與 diff、讀 issue、提交、推送分支、建立 draft PR，以及讀取 checks。沿用後端 Git 與既有 GitHub 授權，前端只呼叫具名操作。發布前顯示 repo、分支和將送出的 commit。若 reviewer 看過的版本落後，先更新 diff。重試建立 PR 時先按 repo、head、base 查詢已存在的 PR，避免因斷線開兩次。既有 push 會驗證目標版本；建立 PR 與讀取 checks 則需接上相應的 GitHub API。[Repo 操作](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/server/routes/repo.ts) · [發布流程](https://github.com/synthetic-sciences/openscience/blob/c3aacb5da3befeea370d89b2dbde8aadab60128c/backend/cli/src/server/routes/github-publication.ts)

## 實作與驗收清單

P0 先保存目前版本的數據。以下毫秒數均為**建議驗收目標**。在同一台電腦、同一瀏覽器、正式建置、localhost、同一份長對話下比較。固定串流回放用來量程式成本，真實 Codex 和本機模型另列首字等待。兩種端點的生成速度分開報告。

| 階段與相依                             | 改動範圍                                                                                                                          | 完成時要看見的結果                                                                                                                                                                                                                               |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ☐ P0 效能基準                          | `backend/cli/src/util/startup.ts`、`frontend/workspace/e2e/`                                                                      | 記錄冷啟動、暖開對話、按送出到畫面回饋、接單到模型首段、瀏覽器收首段到畫出。用空專案及含 200 則訊息、6 個子對話的專案。各情境跑 30 次，列 p50、p95、失敗數與網路追蹤；檢查每次都收到預期結果。                                                   |
| ☐ P1 輕量對話，依賴 P0                 | `app.tsx`、`context/global-sync.tsx`、`pages/session.tsx`、`components/prompt-runtime.ts`，皆在 `frontend/workspace/src/`         | 阻住完整模型目錄回應仍能輸入；模型路徑驗證後才送出。暖開到可輸入 p95 ≤ 800 ms；送出到本地回饋 p95 ≤ 100 ms；瀏覽器收首段到畫出 p95 ≤ 100 ms。六個子對話未展開時，子對話歷史請求為零。斷線、重整後訊息和權限請求仍可找回。                        |
| ☐ P2 角色模型與技能，依賴 P0           | `backend/cli/src/config/worker-settings.ts`、`session/worker-select.ts`、`tool/task.ts`、`provider/`、`skill/`；工作區設定頁      | 以測試端點核對送出的模型 ID、路徑及推理參數。再用本人訂閱和一個本機端點各跑一次讀檔任務。主對話與 worker 同模型、不同強度也要通過。規則可見、選取的 skill 生效，失效連線回報清楚。沿用舊設定開啟既有對話；更改角色後重新整理，既有任務記錄一致。 |
| ☐ P3 多 agent 與 reviewer，依賴 P1、P2 | `backend/cli/src/tool/task.ts`、`session/`、`worktree/`、`runtime/`；子任務面板                                                   | 兩個 worker 同時處理獨立工作。一個被停止後，另一個可完成。Reviewer 以自己設定的模型審查確切版本，寫入工具遭拒。重連可見同一份報告，改版後舊審查顯示過期。重跑 P1 的六個子對話驗收。                                                              |
| ☐ P4 檔案預覽，依賴 P1                 | `frontend/workspace/src/atlas/FilePreview.tsx`、`utils/markdown-assets.ts`、`frontend/ui/src/components/markdown.tsx`             | 用瀏覽器實際打開 PNG、三頁 PDF、含圖 Markdown。檢查相對路徑、空格、父目錄內的合法圖片、遺失圖片與越界路徑。以圖片實際解碼成功、PDF 可翻至第三頁為準。開預覽前 PDF 引擎的請求數為零。                                                             |
| ☐ P5 GitHub，依賴 P1                   | `backend/cli/src/server/routes/repo.ts`、`github-publication.ts`、`backend/cli/src/project/github-publish.ts`；工作區 GitHub 面板 | 在測試 repo 讀取 issue、檢查 diff、commit 到測試分支、push、建 draft PR 並讀取 checks。重送建立請求只產生一個 PR，過期的發布確認會被拒絕。面板關閉時 GitHub 輪詢為零。                                                                           |

每個功能 PR 都跑對應的單元測試、表內的真實操作，以及 P0 的效能案例。建議將主要互動的 p95 回退超過基準 10% 且超出重跑波動列為擋版條件。P1 到 P5 都改到使用者可見操作，合併前用表內情境驗看。若時間主要落在模型產生首段之前，優先處理本機模型載入、上下文長度、排隊或角色推理檔位；若資料已到瀏覽器才卡，再依 trace 處理 Markdown 重繪或長對話 DOM。

## 設計取捨

pstack 的 **Laziness Protocol** 讓本案保留同一套模型連線、事件流和檔案授權。**Experience First** 讓「能輸入和看見工作進度」排在模型選單、GitHub 與預覽器之前。**Sequence Work into Verifiable Units** 讓基準量測與第一個可用版本分開交付，使用者可以在角色設定和 GitHub 完成前先驗證手感。
