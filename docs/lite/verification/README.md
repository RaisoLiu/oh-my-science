# OpenScience Lite 實測紀錄

## 收合 Files written

瀏覽器測試從輸入框請本機測試模型寫出五份 Markdown。前三個檔名直接顯示，第四份寫完時收合為一列。用 Enter 展開後，第五份寫入時清單仍開著。點選第五個檔名後，Files 預覽顯示該檔內容。[收合畫面](lite-files-written-collapsed.png) · [測試報告](lite-files-written-tests.png)

## 向上捲動載入對話紀錄

瀏覽器開啟包含 84 則訊息的測試對話，停在最新訊息。向上捲動後，測試刻意延遲較早紀錄的回應，並在等待期間繼續捲動。新資料出現後，同一段訊息的位置誤差小於 2 個 CSS 像素。再次向上捲動即可讀到第一則訊息，84 則訊息各出現一次。另測試窄螢幕鍵盤捲動、讀取失敗後重試，以及近期內容未填滿畫面時的向上滾輪操作。[載入中的對話](lite-earlier-messages.png) · [瀏覽器測試報告](lite-earlier-messages-tests.png)

## Codex 訂閱與 SSH 顯存

已從本機 Lite 連接的 Codex 訂閱讀取額度視窗，並透過釘選主機金鑰的 OpenSSH 連線查詢實體 NVIDIA GeForce RTX 4090。查到的已用與總顯存和同一台機器執行 `nvidia-smi` 的結果一致。AMD 讀取流程以 Linux DRM 測試資料驗證。

瀏覽器截圖使用測試額度與兩張模擬 GPU 的讀數。測試涵蓋手動更新、只在面板開啟時輪詢顯存，以及手機切換對話後顯示對應的 SSH 狀態。[Usage 面板](lite-usage.png) · [瀏覽器測試報告](lite-usage-tests.png)

## 每個對話的模型與 SSH 主機

同一專案的兩個對話使用不同的主模型、推理強度與 SSH 主機。測試從兩個實際送到本機測試供應商的請求核對模型，重新整理後再讀取對話設定。另以自動 Reviewer 與具名 Worker 實際執行任務，核對子對話的模型與推理強度。[對話設定截圖](lite-conversation-model-ssh.png)

遠端運算以兩個臨時的本機 OpenSSH 服務驗證。兩個服務各有自己的連接埠、主機金鑰及遠端工作目錄。兩個對話透過 `compute_job` 送出未指定目標的工作，分別完成核准與執行，並從各自選取的主機取回結果。這次測試使用臨時金鑰。

49 個 Lite Chromium 測試全部通過，包含對話設定隔離、自動 Reviewer 與具名 Worker 的模型選擇，以及手機登錄 SSH 主機後保留對話草稿。[測試報告截圖](lite-conversation-settings-tests.png)

## 對話附件與封存

透過迴紋針上傳含 CSV 的 ZIP。測試將對話工作區中的副本、重開對話後下載的 ZIP 與原檔逐位元組比對，三份內容一致。[ZIP 附件實測截圖](lite-zip-attachment.png)

45 個 Lite Chromium 測試全部通過，涵蓋桌面與手機版面。[Playwright 測試報告截圖](lite-attachment-tests.png)

瀏覽器測試透過選檔和拖放，在同一則訊息附上 PNG、CSV 與文字檔。本機測試模型收到 PNG 位元組和文字檔內的指定句子後才會回覆。重開對話後，下載的 CSV 與原檔逐位元組相同。另有測試直接貼上截圖並單獨送出，以及在傳送中斷後重新整理，取回附件再用同一個請求 ID 重送。[送出前的附件](lite-composer-attachments.png) · [重開對話後的附件](lite-attachment-history.png)

桌面測試封存背景對話、保留目前的草稿，再還原原有的訊息。取消刪除後仍能讀到對話，確認刪除後 API 回傳 404，其他對話仍可開啟。[對話操作截圖](lite-conversation-actions.png)

