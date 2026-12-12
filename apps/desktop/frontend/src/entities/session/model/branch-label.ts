export function managedThreadBranchLabel(branch: string | undefined, threadId: string | undefined): string | undefined {
  const match = branch?.match(/^soviff\/([a-z0-9]+(?:-[a-z0-9]+)*)-([0-9a-f]{4,})$/);
  if (!match) return branch;
  const [, slug, suffix] = match;
  return slug.length <= 40 && threadId?.startsWith(suffix) ? slug : branch;
}
