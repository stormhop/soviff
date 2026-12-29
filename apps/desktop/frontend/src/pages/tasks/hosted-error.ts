import { msg } from "../../shared/i18n/english";

export function formatHostedError(provider: string, error: unknown): string {
  const { code, source } = (error ?? {}) as { code?: string; source?: string };
  const message = (source ?? (error instanceof Error ? error.message : String(error))).trim();
  const text = message.replace(/https?:\/\/[^\s"']+/gi, "");
  const status = Number(text.match(/(?:^|\bHTTP\s+|:\s+)([45]\d\d)\b/i)?.[1]);
  if (code === "hosted_timeout" || status === 408 || status === 504 || /deadline exceeded|timed out|time-?out/i.test(text)) {
    return msg("{{provider}} did not respond in time. Try again later.", { provider });
  }
  if (
    code === "hosted_unreachable" ||
    /dial tcp|no such host|network is unreachable|connection (?:refused|reset)|could not connect|is unreachable|failed to fetch|load failed|^EOF$/i.test(text)
  ) {
    return msg("Could not connect to {{provider}}. Check your network connection.", { provider });
  }
  if (code === "hosted_invalid_response" || /unexpected (?:EOF|end of JSON input)|invalid character .+ JSON/i.test(text)) {
    return msg("{{provider}} returned an invalid response. Try again later.", { provider });
  }
  if (status === 429 || /rate limit|too many requests/i.test(text)) {
    return msg("{{provider}} request limit reached. Try again later.", { provider });
  }
  if (status === 401 || /unauthorized|authentication is unavailable/i.test(text)) {
    return msg("Check your sign-in details for {{provider}}.", { provider });
  }
  if (status === 403 || /forbidden|did not allow access/i.test(text)) {
    return msg("{{provider}} denied access. Check your permissions.", { provider });
  }
  if (provider === "GitHub" && (status === 409 || text === "The pull request changed. Refresh and check the new revision.")) {
    return msg("The pull request changed. Refresh and check the new revision.");
  }
  if (text === "Workflow approval is unavailable for this revision") return msg("Workflow approval is unavailable for this revision");
  if (text === "Merge blocked") return msg("Merge blocked");
  if (text === "Review unavailable") return msg("Review unavailable");
  if (provider === "GitLab" && text.startsWith("Merge request label does not exist: ")) {
    return msg("This label no longer exists. Reopen the label picker to refresh the list.");
  }
  if (provider === "GitLab" && text === "Invalid merge request label name") {
    return msg("Edit labels containing commas in GitLab.");
  }
  if (provider === "GitLab" && /GitLab returned (incomplete merge request labels|a repeated page of labels)/.test(text)) {
    return msg("GitLab returned an incomplete label list. Refresh the merge request.");
  }
  if (provider === "GitLab" && status === 409) {
    return msg("The merge request changed. Refresh and check the new revision.");
  }
  if (provider === "GitLab" && status === 404) {
    return msg("GitLab could not find this item or your account cannot access it.");
  }
  if (status >= 500 || /bad gateway|service unavailable|internal server error/i.test(text)) {
    return msg("{{provider}} is temporarily unavailable. Try again later.", { provider });
  }
  if (!text || text !== message || /context canceled|signal: killed|exit status|x509:|tls:|^json:|^net\/http:|^<html/i.test(text)) {
    return msg("The request to {{provider}} failed. Try again later.", { provider });
  }
  return text;
}
