import {OnboardingPage} from "../../onboarding/Onboarding";
import type {ShellColumn} from "../../../widgets/app-shell/ui/AppShell";

export function useWelcomeColumns(): ShellColumn[] {
  return [{id:"welcome",kind:"main",toolbar:null,body:<OnboardingPage/>}];
}
