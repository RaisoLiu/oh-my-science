import { DialogSettings } from "@/components/dialog-settings"
import type { SettingsPanelId } from "@/components/settings/registry"

export default function LiteSettings(props: { initialPanel?: SettingsPanelId; anchor?: string }) {
  return <DialogSettings inline initial={props.initialPanel} anchor={props.anchor} />
}
