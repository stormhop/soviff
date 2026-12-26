import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SmilePlus } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { formatHostedError } from "../hosted-error";
import type { ReviewRequest } from "../ReviewInbox";
import { cardKey, reactionEmoji, shownReactions, type MergeCard, type Reaction } from "./merge-card";

type Change = { action: "add" | "remove"; id: string };

export function MergeReactions({ card, request }: { card: MergeCard; request: ReviewRequest }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const post = useMutation({
    mutationKey: ["review-inbox", "reaction", request],
    networkMode: "always",
    retry: false,
    mutationFn: (change: Change) => api<Reaction[]>("hosted/inbox/reaction", { ...request, ...change }),
    onSuccess: async (reactions) => {
      await client.cancelQueries({ queryKey: cardKey(request) });
      client.setQueryData<MergeCard>(cardKey(request), (current) => current && { ...current, reactions });
    },
    onError: () => void client.invalidateQueries({ queryKey: cardKey(request) }),
  });
  if (card.unavailable.includes("reactions")) return null;
  const toggle = (name: string, mine: boolean) => post.mutate({ action: mine ? "remove" : "add", id: name });
  return (
    <div className="gl-reactions" role="group" aria-label={msg("Reactions")}>
      {shownReactions(card.reactions).map(({ name, users, mine }) => {
        const face = reactionEmoji[name] ?? `:${name}:`;
        const label = users.length ? `${users.join(", ")} · :${name}:` : `:${name}:`;
        return (
          <Hint key={name} label={label}>
            <button
              type="button"
              className="gl-reaction"
              data-reaction={name}
              aria-pressed={mine}
              aria-label={`${face} ${users.length}`}
              disabled={post.isPending}
              onClick={() => toggle(name, mine)}
            >
              <span aria-hidden="true">{face}</span>
              <span>{users.length}</span>
            </button>
          </Hint>
        );
      })}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="icon-sm" variant="outline" aria-label={msg("Add reaction")} disabled={post.isPending}>
            <SmilePlus />
          </Button>
        </PopoverTrigger>
        <PopoverContent tone="panel" align="start" className="gl-reaction-menu" aria-label={msg("Add reaction")}>
          {Object.entries(reactionEmoji).map(([name, face]) => (
            <button
              key={name}
              type="button"
              aria-label={`:${name}:`}
              onClick={() => {
                setOpen(false);
                toggle(name, !!card.reactions.find((item) => item.name === name)?.mine);
              }}
            >
              {face}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      {post.error && (
        <p role="alert" className="w-full text-xs text-destructive">
          {formatHostedError(request.provider, post.error)}
        </p>
      )}
    </div>
  );
}
