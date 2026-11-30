import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSource } from "@/lib/api";
import {
  claimTitleLookups,
  emptyTitleCache,
  recordTitle,
  rememberTitles,
  type TitleCache,
  type TitleSeed,
} from "@/lib/sourceTitles";

/**
 * `source_id → title` for the ids a page is about to print, fetched one at a time and only
 * once each (`lib/sourceTitles`). Shared by Recall, Ask and Process, which all show source
 * ids they did not list.
 *
 * The cache lives for the life of the mounted view and is dropped when the user changes — a
 * title is a per-user fact, and carrying one across a user switch is exactly the kind of
 * cross-tenant leak I1 exists to prevent.
 */
export function useSourceTitles(userId: string | null, ids: readonly string[]) {
  const cache = useMemo(() => emptyTitleCache(), [userId]);
  const mounted = useRef<TitleCache | null>(null);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((n) => n + 1), []);

  useEffect(() => {
    mounted.current = cache;
    return () => { mounted.current = null; };
  }, [cache]);

  const wanted = JSON.stringify(ids);
  useEffect(() => {
    if (!userId) return;
    const missing = claimTitleLookups(cache, JSON.parse(wanted) as string[]);
    for (const id of missing) {
      getSource(userId, id)
        .then((detail) => {
          if (mounted.current !== cache) return;
          recordTitle(cache, id, detail.title);
          bump();
        })
        .catch(() => {
          /* The source id remains a usable label when the title is unavailable. */
        });
    }
  }, [userId, cache, wanted, bump]);

  const remember = useCallback(
    (rows: readonly TitleSeed[]) => {
      if (mounted.current === cache && rememberTitles(cache, rows)) bump();
    },
    [cache, bump],
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const titles = useMemo(() => ({ ...cache.titles }), [cache, version]);

  return { titles, remember };
}
