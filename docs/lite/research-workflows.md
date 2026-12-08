# 用 Lite 接續 Claude Science 的研究

Claude Science 獨立版在多數方案可用到 2026 年 12 月 16 日，Enterprise 可用到 2027 年 1 月 8 日。Anthropic 正把產品移進 Claude，獨立版留下的工作需要自行選擇及搬移。oh-my-science 提供獨立的本機工作區，沿用專案檔案與自己設定的模型。[官方公告](https://claude.com/changelog/claude-science-moving-into-claude)

## 從舊專案開始

1. 在 Claude Science 的對話選單使用 **Export session** 下載 JSON。從專案選單使用 **Download artifacts** 下載成果 ZIP。另行下載要保留的上傳檔、歷史版本和溯源程式碼。[官方遷移說明](https://claude.com/docs/claude-science/migration-faq)
2. 在 Lite 開啟 **Project manager → Import from Claude Science**。選擇目的專案，加入同一個研究的 JSON、ZIP 或個別檔案。
3. 開啟匯入的對話，從 **Files → Conversation artifacts** 查看檔案。匯入器會保留原始 JSON，並把辨識出的使用者和助理文字轉為可接續的對話。無法轉換的資料會顯示在匯入結果。匯出格式沒有公開的穩定規格，程式與工具紀錄的可用程度取決於所選原檔。
4. 從 **Roles → Add model connection** 選擇 Codex 訂閱或本機 OpenAI 相容 API。在 **Settings → Models** 可管理供應商金鑰。主對話、各個 worker 及 reviewer 可以各自選模型和推理強度。

## 在 Lite 完成一項研究

| 工作           | Lite 入口                                          | 可帶走或重新檢查的成果                                                                                                                             |
| -------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 計畫與驗證標準 | Research → Research plan                           | 儲存成專案根目錄的 `RESEARCH_PLAN.md`，也能將內容帶回對話草稿。檔案遭其他人修改時會顯示衝突。                                                      |
| 查找與整理文獻 | Research → Literature                              | 選擇 Crossref、OpenAlex、arXiv、Semantic Scholar、PubMed、Europe PMC 或 bioRxiv。查看各來源的結果與錯誤，收藏並註記，再匯出 Markdown 或 CSL-JSON。 |
| 帶入資料       | Research → Data                                    | 從瀏覽器選檔，或以支援跨來源讀取的 S3／GCS 物件網址匯入至專案。單檔上限 8 MiB。大型資料可從連結資料夾或運算主機直接使用。                          |
| 分析資料與繪圖 | Workbench → Files and results / Terminal / Compute | 開啟 notebook，執行程式，檢查輸出及產生的圖檔。專案檔案、對話產物與連結資料夾各有自己的讀寫範圍。                                                  |
| 檢查來源與撰稿 | Workbench → Provenance / Files and results         | 由產物追查已記錄的程式、計算環境與執行結果。開啟稿件、引用書目、檢視行內圖片，使用專案的出版匯出工具。                                             |
| 重現與交接     | Research → Reproducibility and export              | 檢查專案重現性。手動選取資料、程式、環境檔和成果後下載 ZIP，內含原始檔案、可用的來源紀錄、專案稽核資料與 SHA-256 清單。                            |
| 多代理與權限   | Roles、Skills and rules、Project access            | 設定各角色的模型、推理與技能，派工和審查。YOLO 只套用到選定專案，保留管理政策及付費運算授權。                                                      |

解開研究包後，在解壓縮目錄執行 `sha256sum -c SHA256SUMS` 驗證各檔案。程式和資料在 `files/` 下保留原有的相對位置。將相依套件、環境鎖檔與必要的輸入一併選入，才能在另一台機器上重新執行。每包支援最多 256 MiB 的所選檔案，大型資料可以留在既有工作目錄。

## 工作環境與涵蓋範圍

這些流程依據 Claude Science 公開說明中的文獻、規劃、資料管理、分析、製圖和撰稿六類工作整理。Lite 使用 OpenScience 自己的工具、API 和技能。私有服務的授權與資料庫權益需在自己的帳戶上設定。SSH 主機、Slurm／PBS 排程與 Modal 計算使用專案所配置的環境。[Claude Science 功能說明](https://claude.com/resources/guides/claude-science-product-guide/claude-science-product-overview) · [遠端計算文件](../../frontend/docs/src/content/openscience/remote-compute.mdx)

輸入框旁的 token/s 會隨回覆更新。串流時的 **est.** 是根據已顯示文字估算的速度。若供應商有提供用量與計時，完成後會顯示輸出 token 數除以模型請求總秒數的結果。只有整則回覆計時時標成 **avg.**，缺少資料時顯示破折號。

若要讓 Reviewer 自動審核主對話，在 **Roles → Reviewer** 勾選 **Automatically review completed replies**，再按 **Save settings**。在主對話下方開啟對應的審核工作即可閱讀結果。
