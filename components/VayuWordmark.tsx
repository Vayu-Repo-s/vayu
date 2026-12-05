"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";

/** Vayu wordmark (text only, no symbol) used in standalone headers and auth screens. */
export function VayuWordmark({
  href,
  className,
}: {
  href?: string;
  className?: string;
}) {
  const inner = (
    <>
      vayu<span className="text-primary">.</span>
    </>
  );

  const classes = cn(
    "tw inline-flex items-center text-lg font-semibold tracking-tight text-foreground no-underline",
    className,
  );

  if (href) {
    return (
      <Link href={href} className={classes} aria-label="Vayu home">
        {inner}
      </Link>
    );
  }

  return (
    <span aria-label="Vayu" className={classes}>
      {inner}
    </span>
  );
}
