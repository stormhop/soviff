import { msg as en } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { formatHostedError } from "../hosted-error";
import type { ReviewRequest } from "../ReviewInbox";

export function LoadError({ request, error, retry }: { request: ReviewRequest; error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-2 p-4 text-ui text-destructive">
      {formatHostedError(request.provider, error)}
      <Button size="xs" variant="outline" onClick={retry}>
        {en("Retry")}
      </Button>
    </div>
  );
}
