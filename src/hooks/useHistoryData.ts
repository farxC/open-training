import { useCallback, useState } from "react";
import { getSessionGroupBreakdown, getStrengthSessionMaxes } from "@/db/queries";
import type { SessionGroupCount } from "@/db/queries";
import { muscleGroupLabel } from "@/data/muscleGroups";
import { sessionRecordEvents } from "@/utils/sessionRecords";
import type { RecordEvent } from "@/utils/sessionRecords";

export interface HistoryData {
  /** Per session, every primary group in the order it entered (0-set groups too). */
  groupsBySession: Map<number, SessionGroupCount[]>;
  /** Labels of those groups, for the session name. */
  groupLabelsBySession: Map<number, string[]>;
  recordCountBySession: Map<number, number>;
  latestRecords: RecordEvent[];
}

function load(): HistoryData {
  const groupsBySession = new Map<number, SessionGroupCount[]>();
  const groupLabelsBySession = new Map<number, string[]>();
  for (const row of getSessionGroupBreakdown()) {
    const list = groupsBySession.get(row.session_id) ?? [];
    list.push(row);
    groupsBySession.set(row.session_id, list);
    const labels = groupLabelsBySession.get(row.session_id) ?? [];
    labels.push(muscleGroupLabel(row.muscle_group));
    groupLabelsBySession.set(row.session_id, labels);
  }
  const { recordCountBySession, latestRecords } = sessionRecordEvents(getStrengthSessionMaxes());
  return { groupsBySession, groupLabelsBySession, recordCountBySession, latestRecords };
}

/**
 * What the history screen needs beyond `getSessions`: the groups of each
 * session and the records, both read once per focus (two batch queries).
 */
export function useHistoryData() {
  const [data, setData] = useState<HistoryData>(load);
  const refresh = useCallback(() => setData(load()), []);
  return { ...data, refresh };
}
