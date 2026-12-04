import { create } from "zustand";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "./dialog";

type ConfirmRequest = {
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  resolve: (value: boolean) => void;
};

const useConfirmStore = create<{ queue: ConfirmRequest[] }>(() => ({
  queue: [],
}));

export function confirmAction(
  request: Omit<ConfirmRequest, "resolve">,
): Promise<boolean> {
  return new Promise((resolve) =>
    useConfirmStore.setState((s) => ({
      queue: [...s.queue, { ...request, resolve }],
    })),
  );
}

function settle(value: boolean) {
  const [head, ...rest] = useConfirmStore.getState().queue;
  if (!head) return;
  useConfirmStore.setState({ queue: rest });
  head.resolve(value);
}

export function ConfirmDialogHost() {
  const request = useConfirmStore((s) => s.queue[0]);
  if (!request) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
    >
      <DialogContent
        size="confirm"
        initialFocus="cancel"
        {...(request.description ? {} : { "aria-describedby": undefined })}
      >
        <DialogTitle>{request.title}</DialogTitle>
        {request.description && (
          <DialogDescription>{request.description}</DialogDescription>
        )}
        <DialogFooter>
          <Button variant="outline" data-dialog-cancel onClick={() => settle(false)}>
            Cancel
          </Button>
          <Button
            variant={request.destructive ? "destructive" : "default"}
            onClick={() => settle(true)}
          >
            {request.confirmLabel ?? "OK"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
