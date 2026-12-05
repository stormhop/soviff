export function linkedSource(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password)
    return undefined;
  const path = url.pathname;
  const jira = path.match(/\/browse\/([a-z][a-z0-9_]*-\d+)\/?$/i);
  if (jira) return jira[1].toUpperCase();
  if (
    !["github.com", "gitlab.com"].includes(url.hostname) &&
    !path.includes("/-/")
  )
    return undefined;
  const git = path.match(/\/(issues|pull|merge_requests)\/(\d+)\/?$/);
  return git && (git[1] === "merge_requests" ? "!" : "#") + git[2];
}
