import { getArchivedSplits, getSplitArchiveOrigin, getSplitByUuid, getUnits, setSplitArchivedAt } from "../db/queries";
import { flushOutbox, syncCoachState } from "../api/outbox";
import type { SplitUndo } from "./proposalTypes";

export interface ArchivedSplitItem {
  id: number;
  uuid: string;
  name: string;
  archivedAt: string;
  units: number;
  /** The Coach proposal that archived it, when that is how it got here. */
  origin: { proposalId: string; replacedBy: string | null; undoable: boolean } | null;
}

/** Archived splits, newest first, with what archived each (S9). Local data only. */
export function listArchivedSplits(): ArchivedSplitItem[] {
  return getArchivedSplits().map((s) => {
    const o = getSplitArchiveOrigin(s.uuid);
    let origin: ArchivedSplitItem["origin"] = null;
    if (o) {
      let replacedBy: string | null = null;
      try {
        const undo = JSON.parse(o.undo_json) as SplitUndo;
        replacedBy = getSplitByUuid(undo.createdSplitUuid)?.name ?? null;
      } catch {
        // Unreadable undo data: no name to show.
      }
      origin = { proposalId: o.proposal_id, replacedBy, undoable: !o.reverted_at };
    }
    return { id: s.id, uuid: s.uuid, name: s.name, archivedAt: s.archived_at ?? "", units: getUnits(s.id).length, origin };
  });
}

/** Brings an archived split back to the schedule and tells the server the routine changed. */
export function restoreArchivedSplit(splitId: number): void {
  setSplitArchivedAt(splitId, null);
  syncCoachState();
  void flushOutbox();
}
