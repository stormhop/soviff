import { useState } from "react";
import { api } from "../../../shared/api/client";
import { reportError } from "../../../shared/api/activity";
import { msg } from "../../../shared/i18n/use-translate";

export function ApprovalButtons({
  id,
  question,
  options = [],
  open,
}: {
  id: string;
  question: boolean;
  options?: string[];
  open: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  async function respond(decision: string) {
    setBusy(true);
    try {
      await api("approval/respond", { id, decision });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="activity-actions">
      {question ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (choice || answer.trim())
              void respond("answer:" + (choice || answer.trim()));
          }}
        >
          {options.map((option) => (
            <button
              type="button"
              className="activity-option"
              key={option}
              aria-pressed={choice === option}
              onClick={() => {
                setChoice(option);
                setAnswer("");
              }}
            >
              {option}
            </button>
          ))}
          <input
            placeholder={msg("Your answer")}
            aria-label={msg("Your answer")}
            value={answer}
            onChange={(e) => {
              setAnswer(e.target.value);
              setChoice("");
            }}
          />
          <button type="submit" disabled={busy || (!choice && !answer.trim())}>
            {msg("Submit")}
          </button>
          <button type="button" onClick={open}>
            {msg("Open chat")}
          </button>
        </form>
      ) : (
        <button disabled={busy} onClick={() => void respond("allow")}>
          {msg("Allow")}
        </button>
      )}
      <button disabled={busy} onClick={() => void respond("deny")}>
        {question ? msg("Skip") : msg("Deny")}
      </button>
    </div>
  );
}
