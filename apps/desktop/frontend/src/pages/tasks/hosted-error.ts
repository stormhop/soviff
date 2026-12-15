import { msg } from "../../shared/i18n/use-translate";

export function formatHostedError(provider: string, error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  const message = (error instanceof Error ? error.message : String(error)).trim();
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
  if (status >= 500 || /bad gateway|service unavailable|internal server error/i.test(text)) {
    return msg("{{provider}} is temporarily unavailable. Try again later.", { provider });
  }
  if (!text || text !== message || /context canceled|signal: killed|exit status|x509:|tls:|^json:|^net\/http:|^<html/i.test(text)) {
    return msg("The request to {{provider}} failed. Try again later.", { provider });
  }
  return text;
}
