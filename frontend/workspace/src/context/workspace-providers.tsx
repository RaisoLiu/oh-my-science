import { ErrorBoundary, type ParentProps, type JSX } from "solid-js"
import { MetaProvider } from "@solidjs/meta"
import { I18nProvider } from "@synsci/ui/context"
import { ThemeProvider } from "@synsci/ui/theme"
import { PermissionProvider } from "@/context/permission"
import { LayoutProvider } from "@/context/layout"
import { SettingsProvider } from "@/context/settings"
import { NotificationProvider } from "@/context/notification"
import { ModelsProvider } from "@/context/models"
import { DialogProvider } from "@synsci/ui/context/dialog"
import { CommandProvider } from "@/context/command"
import { LanguageProvider, useLanguage, type Locale } from "@/context/language"
import { HighlightsProvider } from "@/context/highlights"
import { ErrorPage } from "@/pages/error"

function UiI18nBridge(props: ParentProps) {
  const language = useLanguage()
  return <I18nProvider value={{ locale: language.locale, t: language.t }}>{props.children}</I18nProvider>
}

export function AppBaseProviders(props: ParentProps<{ defaultLocale?: Locale }>) {
  return (
    <MetaProvider>
      <ThemeProvider defaultTheme="openscience">
        <LanguageProvider defaultLocale={props.defaultLocale}>
          <UiI18nBridge>
            <ErrorBoundary fallback={(error) => <ErrorPage error={error} />}>
              <DialogProvider>{props.children}</DialogProvider>
            </ErrorBoundary>
          </UiI18nBridge>
        </LanguageProvider>
      </ThemeProvider>
    </MetaProvider>
  )
}

export function WorkspaceProviders(props: ParentProps<{ startup?: JSX.Element }>) {
  return (
    <SettingsProvider>
      {props.startup}
      <PermissionProvider>
        <LayoutProvider>
          <NotificationProvider>
            <ModelsProvider>
              <CommandProvider>
                <HighlightsProvider>{props.children}</HighlightsProvider>
              </CommandProvider>
            </ModelsProvider>
          </NotificationProvider>
        </LayoutProvider>
      </PermissionProvider>
    </SettingsProvider>
  )
}
