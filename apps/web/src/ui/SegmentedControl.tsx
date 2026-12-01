import * as RadixRadio from "@radix-ui/react-radio-group";
import { cn } from "./cn";

export interface SegmentedControlProps {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  "aria-label": string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * An immediate, mutually exclusive choice for a mode or view setting.
 */
export function SegmentedControl({
  value,
  onChange,
  options,
  size = "md",
  className,
  ...rest
}: SegmentedControlProps) {
  return (
    <RadixRadio.Root
      value={value}
      onValueChange={onChange}
      aria-label={rest["aria-label"]}
      orientation="horizontal"
      loop
      className={cn(
        "inline-flex max-w-full items-stretch overflow-hidden rounded-2 border border-line-2 bg-surface",
        className,
      )}
    >
      {options.map((opt, i) => (
        <RadixRadio.Item
          key={opt.value}
          value={opt.value}
          disabled={opt.disabled}
          className={cn(
            "px-3 py-0.5 text-13 font-medium text-ink-2 transition-colors duration-120 ease-out",
            size === "sm" ? "min-h-7" : "min-h-8",
            i > 0 && "border-l border-line",
            "hover:not-disabled:not-data-[state=checked]:bg-hover",
            "data-[state=checked]:bg-accent-soft data-[state=checked]:text-accent",
            "disabled:cursor-not-allowed disabled:opacity-45",
          )}
        >
          {opt.label}
        </RadixRadio.Item>
      ))}
    </RadixRadio.Root>
  );
}
