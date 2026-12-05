"use client";

import { formatShortDate, isIsoDate, todayIst } from "@/lib/vayu";
import { cn } from "@/lib/utils";

export interface ReviewQuestionRef {
  weekOf: string;
  question: string;
}

/**
 * Formats a Monday IST date (`YYYY-MM-DD`) as `"Week of 23 Nov"`, adding the
 * year when it differs from the current IST year.
 */
export function formatReviewWeekLabel(weekOf: string): string | null {
  if (!isIsoDate(weekOf)) return null;
  const dayMonth = formatShortDate(weekOf).replace(/^[A-Za-z]+\s+/, "");
  const currentYear = todayIst().slice(0, 4);
  const year = weekOf.slice(0, 4);
  return year === currentYear
    ? `Week of ${dayMonth}`
    : `Week of ${dayMonth} ${year}`;
}

/**
 * Quiet context line shown above a note's body when it answers a weekly review
 * "why" prompt (`NoteView.reviewQuestion`, backend.md §7.1 & §7.16).
 */
export function ReviewQuestionNote({
  reviewQuestion,
  compact = false,
  className,
}: {
  reviewQuestion: ReviewQuestionRef | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  const question = reviewQuestion?.question.trim();
  if (!reviewQuestion || !question) return null;

  const weekLabel = formatReviewWeekLabel(reviewQuestion.weekOf);

  return (
    <p
      title={question}
      className={cn(
        "tw m-0 min-w-0 line-clamp-2 border-l-2 border-border pl-2.5 text-xs leading-snug text-muted-foreground wrap-anywhere",
        compact ? "border-border/80 pl-2 text-[11.5px]" : "py-0.5",
        className,
      )}
    >
      <span className="font-medium text-foreground/75">Week review</span>
      {weekLabel && (
        <>
          {" "}
          <span className="text-muted-foreground/85">
            (
            <time
              dateTime={reviewQuestion.weekOf}
              title={`Week starting ${reviewQuestion.weekOf} (IST)`}
            >
              {weekLabel}
            </time>
            )
          </span>
        </>
      )}
      {" · "}
      <span>{question}</span>
    </p>
  );
}
