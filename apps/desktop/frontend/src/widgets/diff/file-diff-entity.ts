import { msg } from "../../shared/i18n/use-translate";
const PREFIX = "file:";
const SEPARATOR = "::";

export function fileDiffEntity(scope: string, path: string) {
  return PREFIX + scope + SEPARATOR + path;
}

export function parseFileDiffEntity(entity: string) {
  if (!entity.startsWith(PREFIX)) return null;
  const rest = entity.slice(PREFIX.length);
  const at = rest.indexOf(SEPARATOR);
  if (at <= 0) return null;
  const scope = rest.slice(0, at);
  const path = rest.slice(at + SEPARATOR.length);
  if (!scope.startsWith("diff:") || !path) return null;
  return { scope, path };
}

function comparisonScope(scope: string) {
  return scope.startsWith("diff:submodule:")
    ? scope.slice(scope.indexOf(":", "diff:submodule:".length) + 1)
    : scope;
}

export function isEditableFileDiffScope(entity: string) {
  const scope = comparisonScope(entity);
  return (
    scope === "diff:working" ||
    scope === "diff:unstaged" ||
    scope.startsWith("diff:all:") ||
    scope.startsWith("diff:base:")
  );
}

export function fileDiffScopeLabel(entity: string) {
  const scope = comparisonScope(entity);
  if (scope.startsWith("diff:range:"))
    return scope
      .slice(11)
      .split("..")
      .map((ref) => ref.slice(0, 7))
      .join("..");
  if (scope === "diff:staged") return msg("Staged");
  if (scope === "diff:unstaged") return msg("Working tree");
  if (scope.startsWith("diff:all:") || scope.startsWith("diff:base:"))
    return msg("Working changes vs ") + scope.slice(scope.indexOf(":", 5) + 1).replace(/^origin\//, "");
  if (scope.startsWith("diff:branch:"))
    return msg("vs ") + scope.slice("diff:branch:".length).replace(/^origin\//, "");
  if (scope.startsWith("diff:commit:")) return scope.slice("diff:commit:".length, "diff:commit:".length + 7);
  return msg("Working changes");
}

export function fileDiffHeaderSuffix(entity: string) {
  const scope = comparisonScope(entity);
  if (scope === "diff:staged") return "staged diff";
  if (scope.startsWith("diff:branch:")) return "branch diff";
  if (scope.startsWith("diff:commit:") || scope.startsWith("diff:range:")) return "commit diff";
  return "diff";
}
