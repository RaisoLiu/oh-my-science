// The composer uses only these glyphs. Keep the full workspace icon registry off its startup path.
import ArrowRight from "lucide-static/icons/arrow-right.svg?url"
import ArrowUp from "lucide-static/icons/arrow-up.svg?url"
import BookOpen from "lucide-static/icons/book-open.svg?url"
import ChevronDown from "lucide-static/icons/chevron-down.svg?url"
import Cpu from "lucide-static/icons/cpu.svg?url"
import Folder from "lucide-static/icons/folder.svg?url"
import LayoutGrid from "lucide-static/icons/layout-grid.svg?url"
import Link from "lucide-static/icons/link.svg?url"
import MessageSquare from "lucide-static/icons/message-square.svg?url"
import Plus from "lucide-static/icons/plus.svg?url"
import Settings from "lucide-static/icons/settings.svg?url"
import X from "lucide-static/icons/x.svg?url"

const masks = {
  ArrowRight,
  ArrowUp,
  BookOpen,
  ChevronDown,
  Cpu,
  Folder,
  LayoutGrid,
  Link,
  MessageSquare,
  Plus,
  Settings,
  X,
}
export function LiteIcon(props: { name: keyof typeof masks }) {
  return <span class="lite-icon" aria-hidden="true" style={{ "mask-image": `url("${masks[props.name]}")` }} />
}
