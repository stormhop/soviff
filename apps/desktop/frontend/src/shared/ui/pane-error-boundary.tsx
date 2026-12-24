import { Component, type ErrorInfo, type ReactNode } from "react";
import { msg } from "../i18n/use-translate";
import { describeError, logError } from "../lib/problem-report";
import { Button } from "./button";

type State = { message: string; location: string };

export class PaneErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { message: "", location: "" };
  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error), location: window.location.hash };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    logError(describeError(error) + (info.componentStack ?? ""));
  }
  componentDidUpdate() {
    if (this.state.location && this.state.location !== window.location.hash) this.retry();
  }
  retry = () => this.setState({ message: "", location: "" });
  render() {
    if (!this.state.message) return this.props.children;
    return (
      <div role="alert" className="flex h-full min-h-0 w-full flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-ui font-medium">{msg("This part of the window failed")}</p>
        <p className="max-w-md text-xs [overflow-wrap:anywhere] text-muted-foreground select-text">{this.state.message}</p>
        <div className="flex gap-2">
          <Button size="sm" onClick={this.retry}>{msg("Retry")}</Button>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>{msg("Reload")}</Button>
        </div>
      </div>
    );
  }
}
