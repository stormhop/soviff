import { createContext, useContext, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

type IntegrationCardPresentation = "default" | "setup-guide";

const IntegrationCardPresentationContext =
  createContext<IntegrationCardPresentation>("default");

export function IntegrationCardPresentationProvider(props: {
  value: IntegrationCardPresentation;
  children: ReactNode;
}) {
  return (
    <IntegrationCardPresentationContext.Provider value={props.value}>
      {props.children}
    </IntegrationCardPresentationContext.Provider>
  );
}

export function useIntegrationCardPresentation(): IntegrationCardPresentation {
  return useContext(IntegrationCardPresentationContext);
}

export function useIntegrationCardShellClass(className?: string): string {
  const presentation = useIntegrationCardPresentation();
  return cn(
    presentation === "setup-guide"
      ? "bg-transparent px-0 py-3"
      : "rounded-xl border border-border bg-card px-4 py-3.5 shadow-xs",
    className,
  );
}

export function useIntegrationSubordinateRowClass(className?: string): string {
  const presentation = useIntegrationCardPresentation();
  return cn(
    presentation === "setup-guide"
      ? "border-t border-border/40 px-0 py-2 first:border-t-0"
      : "rounded-md border border-border/50 bg-muted/50 px-3 py-2",
    className,
  );
}

export function useIntegrationCommandRowClass(): string {
  const presentation = useIntegrationCardPresentation();
  return cn(
    "flex items-center gap-2 font-mono text-xs",
    presentation === "setup-guide"
      ? "border-t border-border/40 px-0 py-2"
      : "rounded-md border border-border/50 bg-muted/50 px-3 py-2",
  );
}

export type IntegrationCardStatusTone = "connected" | "attention" | "neutral";

const STATUS_DOT_CLASSES: Record<IntegrationCardStatusTone, string> = {
  connected: "bg-status-success",
  attention: "bg-status-warning",
  neutral: "bg-muted-foreground",
};

export function IntegrationCardShell(props: {
  icon: ReactNode;
  name: string;
  description: ReactNode;
  statusLabel: string;
  statusTone: IntegrationCardStatusTone;
  checking?: boolean;
  className?: string;
  settingsSectionId?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const shellClass = useIntegrationCardShellClass(props.className);
  const status = props.checking ? (
    <span className="inline-flex h-6 items-center justify-center px-1">
      <LoaderCircle className="size-4 shrink-0 animate-spin text-muted-foreground" />
    </span>
  ) : (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 text-xs text-foreground" data-status-tone={props.statusTone}>
      <span aria-hidden className={cn("size-1.5 rounded-full", STATUS_DOT_CLASSES[props.statusTone])} />
      {props.statusLabel}
    </span>
  );

  return (
    <div className={shellClass} data-settings-section={props.settingsSectionId}>
      <div className="flex flex-wrap items-start gap-3">
        <span className="shrink-0 text-muted-foreground">{props.icon}</span>
        <div className="min-w-0 flex-1 basis-[16rem] space-y-0.5">
          <p className="text-sm font-medium">{props.name}</p>
          <p className="text-xs text-muted-foreground">{props.description}</p>
        </div>
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          {props.actions}
          {status}
        </div>
      </div>
      {props.children}
    </div>
  );
}

export function IntegrationCardDetails(props: {
  className?: string;
  children: ReactNode;
}) {
  const presentation = useIntegrationCardPresentation();
  return (
    <div
      className={cn(
        presentation === "setup-guide"
          ? "mt-2.5 space-y-2 pl-8 empty:hidden"
          : "mt-4 space-y-2 border-t border-border/60 pt-4",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}
