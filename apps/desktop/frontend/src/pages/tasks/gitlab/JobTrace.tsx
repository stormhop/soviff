import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowDownToLine, ArrowUp, Search, WrapText, X } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Input } from "../../../shared/ui/input";
import { TaskIconButton } from "../TaskMarkdown";
import { traceMatches } from "./pipelines";

function traceContent(text: string, truncated: boolean) {
  if (text.length > 80_000) return text;
  const lines = text.split("\n");
  if (lines.length > 1000) return text;
  return lines.map((line, index) => {
    const tone = /^\s*(?:\[[^\]]+\]\s*)?(?:FAIL(?:ED|URE)?|ERROR|FATAL|✗|×|✖)\b/i.test(line)
      ? "failed"
      : /^\s*(?:PASS(?:ED)?|OK|SUCCESS)\b/i.test(line)
        ? "passed"
        : /^\s*(?:WARN(?:ING)?)\b/i.test(line)
          ? "warning"
          : /^\$ /.test(line)
            ? "command"
            : undefined;
    return (
      <span className="gl-log-line" data-level={tone} key={index} data-n={truncated ? undefined : index + 1}>
        {line}
        {index + 1 < lines.length && "\n"}
      </span>
    );
  });
}

export function JobTrace({
  text,
  truncated,
  positions,
  jobId,
}: {
  text: string;
  truncated: boolean;
  positions: Map<number, number>;
  jobId: number;
}) {
  const log = useRef<HTMLPreElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [wrap, setWrap] = useState(true);
  const [search, setSearch] = useState("");
  const [index, setIndex] = useState(0);
  const follow = useRef(!positions.has(jobId));
  useLayoutEffect(() => {
    if (log.current && positions.has(jobId)) log.current.scrollTop = positions.get(jobId)!;
  }, [positions, jobId]);
  const content = useMemo(() => traceContent(text, truncated), [text, truncated]);
  const matches = useMemo(() => traceMatches(text, search), [text, search]);
  const selected = Math.min(index, matches.length - 1);
  const offset = matches[selected];
  function step(direction: number) {
    if (matches.length) setIndex((selected + direction + matches.length) % matches.length);
  }
  function clear() {
    setSearch("");
    setIndex(0);
    input.current?.focus();
  }
  useLayoutEffect(() => {
    const node = log.current;
    if (!node || !node.clientHeight) return;
    if (search) {
      node.querySelector("mark")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else if (follow.current) node.scrollTop = node.scrollHeight;
  }, [text, offset, search, wrap]);
  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (!input.current?.offsetWidth) return;
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      if (event.code !== "KeyF" && event.key.toLowerCase() !== "f") return;
      if (event.target instanceof Element && event.target.closest(".task-agent-panel, [inert], [contenteditable=true]"))
        return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], .settings-layout')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);
  return (
    <>
      <div className="gl-log-tools">
        <Search />
        <Input
          surface="embedded"
          className="h-6 flex-1 text-xs"
          aria-label={msg("Find in log")}
          placeholder={msg("Find in log")}
          ref={input}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.stopPropagation();
              clear();
            }
            if (e.key === "Enter") {
              e.preventDefault();
              step(e.shiftKey ? -1 : 1);
            }
          }}
        />
        {search && (
          <>
            <span role="status">
              {selected + 1} / {matches.length}
            </span>
            <TaskIconButton label={msg("Previous match")} disabled={!matches.length} onClick={() => step(-1)}>
              <ArrowUp />
            </TaskIconButton>
            <TaskIconButton label={msg("Next match")} disabled={!matches.length} onClick={() => step(1)}>
              <ArrowDown />
            </TaskIconButton>
            <TaskIconButton label={msg("Clear search")} onClick={clear}>
              <X />
            </TaskIconButton>
          </>
        )}
        <TaskIconButton label={msg("Wrap long lines")} pressed={wrap} onClick={() => setWrap(!wrap)}>
          <WrapText />
        </TaskIconButton>
        <TaskIconButton
          label={msg("Jump to end of log")}
          onClick={() => {
            follow.current = true;
            if (log.current) log.current.scrollTop = log.current.scrollHeight;
          }}
        >
          <ArrowDownToLine />
        </TaskIconButton>
      </div>
      <pre
        ref={log}
        className="scrollbar-sleek"
        data-wrap={wrap}
        tabIndex={0}
        aria-label={msg("Job log")}
        onScroll={(e) => {
          const node = e.currentTarget;
          if (!node.clientHeight) return;
          follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 36;
          if (follow.current) positions.delete(jobId);
          else positions.set(jobId, node.scrollTop);
        }}
      >
        {offset === undefined ? (
          content
        ) : (
          <>
            {text.slice(0, offset)}
            <mark>{text.slice(offset, offset + search.length)}</mark>
            {text.slice(offset + search.length)}
          </>
        )}
      </pre>
    </>
  );
}
