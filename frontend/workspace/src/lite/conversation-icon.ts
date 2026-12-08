import type { LiteIconName } from "@synsci/ui/lite-icon"

const topics: ReadonlyArray<readonly [RegExp, LiteIconName]> = [
  [/\b(review|audit|critique|verify|validation)\b|審查|審核|驗證/i, "ShieldCheck"],
  [
    /\b(literature|papers?|citations?|references?|bibliography|doi|pubmed)\b|\bet al\.|\b[A-Z][a-z]+ & [A-Z][a-z]+, [^()]{2,64}\((?:19|20)\d{2}\)|文獻|論文|引用/i,
    "BookOpenCheck",
  ],
  [/\b(github|git|pull request|commits?|branches)\b|拉取請求|分支/i, "GitPullRequest"],
  [/\b(code|coding|debug|scripts?|python|typescript|bug|api)\b|程式|除錯|腳本/i, "CodeXml"],
  [/\b(plots?|charts?|figures?|graphs?|statistics|analysis|regression)\b|圖表|繪圖|分析|統計/i, "ChartColumn"],
  [/\b(data|datasets?|csv|tables?|spreadsheets?|database)\b|資料|數據|試算表/i, "Database"],
  [/\b(write|writing|drafts?|manuscript|reports?|summary|summarize|abstract)\b|撰寫|草稿|報告|摘要/i, "NotebookPen"],
  [/\b(plans?|tasks?|checklist|timeline|roadmap)\b|計畫|規劃|任務/i, "ListChecks"],
  [/\b(models?|llm|ollama|codex|tokens?|inference)\b|模型|推理/i, "Cpu"],
  [
    /\b(eeg|meg|fmri|neuroscience|neurons?|cortex|brain|neural oscillations?)\b|腦波|腦電|腦科學|神經科學/i,
    "BrainCircuit",
  ],
  [/\b(genetics?|genomics?|genes?|proteins?|cells?|biology|dna|rna)\b|基因|蛋白質|細胞|生物學/i, "Dna"],
  [/\b(astronomy|stars?|stellar|galaxies|planets?|cosmology)\b|天文|恆星|星系|行星/i, "Orbit"],
  [/\b(experiments?|protocols?|samples?|assays?|lab)\b|實驗|樣本/i, "FlaskConical"],
  [/\b(science|research|hypotheses|hypothesis|physics|chemistry)\b|研究|物理|化學/i, "Atom"],
]

export function conversationIcon(title: string): LiteIconName {
  return topics.find(([pattern]) => pattern.test(title))?.[1] ?? "MessageSquare"
}
