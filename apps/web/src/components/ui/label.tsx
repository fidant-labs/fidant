import type { ComponentProps } from "preact";
import { cn } from "../../lib/cn.ts";

function Label({
  className,
  wrap,
  ...props
}: ComponentProps<"label"> & {
  /** For words that may take several lines beside a checkbox. */
  wrap?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: htmlFor or the wrapped control comes in props.
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        wrap && "items-start leading-snug",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
