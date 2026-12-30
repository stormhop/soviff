import { useState } from "react";
import { SmilePlus } from "lucide-react";
import { msg } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";

export const githubEmoji: Record<string, string> = {
  THUMBS_UP: "👍",
  THUMBS_DOWN: "👎",
  LAUGH: "😄",
  HOORAY: "🎉",
  CONFUSED: "😕",
  HEART: "❤️",
  ROCKET: "🚀",
  EYES: "👀",
};

export type ItemReaction = { name: string; count: number; mine: boolean; users?: string[] };

export function ReactionPicker({ faces, busy, onPick }: { faces: Record<string, string>; busy: boolean; onPick: (name: string) => void }) {
  const [open, show] = useState(false);
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger asChild>
        <Button size="icon-xs" variant="ghost-muted" aria-label={msg("Add reaction")} disabled={busy}>
          <SmilePlus />
        </Button>
      </PopoverTrigger>
      <PopoverContent tone="panel" align="start" className="gl-reaction-menu" aria-label={msg("Add reaction")}>
        {Object.entries(faces).map(([name, face]) => (
          <button
            type="button"
            key={name}
            data-reaction={name}
            aria-label={`:${name}:`}
            disabled={busy}
            onClick={() => {
              show(false);
              onPick(name);
            }}
          >
            {face}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function ReactionBar({
  values,
  faces,
  busy,
  error,
  onToggle,
}: {
  values: ItemReaction[];
  faces: Record<string, string>;
  busy: boolean;
  error?: string;
  onToggle: (name: string, mine: boolean) => void;
}) {
  const toggle = (name: string) => onToggle(name, !!values.find((item) => item.name === name)?.mine);
  return (
    <div className="gl-reactions pull-reactions" role="group" aria-label={msg("Reactions")}>
      <ReactionPicker faces={faces} busy={busy} onPick={toggle} />
      {values.map(({ name, count, mine, users }) => (
        <Hint key={name} label={users?.join(", ")}>
          <button
            type="button"
            className="gl-reaction"
            data-reaction={name}
            aria-pressed={mine}
            onClick={() => toggle(name)}
            disabled={busy}
          >
            {faces[name] ?? `:${name}:`} {count}
          </button>
        </Hint>
      ))}
      {error && (
        <p role="alert" className="w-full text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
