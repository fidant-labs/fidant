import type { ComponentProps } from "preact";
import { cn } from "../../lib/cn.ts";

function Card({
  className,
  size = "default",
  ...props
}: ComponentProps<"div"> & {
  /** `lg` keeps the page's text size, for a card with a question or an offer to read before a choice. */
  size?: "default" | "sm" | "lg";
}) {
  return (
    <div
      data-slot="card"
      data-size={size}
      className={cn(
        "flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-[>img:first-child]:pt-0 data-[size=lg]:text-base data-[size=sm]:[--card-spacing:--spacing(3)] *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
        className,
      )}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="card-content" className={cn("px-(--card-spacing)", className)} {...props} />
  );
}

export { Card, CardContent };
