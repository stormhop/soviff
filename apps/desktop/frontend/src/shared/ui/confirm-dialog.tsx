import { msg } from "../i18n/use-translate";
import { create } from "zustand";
import { useState } from "react";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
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
  option?: { label: string; onConfirm: () => void };
  alternative?: { label: string; onConfirm: () => void };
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
  return <Confirmation request={request} />;
}

function Confirmation({ request }: { request: ConfirmRequest }) {
  const [checked, setChecked] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          setChecked(false);
          settle(false);
        }
      }}
    >
      <DialogContent
        size="confirm"
        initialFocus="cancel"
        {...(request.description ? {} : { "aria-describedby": undefined })}
      >
        <DialogTitle>{request.title}</DialogTitle>
        {request.description && (
          <DialogDescription className="whitespace-pre-line [overflow-wrap:anywhere]">
            {request.description}
          </DialogDescription>
        )}
        {request.option && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={checked} onCheckedChange={(value) => setChecked(value === true)} />
            {request.option.label}
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" data-dialog-cancel onClick={() => {
            setChecked(false);
            settle(false);
          }}>{msg("Cancel")}</Button>
          {request.alternative && (
            <Button variant="outline" onClick={() => {
              request.alternative?.onConfirm();
              setChecked(false);
              settle(true);
            }}>{request.alternative.label}</Button>
          )}
          <Button
            variant={request.destructive ? "destructive" : "default"}
            onClick={() => {
              if (checked) request.option?.onConfirm();
              setChecked(false);
              settle(true);
            }}
          >
            {request.confirmLabel ?? msg("OK")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
