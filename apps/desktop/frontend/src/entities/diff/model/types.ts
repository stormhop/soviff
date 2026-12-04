export type { Line } from "../../session/model/generated";
import type { Line } from "../../session/model/generated";
export type Query = {
  repo: string;
  mode: string;
  base: string;
  head?: string;
};

export type Diff = {
  lines: Line[];
  hash: string;
  binary: boolean;
  metadata?: string[];
  added: number;
  deleted: number;
  canEdit?: boolean;
  canSelectHunks?: boolean;
};

export type Comment = {
  id: string;
  path: string;
  line: number;
  side: string;
  body: string;
  quote: string;
  hash: string;
  resolved: boolean;
};

export type FileEntry = {
  submodule?: boolean;
  path: string;
  status: string;
  previousPath?: string;
  added?: number;
  deleted?: number;
  binary?: boolean;
};

export type Snapshot = {
  repo: string;
  branch: string;
  head: string;
  base: string;
  files: FileEntry[];
  branches: string[];
  target?: string;
};

export type Notes = {
  comments: Comment[];
  viewed: Record<string, string>;
  summary: string;
};

export type CommentAnchor = {
  line: number;
  side: string;
  quote: string;
  hash: string;
};

export type LineEditTarget = {
  repo: string;
  mode: string;
  path: string;
  start: number;
  rangeEnd: number;
  blankLine: boolean;
};

export const comparisons: Record<string, string> = {
  working: "Working changes",
  task: "Task changes",
  turn: "Turn changes",
  unstaged: "Unstaged changes",
  staged: "Staged changes",
  branch: "Compare branch",
  commit: "Git revisions",
};

export const emptyNotes = (): Notes => ({
  comments: [],
  viewed: {},
  summary: "",
});
