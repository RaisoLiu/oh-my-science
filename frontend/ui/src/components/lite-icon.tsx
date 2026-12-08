// The Lite workspace uses only these glyphs. Keep the full workspace icon registry off its startup path.
import Archive from "lucide-static/icons/archive.svg?url"
import ArrowRight from "lucide-static/icons/arrow-right.svg?url"
import ArrowUp from "lucide-static/icons/arrow-up.svg?url"
import Atom from "lucide-static/icons/atom.svg?url"
import BookOpen from "lucide-static/icons/book-open.svg?url"
import BookOpenCheck from "lucide-static/icons/book-open-check.svg?url"
import BrainCircuit from "lucide-static/icons/brain-circuit.svg?url"
import ChartColumn from "lucide-static/icons/chart-column.svg?url"
import ChevronDown from "lucide-static/icons/chevron-down.svg?url"
import CodeXml from "lucide-static/icons/code-xml.svg?url"
import Cpu from "lucide-static/icons/cpu.svg?url"
import Database from "lucide-static/icons/database.svg?url"
import Dna from "lucide-static/icons/dna.svg?url"
import Ellipsis from "lucide-static/icons/ellipsis.svg?url"
import FlaskConical from "lucide-static/icons/flask-conical.svg?url"
import Folder from "lucide-static/icons/folder.svg?url"
import FolderPlus from "lucide-static/icons/folder-plus.svg?url"
import Folders from "lucide-static/icons/folders.svg?url"
import GitPullRequest from "lucide-static/icons/git-pull-request.svg?url"
import LayoutGrid from "lucide-static/icons/layout-grid.svg?url"
import ListChecks from "lucide-static/icons/list-checks.svg?url"
import MessageSquare from "lucide-static/icons/message-square.svg?url"
import Network from "lucide-static/icons/network.svg?url"
import NotebookPen from "lucide-static/icons/notebook-pen.svg?url"
import Orbit from "lucide-static/icons/orbit.svg?url"
import Paperclip from "lucide-static/icons/paperclip.svg?url"
import Plus from "lucide-static/icons/plus.svg?url"
import Settings from "lucide-static/icons/settings.svg?url"
import ShieldCheck from "lucide-static/icons/shield-check.svg?url"
import X from "lucide-static/icons/x.svg?url"

const masks = {
  Archive,
  ArrowRight,
  ArrowUp,
  Atom,
  BookOpen,
  BookOpenCheck,
  BrainCircuit,
  ChartColumn,
  ChevronDown,
  CodeXml,
  Cpu,
  Database,
  Dna,
  Ellipsis,
  FlaskConical,
  Folder,
  FolderPlus,
  Folders,
  GitPullRequest,
  LayoutGrid,
  ListChecks,
  MessageSquare,
  Network,
  NotebookPen,
  Orbit,
  Paperclip,
  Plus,
  Settings,
  ShieldCheck,
  X,
}
export type LiteIconName = keyof typeof masks

export function LiteIcon(props: { name: LiteIconName }) {
  return <span class="lite-icon" aria-hidden="true" style={{ "mask-image": `url("${masks[props.name]}")` }} />
}
