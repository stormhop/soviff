export type IntegrationCLIState =
  | "connected"
  | "unavailable"
  | "not-installed"
  | "not-authenticated";

export type IntegrationCLIStatus = {
  provider: "github" | "gitlab";
  status: IntegrationCLIState;
  installed: boolean;
  authenticated: boolean;
  account?: string;
  host?: string;
  error?: string;
};

export type JiraSiteSummary = {
  id: string;
  siteUrl: string;
  email: string;
  displayName: string;
  accountId: string;
  authType: "cloud" | "server";
  apiBaseUrl?: string;
};

export type JiraConnectionStatus = {
  connected: boolean;
  viewer: {
    accountId: string;
    displayName: string;
    email: string;
  } | null;
  sites: JiraSiteSummary[];
  activeSiteId?: string;
  supportsScopedTokens: boolean;
};

export type JiraActionResult = {
  ok: boolean;
  error?: string;
  status?: JiraConnectionStatus;
};
