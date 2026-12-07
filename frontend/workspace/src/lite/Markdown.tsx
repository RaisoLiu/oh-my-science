import { Markdown } from "@synsci/ui/markdown"
import { MarkedProvider } from "@synsci/ui/context/marked"
import type { ProjectRequest } from "@/utils/openscience-fetch"
import { assetUrl, chatFilePath, localAssetPath } from "@/utils/markdown-assets"

export default function LiteMarkdown(props: {
  text: string
  request: ProjectRequest
  directory: string
  sessionID?: string
  base?: string
  projectPreview?: boolean
  onFile: (path: string) => void
}) {
  const raw = (path: string) =>
    props.request.url("/file/raw", {
      path,
      sessionID: props.sessionID,
      projectPreview: props.projectPreview || undefined,
      inline: true,
    })
  return (
    <MarkedProvider>
      <Markdown
        class="lite-md"
        text={props.text}
        resolveImage={(src) =>
          assetUrl(src, {
            root: props.base ? undefined : props.directory,
            base: props.base,
            url: raw,
            pageOrigin: location.origin,
          })
        }
        resolveFile={(src) =>
          props.base ? localAssetPath(src, props.base) : chatFilePath(src, props.directory, location.origin)
        }
        onOpenFile={props.onFile}
      />
    </MarkedProvider>
  )
}
