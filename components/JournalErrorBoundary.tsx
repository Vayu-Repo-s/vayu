"use client";

import { Button } from "@/components/ui/button";
import { Component, type ReactNode } from "react";
import { PageHeader, ViewBody } from "@/components/PageHeader";
import { formatConvexError } from "@/lib/vayu";

export class JournalErrorBoundary extends Component<
  { children: ReactNode; label: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      const card = (
        <section className="tw grid gap-3 rounded-lg border border-border bg-card-elevated p-4 text-card-foreground">
          <h2 className="m-0 text-[15px] font-semibold text-foreground">
            {this.props.label} couldn’t load
          </h2>
          <div
            className="rounded-lg border border-loss/25 bg-loss-soft px-3 py-2 text-xs text-loss wrap-anywhere"
            role="alert"
          >
            {formatConvexError(this.state.error)}
          </div>
          <div>
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => this.setState({ error: null })}
            >
              Try again
            </Button>
          </div>
        </section>
      );
      if (
        this.props.label === "Live dashboard" ||
        this.props.label === "Review"
      ) {
        return (
          <>
            <PageHeader title={this.props.label} variant="compact" />
            <ViewBody>{card}</ViewBody>
          </>
        );
      }
      return card;
    }
    return this.props.children;
  }
}
