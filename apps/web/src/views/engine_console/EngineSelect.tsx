import { ChevronDown } from "lucide-react";
import { forwardRef, type SelectHTMLAttributes } from "react";

interface EngineSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
}

/** Keep the operating system's picker on small screens and draw the trigger in engine colors. */
export const EngineSelect = forwardRef<HTMLSelectElement, EngineSelectProps>(function EngineSelect(
  { label, children, ...props },
  ref,
) {
  return (
    <label className="engine-select">
      <span>{label}</span>
      <span className="engine-select__field">
        <select ref={ref} {...props}>{children}</select>
        <ChevronDown size={16} aria-hidden />
      </span>
    </label>
  );
});
