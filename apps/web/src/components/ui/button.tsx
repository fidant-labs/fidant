import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "preact";
import { cn } from "../../lib/cn.ts";

const buttonVariants = cva(
  "inline-flex max-w-full shrink-0 items-center justify-center rounded-lg border border-transparent text-sm font-medium transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/80",
        outline:
          "border-border bg-background bg-clip-padding hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-clip-padding bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "bg-clip-padding hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-fit min-h-8 gap-1.5 px-2.5 py-1",
        sm: "h-fit min-h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 py-0.5 text-[0.8rem] [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-fit min-h-12 gap-2 px-6 py-1 text-base",
        icon: "size-8",
      },
      /** A label with a name in it, which may be one long word. */
      wrap: {
        true: "wrap-anywhere",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  wrap,
  type = "button",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size, wrap, className }))}
      {...props}
    />
  );
}

/** A held key's repeats do nothing: focus moves on after a press, and the repeats would press what took it. */
function dropRepeat(event: KeyboardEvent) {
  if (event.repeat) {
    event.preventDefault();
  }
}

export { Button, buttonVariants, dropRepeat };
