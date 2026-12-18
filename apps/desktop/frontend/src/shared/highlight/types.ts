export type HighlightToken = {
  content: string;
  dark?: string;
  light?: string;
  mocha?: string;
  fontStyle?: number;
};

export type HighlightLine = HighlightToken[];

export type HighlightRequest = {
  id: number;
  code: string;
  lang: string;
};

export type HighlightResponse =
  | {
      id: number;
      lines: HighlightLine[];
    }
  | {
      id: number;
      error: string;
    };
