import { useProjectIds } from "../../../entities/project/model/projects-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import type { ShellColumn } from "../../../widgets/app-shell/ui/AppShell";
import { TitlebarSpacer } from "../../../widgets/app-shell/ui/ShellChrome";
import { OnboardingPage } from "../../onboarding/Onboarding";

export function useWelcomeColumns(sidebar: ShellColumn): ShellColumn[] {
  const progress = useSettingsStore((s) => s.settings.onboarding);
  const hasProjects = useProjectIds().length > 0;
  const showSidebar = hasProjects && (!progress || progress.done);
  return [
    ...(showSidebar ? [sidebar] : []),
    {
      id: "welcome",
      kind: "main",
      toolbar: showSidebar && sidebar.open === false ? <TitlebarSpacer /> : null,
      body: <OnboardingPage />,
    },
  ];
}
