import { useState } from "react";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";

export function OpenDefaultAppButton({
  workspaceId,
  path,
}: {
  workspaceId: string;
  path: string;
}) {
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);

  async function handleOpen() {
    setOpening(true);
    setFailed(false);
    try {
      await api("fs/open-default", { workspaceId, path });
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={opening}
        onClick={() => void handleOpen()}
      >
        {msg("Open with default app")}
      </Button>
      {failed && (
        <p className="text-xs text-muted-foreground" role="alert">
          {msg("No app on this computer opened this file.")}
        </p>
      )}
    </div>
  );
}
