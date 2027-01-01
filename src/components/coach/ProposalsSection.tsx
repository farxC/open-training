import { useCallback, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { ActionButton } from "@/components/ui/ActionButton";
import { confirmAction, notify } from "@/components/AppModal";
import { CARD, CardRow, SectionLabel } from "@/components/coach/CoachUi";
import { coach } from "@/api/coach";
import { flushOutbox } from "@/api/outbox";
import { undoProposal } from "@/coach/applyProposal";
import { appliedTitle, catalogNames, describeUndo } from "@/coach/proposalData";
import type { SplitProposal, SwapProposal } from "@/coach/proposalTypes";
import { exerciseRefName } from "@/coach/proposalView";
import { getAppliedProposal, getOutboxItem, listAppliedProposals, type AppliedProposalRow } from "@/db/queries";
import { useApiResource } from "@/hooks/useApiResource";
import { useTheme } from "@/theme";

function pendingTitle(p: { kind: string; payload: unknown }, names: Map<string, string>): string {
  const nameOf = (uuid: string) => names.get(uuid) ?? "Exercício";
  if (p.kind === "swap") {
    const sw = p.payload as SwapProposal;
    return `Troca: ${nameOf(sw.replace.exerciseUuid)} → ${exerciseRefName(sw.with, nameOf)}`;
  }
  return `Split: ${(p.payload as SplitProposal).name}`;
}

/** "PROPOSTAS PENDENTES (n)": proposals waiting for a decision, each opening its screen. Hidden when empty. */
export function PendingProposals({ enabled }: { enabled: boolean }) {
  const res = useApiResource(() => coach.pendingProposals(), enabled);
  useFocusEffect(useCallback(() => res.reload(), [])); // eslint-disable-line react-hooks/exhaustive-deps
  const names = catalogNames();
  // What this device already decided but the server has not heard about yet is not pending any more.
  const rows = (res.data ?? []).filter(
    (p) => !getAppliedProposal(p.id) && !getOutboxItem("decision", `${p.id}:rejected`)
  );
  if (rows.length === 0) return null;
  return (
    <View>
      <SectionLabel>{`PROPOSTAS PENDENTES (${rows.length})`}</SectionLabel>
      <View className={CARD} style={{ paddingVertical: 4 }}>
        {rows.map((p) => (
          <CardRow
            key={p.id}
            title={pendingTitle(p, names)}
            accessibilityLabel={`Proposta pendente. ${pendingTitle(p, names)}`}
            onPress={() => router.push(`/coach/proposal/${p.analysisId}`)}
          />
        ))}
      </View>
    </View>
  );
}

function shortDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

/** "MUDANÇAS APLICADAS": the last 5 applied proposals, with the permanent "Desfazer". Local data. */
export function AppliedChanges() {
  const { colors } = useTheme();
  const [rows, setRows] = useState<AppliedProposalRow[]>(() => listAppliedProposals(5));
  const refresh = useCallback(() => setRows(listAppliedProposals(5)), []);
  useFocusEffect(refresh);
  if (rows.length === 0) return null;

  const undo = (row: AppliedProposalRow) => {
    const d = describeUndo(row.proposal_id);
    if ("blocked" in d) return notify("Desfazer", d.blocked);
    confirmAction(d.title, d.message, d.confirm, () => {
      const r = undoProposal(row.proposal_id);
      if (!r.ok) notify("Não deu para desfazer", r.reason);
      refresh();
      void flushOutbox();
    });
  };

  return (
    <View>
      <SectionLabel>MUDANÇAS APLICADAS</SectionLabel>
      <View className={CARD} style={{ paddingVertical: 4 }}>
        {rows.map((row) => (
          <View
            key={row.proposal_id}
            style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: 1, borderBottomColor: colors["surface-border"] }}
          >
            <Text className="font-sans text-ink" style={{ flex: 1, fontSize: 14, paddingVertical: 8 }}>
              {appliedTitle(row)}
            </Text>
            {row.reverted_at ? (
              <Text className="font-sans text-ink-mute" style={{ fontSize: 13 }}>{`desfeita em ${shortDay(row.reverted_at)}`}</Text>
            ) : (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Desfazer. ${appliedTitle(row)}`}
                onPress={() => undo(row)}
                style={{ minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: 6 }}
              >
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "700", textDecorationLine: "underline" }}>Desfazer</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

/** "Pedir novo split": the only way into S7. */
export function NewSplitEntry() {
  return (
    <View style={{ gap: 6 }}>
      <View style={{ alignSelf: "flex-start" }}>
        <ActionButton variant="secondary" icon="call-split" label="Pedir novo split" onPress={() => router.push("/coach/new-split")} />
      </View>
      <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
        Seu split atual continua até você aceitar uma proposta.
      </Text>
    </View>
  );
}
