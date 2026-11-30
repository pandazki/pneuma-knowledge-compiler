import { useState } from "react";
import { create } from "zustand";
import type { IngestResult, OfficialImportResult } from "@/lib/api";
import { useApp } from "@/lib/store";
import type { OfficialSourceKind } from "./officialSources";
import type { OwnerTurnDraft } from "./ownerStatement";

export type IntakeChoice = "document" | "owner" | OfficialSourceKind;

export interface DocumentReceipt {
  title: string;
  result: IngestResult;
}

export interface DocumentDraft {
  title: string;
  text: string;
  file: File | null;
  archetype: string;
  sourceClass: string;
  receipt: DocumentReceipt | null;
}

interface StatementDraft {
  turns: OwnerTurnDraft[];
  receipt: OfficialImportResult | null;
}

interface ContractDraft {
  kind: OfficialSourceKind;
  raw: string;
  file: File | null;
  receipt: OfficialImportResult | null;
}

type Drafts = {
  document: DocumentDraft;
  owner: StatementDraft;
} & Record<OfficialSourceKind, ContractDraft>;

interface IntakeDraftState {
  choice: IntakeChoice | null;
  drafts: Partial<Drafts>;
  sending: Partial<Record<IntakeChoice, boolean>>;
}

/** The current sitting's drafts survive chapter navigation in memory only. */
export const useIntakeDrafts = create<IntakeDraftState>(() => ({
  choice: null,
  drafts: {},
  sending: {},
}));

useApp.subscribe((next, previous) => {
  if (next.identityEpoch !== previous.identityEpoch) {
    useIntakeDrafts.setState({ choice: null, drafts: {}, sending: {} });
  }
});

export function useIntakeDraft<K extends IntakeChoice>(
  kind: K,
  identityEpoch: number,
  initial: () => Drafts[K],
) {
  const [empty] = useState(initial);
  const draft = useIntakeDrafts((state) => state.drafts[kind]) ?? empty;
  const sending = useIntakeDrafts((state) => Boolean(state.sending[kind]));

  function update(patch: Partial<Drafts[K]> | ((current: Drafts[K]) => Partial<Drafts[K]>)) {
    if (useApp.getState().identityEpoch !== identityEpoch) return;
    useIntakeDrafts.setState((state) => {
      const current = state.drafts[kind] ?? empty;
      const changes = typeof patch === "function" ? patch(current) : patch;
      return { drafts: { ...state.drafts, [kind]: { ...current, ...changes } } };
    });
  }

  // A confirmed write may still be in flight when the reader returns to this editor.
  function startSending() {
    if (useApp.getState().identityEpoch !== identityEpoch ||
        useIntakeDrafts.getState().sending[kind]) return false;
    useIntakeDrafts.setState((state) => ({ sending: { ...state.sending, [kind]: true } }));
    return true;
  }

  function finishSending() {
    if (useApp.getState().identityEpoch !== identityEpoch) return;
    useIntakeDrafts.setState((state) => ({ sending: { ...state.sending, [kind]: false } }));
  }

  return { draft, update, sending, startSending, finishSending };
}
