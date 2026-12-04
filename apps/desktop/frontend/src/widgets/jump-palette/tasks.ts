export interface JumpTask {
  id: string;
  title: string;
  detail: string;
  projectId?: string;
  open: () => void;
}
export interface JumpTaskSource {
  search: (
    query: string,
    signal: AbortSignal,
    projects: readonly string[],
  ) => Promise<JumpTask[]>;
}
let source: JumpTaskSource | undefined;
export function registerJumpTaskSource(value: JumpTaskSource) {
  source = value;
  return () => {
    if (source === value) source = undefined;
  };
}
export function jumpTaskSource() {
  return source;
}
