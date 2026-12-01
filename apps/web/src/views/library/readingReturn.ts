export type LedgerMode = "current" | "history";

export function rememberLibraryReturn(
  scope: string,
  path: string,
  trigger: string,
  mode: LedgerMode,
) {
  window.history.replaceState({
    ...window.history.state,
    libraryReturn: { scope, path, trigger, mode },
  }, "");
}

export function libraryReturnFor(
  state: unknown,
  scope: string,
  path: string,
): { trigger: string; mode: LedgerMode } | null {
  if (typeof state !== "object" || state === null || !("libraryReturn" in state)) return null;
  const saved = state.libraryReturn;
  if (typeof saved !== "object" || saved === null) return null;
  if (!("scope" in saved) || saved.scope !== scope) return null;
  if (!("path" in saved) || saved.path !== path) return null;
  if (!("trigger" in saved) || typeof saved.trigger !== "string") return null;
  if (!("mode" in saved) || (saved.mode !== "current" && saved.mode !== "history")) return null;
  return { trigger: saved.trigger, mode: saved.mode };
}
