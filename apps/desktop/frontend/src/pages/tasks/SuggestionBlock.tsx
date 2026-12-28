import { createContext, useContext } from "react";
import { Check, LoaderCircle, Sparkles } from "lucide-react";
import { detectLanguageFromPath } from "../../shared/highlight/languages";
import { useHighlightedLines } from "../../shared/highlight/client";
import { renderHighlightTokens } from "../../shared/highlight/render";
import { msg } from "../../shared/i18n/english";
import { Button } from "../../shared/ui/button";
import { TaskCopyButton } from "./TaskMarkdown";

export type Suggestion = { id: number; line: number; from: string; to: string; applied: boolean; canApply: boolean };
type Suggestions = { path: string; items: Suggestion[]; pending?: number; apply?: (id: number) => void };

export const ReviewSuggestions = createContext<Suggestions | null>(null);

const linesOf = (text: string) => (text ? text.replace(/\n$/, "").split("\n") : []);

function Lines({ code, language, sign, first }: { code: string[]; language: string; sign: "+" | "-"; first?: number }) {
  const tokens = useHighlightedLines(code.join("\n"), language);
  return code.map((line, index) => (
    <div key={index} className="gl-suggestion-line" data-sign={sign}>
      <span aria-hidden>{first ? first + index : ""}</span>
      <span aria-hidden>{sign === "+" ? "+" : "−"}</span>
      <code>{renderHighlightTokens(tokens?.[index], line)}{line ? "" : "\u00a0"}</code>
    </div>
  ));
}

export function SuggestionBlock({ code }: { code: string }) {
  const review = useContext(ReviewSuggestions);
  const item = review?.items.find((item) => item.to.trimEnd() === code.trimEnd());
  const language = detectLanguageFromPath(review?.path);
  const busy = !!item && review?.pending === item.id;
  return (
    <div className="gl-suggestion">
      <div className="gl-suggestion-head">
        <Sparkles />
        <span className="flex-1 truncate font-medium">{msg("Suggested change")}</span>
        <TaskCopyButton text={code} />
        {item?.applied ? (
          <span className="gl-state" data-tone="success"><Check />{msg("Applied")}</span>
        ) : (
          item?.canApply && review?.apply && (
            <Button size="xs" variant="outline" disabled={review.pending != null} onClick={() => review.apply!(item.id)}>
              {busy && <LoaderCircle className="animate-spin" />}
              {msg("Apply")}
            </Button>
          )
        )}
      </div>
      <div className="gl-suggestion-code scrollbar-sleek">
        {item && <Lines code={linesOf(item.from)} language={language} sign="-" first={item.line} />}
        <Lines code={linesOf(code)} language={language} sign="+" first={item?.line} />
      </div>
    </div>
  );
}
