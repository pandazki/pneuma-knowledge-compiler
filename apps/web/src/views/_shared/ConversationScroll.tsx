import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "@/lib/useT";
import { Button } from "@/ui/Button";
import { ScrollRegion } from "@/ui/ScrollRegion";
import { cn } from "@/ui/cn";

const END_TOLERANCE_PX = 24;

export function ConversationScroll({ children, revision, label, className }: {
  children: ReactNode;
  revision: number;
  label: string;
  className?: string;
}) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const following = useRef(true);

  function updateFollowing(next: boolean) {
    following.current = next;
    setAtEnd(next);
  }

  // A streamed update can grow the transcript after the last scroll measurement.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [revision]);

  return (
    <div className={cn("relative flex min-h-0 flex-1 flex-col max-lg:max-h-[52dvh]", className)}>
      <ScrollRegion
        ref={scroller}
        className="flex-1 [&>.scroll-region]:focus-visible:shadow-none [&>.scroll-region]:focus-visible:outline-offset-[-1px]"
        tabIndex={0}
        role="region"
        aria-label={label}
        onScroll={(event) => {
          const el = event.currentTarget;
          updateFollowing(el.scrollHeight - el.scrollTop - el.clientHeight <= END_TOLERANCE_PX);
        }}
      >
        <div>{children}</div>
      </ScrollRegion>
      {!atEnd && (
        <Button
          type="button"
          size="sm"
          className="absolute right-3 bottom-2 shadow-overlay"
          onClick={() => {
            const el = scroller.current;
            if (!el) return;
            el.focus({ preventScroll: true });
            el.scrollTop = el.scrollHeight;
            updateFollowing(true);
          }}
        >
          <ChevronDown size={13} aria-hidden />
          {t("common.latestMessages")}
        </Button>
      )}
    </div>
  );
}