## 對話與 Workers 紀錄

使用者訊息有外框，模型直接顯示回答。點狀態旁的 Workers 圖示可查看任務紀錄、展開審核結果，再回到原來的閱讀位置。[對話截圖](lite-compact-conversation.png) · [Workers 展開截圖](automatic-review.png)

在兩則回覆中各反白一段文字並儲存意見。輸入框上方的筆記圖示顯示筆數，輸入框維持原來的高度。點圖示可查看引文、編輯意見或移除註記。測試確認多筆註記可隨同一則訊息送出，也能單獨送出。[註記圖示截圖](lite-quote-notes.png) · [展開筆記截圖](lite-quote-notes-open.png)

## PDF 預覽與下載

桌面與手機共用單列的檔案操作。瀏覽器測試確認 PDF 預覽填滿標題列至底部翻頁列之間的空間，並能縮放、翻到第三頁。對話標題在頂端，YOLO 選單在訊息輸入框內。測試從 Markdown 開啟指向主機絕對路徑的 PDF，檢查畫面和工具提示，並逐位元組比對下載檔案與原檔。[PDF 預覽實測截圖](pdf-files-download.png)

## 調整檔案預覽與傳送補充訊息

37 個 Lite Chromium 測試通過。拖曳 Files 分隔線會同步調整對話和 Markdown 預覽，重新整理後仍保留比例。[調整 Files 寬度](lite-files-split.png)

串流測試在第一段回覆產生期間送出補充訊息，確認本機測試模型在同一次執行的下一步回覆了新要求。另一個測試模擬瀏覽器遺失收件確認，驗證重送只會寫入一則訊息。[執行中傳送補充訊息](lite-running-follow-up.png)

## 英文介面與自動審核

34 個 Lite Chromium 情境通過，涵蓋滑鼠懸停、鍵盤焦點、手機導覽、中文瀏覽器中的英文設定、YOLO 切換、串流估算與完成速率。另以受控測試模型實際送出訊息，確認 Reviewer 自動啟動、使用指定推理強度，並能在重開對話後讀取報告。

[收合側欄](lite-rail.png) · [展開側欄](lite-rail-expanded.png) · [輸入框旁的 token/s](lite-response-rate.png) · [自動審核結果](automatic-review.png)

## 獨立研究工作區

30 個隔離的 Chromium 情境全數通過。測試從 Lite 畫面操作真實後端，對話測試使用可控制串流及 token 回報的本機測試模型。遷移測試使用自製的匯出檔。以下截圖來自測試與正式打包程式。[瀏覽器測試報告截圖](science-tests.png)

| 實際操作                       | 驗證結果                                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 匯入對話 JSON、ZIP 和 CSV      | 從新對話開啟匯入的 Markdown，再接續對話。[匯入完成](lite-science-import.png)                                                                                                                    |
| 查文獻、存筆記及讀回           | 專案文獻庫可重開、匯出 Markdown 與 CSL-JSON。另以真實查詢從 Crossref 與 OpenAlex 取得相同 DOI。[文獻庫](lite-literature.png)                                                                    |
| 匯入公開資料                   | 正式打包版從 NOAA 的公開 S3 物件取得 25,333 bytes，從專案讀回的 SHA-256 為 `ef2d84a1bb7e57ee191864457094032d0a43b47b40e06ec2c68fe462d4288413`。[NOAA 實際匯入](lite-noaa-import.png)            |
| 執行 notebook 並在稿件引用結果 | Python 對 2、4、6 取平均得到 4，產生 SVG。從工作台查到執行程式及輸出，在 Markdown 稿件看到圖並插入書目引用。[執行紀錄](lite-science-provenance.png) · [稿件與圖表](lite-science-manuscript.png) |
| 在另一個目錄重現結果           | 研究包內四個檔案及紀錄的 SHA-256 均通過。清空輸出後重新執行封存的程式，結果仍為 4.00 mV。[重現與匯出](lite-research-bundle.png)                                                                 |
| 檢查模型狀態與用量             | 送出、思考、串流、完成、取消和重新整理均經過測試。每秒速率以供應商用量和實際請求時間換算。[思考圖示](lite-thinking.png) · [完成後的速率](lite-response-rate.png)                                |
| 管理專案權限、設定與子代理     | 在隔離專案開關 YOLO，實際允許、拒絕操作與回覆子代理。15 個設定頁均從 Lite 開啟。[專案權限](lite-yolo.png) · [設定](lite-settings.png) · [子代理提問](lite-worker-question.png)                  |

