import { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "expo-router";
import { getConnection, needsRepairing, subscribeCoach } from "@/api/connection";
import type { Connection } from "@/api/connection";
import { countPendingOutbox, getMeta, listDeadOutbox, listPendingOutbox } from "@/db/queries";
import type { OutboxRow } from "@/db/queries";

export interface CoachState {
  connection: Connection | null;
  /** The server rejected the token: the user has to pair again. */
  needsRepair: boolean;
  pending: number;
  /** A pending item already failed at least once (no connection, server down). */
  queuedOffline: boolean;
  dead: OutboxRow[];
  lastSync: string | null;
}

function read(): CoachState {
  const connection = getConnection();
  return {
    connection,
    needsRepair: needsRepairing(),
    pending: connection ? countPendingOutbox() : 0,
    queuedOffline: connection ? listPendingOutbox().some((i) => i.attempts > 0) : false,
    dead: connection ? listDeadOutbox() : [],
    lastSync: getMeta("coach.last_sync"),
  };
}

/** Coach connection + outbox, re-read on focus and whenever the Coach state changes. */
export function useCoachState(): CoachState & { refresh: () => void } {
  const [state, setState] = useState<CoachState>(read);
  const refresh = useCallback(() => setState(read()), []);
  useEffect(() => subscribeCoach(refresh), [refresh]);
  useFocusEffect(refresh);
  return { ...state, refresh };
}