在 Linux 本機回環位址，使用 Chromium 159 對打包版首頁執行 12 次全新瀏覽器工作階段，停用快取並驗證輸入文字確實保留下來。可輸入時間中位數 **30 ms**、p95 **73 ms**；首次內容繪製中位數 **40 ms**。首 1.3 秒的傳輸量中位數為 103,078 bytes，模型目錄請求為零。這組數字描述本機新安裝狀態。[原始量測](science-opening.json) · [操作與匯出說明](../research-workflows.md)

SSH 整合測試使用實際的本機 OpenSSH daemon，完成提交與換程序後重新連線。Slurm／PBS 的外部叢集、付費雲端 GPU、私有資料庫及使用者的真實 Anthropic 匯出檔需要各部署環境個別驗證。

## 首版基準資料

2026-12-07，在 Linux x86-64、Intel Core i5-12600KF、Chromium 159.0.8154.6 與 Bun 1.3.14 上驗證。此輪測試的程式版本為 `8b14f2b`，上游基準為 `c3aacb5`。正式服務使用編譯好的原生程式與內嵌 Web 資產。

## 首次開啟網頁

用戶回報的是最初的畫面與輸入框，這裡直接打開裸網址 `/`。改版前是原來仍會開啟完整介面的版本。每次都建立新的瀏覽器 context 並停用快取，使用相同工作站、原生服務、初始專案狀態與 1440 × 900 視窗。數字為 p95。

| 情境                                             | 次數／版本 | 改版前首個內容繪製 | 改版後首個內容繪製 | 改版後輸入框可接收操作 |
| ------------------------------------------------ | ---------: | -----------------: | -----------------: | ---------------------: |
| 本機連線                                         |         30 |             116 ms |              56 ms |                  42 ms |
| 模擬 40 ms 網路延遲、10 Mbit/s 下載、CPU 慢 4 倍 |          8 |           2,284 ms |             324 ms |                 309 ms |

「首個內容繪製」取自 Chromium 的 First Contentful Paint。「可接收操作」要求真正的對話輸入框可見、啟用、無遮罩，而且能被點擊命中；每次隨後都實際輸入字串並核對草稿。不同瀏覽器事件的時間點可能略有先後。舊版乾淨首頁在觀測時間內沒有可輸入的對話框。獨立端對端測試也在專案清單延遲時立即打字，直到第一次送出、建立專案和收到模型回應後才判定通過。

本機首開前 1.3 秒，已完成載入的資源傳輸量從 9,542,831 bytes 降為 92,194 bytes，模型目錄請求從一次降為零。慢連線的比較以繪製時間為準，大型請求在觀測截止時可能仍在傳輸。這批數據只代表上述環境。

[量測工具](measure-opening.py) · [改版前](open-before.json) · [改版後](open-after.json) · [慢連線改版前](open-before-constrained.json) · [慢連線改版後](open-after-constrained.json) · [可直接輸入的首頁](first-open.png)

## 開啟既有對話與串流

兩端使用相同的隔離專案資料。原版與 Lite 生產環境網址交錯各跑 30 次，先做一次暖身。量測從導覽開始，到輸入第一個字後經過兩個動畫影格，再檢查草稿持續存在。已開啟的專案可直接使用子代理、角色和檔案面板。

| 暖開情境                      | 原版 p50／p95 | Lite p50／p95 |
| ----------------------------- | ------------- | ------------- |
| 空對話                        | 129／175 ms   | 61／84 ms     |
| 200 則訊息與 6 個收合的子對話 | 751／1,018 ms | 57／81 ms     |

長對話開頁一秒內，原版讀取 7 份對話歷史，Lite 只讀主對話的 1 份。另用可重現的 echo 端點實際送出 30 則訊息，點送出至本地回饋 p95 為 32 ms，瀏覽器收到回覆事件到畫出為 36 ms。兩者都以兩個動畫影格近似繪製完成；echo 的模型等待時間不能推算真實模型延遲。新啟動一個原生服務程序到 HTTP 回報健康，原版與 Lite 的 p95 分別是 629 與 623 ms。這一項保留作業系統檔案快取。

[長對話原始樣本](warm-long.json) · [空對話原始樣本](warm-empty.json) · [串流原始樣本](turn-latency.json) · [原生服務啟動原始樣本](startup.json) · [對話量測工具](../../../frontend/workspace/script/measure-lite.ts) · [串流量測工具](../../../frontend/workspace/script/measure-lite-turns.ts)

## 功能與測試證據

- 15 項 Chromium 端對端測試全部通過，涵蓋首頁、草稿、首次建立專案、斷線與重試、子任務、角色審查、檔案預覽、規則技能和 GitHub。瀏覽器實測另驗證單獨開啟的 PNG 已解碼，並能翻到 PDF 第三頁。[測試成功截圖](tests-passed.png) · [Playwright 測試程式](../../../frontend/workspace/e2e/) · [直接開 PNG](png-preview.png) · [Markdown 內嵌圖片](markdown-image.png) · [PDF 第三頁](pdf-page-3.png)
- 實際從 Web 列出 Ollama 模型、選擇 Qwen 2.5 7B、設定 32,768 tokens 的上下文並儲存。模型呼叫 `read`，回傳檔案中當次隨機產生的校驗碼。測試同時核對後端工具完成紀錄和畫面文字。實測端點與測試模型設定使用隔離資料目錄。[讀檔成功截圖](ollama-read.png) · [角色設定](role-settings.png)
- 錄製模型收到的實際請求，確認主對話及 reviewer 在同一模型上分別使用 low 與 high。Reviewer 接收指定內容的快照。兩個並行 worker 可獨立取消，Git 寫入者的獨立 worktree 已在 bubblewrap 下測試。在測試專案加入本機 pstack 目錄後，重新整理仍載入 60 個技能。[Reviewer 快照核對](lite-review.png) · [技能與規則](rules-skills.png)
- 驗證本機 Git 差異、分支、commit、推送到隔離的 Git 接收端，以及 GitHub App 的授權和過期 SHA 處理。Issues、checks 和 draft PR 的遠端回應使用測試服務。實際 GitHub 發布與個人 Codex 訂閱推論需使用者授權；本次已驗證 Codex 裝置登入入口、路由、輪詢和更新憑證的測試。[GitHub 操作截圖](github-passed.png)。這次選跑的 97 項後端測試全部通過。
- 角色併發沿用執行器既有上限；各 GPU 的排程由本機推論服務負責。Reviewer 可針對文字、受授權的文字檔案或 Git 變更工作；改版後可在角色面板手動比對是否仍與快照相符。

完整 workspace 單元測試 1,356 項、共用 UI 測試 417 項、SDK 測試 31 項通過，7 個工作區套件的型別檢查與格式檢查通過。上列 97 項是這次選跑的後端測試。

要在同一工作區重跑瀏覽器測試，可在儲存庫根目錄執行以下命令。測試框架會建立隔離的模型服務、專案與瀏覽器資料。

```bash
bun run --cwd frontend/workspace test:e2e 'lite-.*\.spec\.ts'
```
