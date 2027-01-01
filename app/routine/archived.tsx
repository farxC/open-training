import { useCallback, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect } from "expo-router";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ActionButton } from "@/components/ui/ActionButton";
import { confirmAction, notify } from "@/components/AppModal";
import { CARD } from "@/components/coach/CoachUi";
import { listArchivedSplits, restoreArchivedSplit, type ArchivedSplitItem } from "@/coach/archivedSplits";
import { describeUndo } from "@/coach/proposalData";
import { undoProposal } from "@/coach/applyProposal";
import { flushOutbox } from "@/api/outbox";

function dayMonth(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

/** S9 · Splits arquivados: fora da agenda, com o histórico intacto. Works offline (local data). */
export default function ArchivedSplitsScreen() {
  const [items, setItems] = useState<ArchivedSplitItem[]>(() => listArchivedSplits());
  const refresh = useCallback(() => setItems(listArchivedSplits()), []);
  useFocusEffect(refresh);

  const undoSwap = (it: ArchivedSplitItem) => {
    if (!it.origin) return;
    const d = describeUndo(it.origin.proposalId);
    if ("blocked" in d) return notify("Desfazer a troca", d.blocked);
    confirmAction(d.title, d.message, d.confirm, () => {
      const r = undoProposal(it.origin!.proposalId);
      if (!r.ok) notify("Não deu para desfazer", r.reason);
      refresh();
      void flushOutbox();
    });
  };

  const restore = (it: ArchivedSplitItem) => {
    if (it.origin?.undoable) {
      // The split a proposal replaced: undoing that change is the clean way back.
      confirmAction(
        `Restaurar ${it.name}?`,
        `Ele volta para a agenda junto com ${it.origin.replacedBy ?? "o split novo"}. Para voltar só a ${it.name}, use "Desfazer a troca do Coach".`,
        "Restaurar os dois",
        () => {
          restoreArchivedSplit(it.id);
          refresh();
        }
      );
      return;
    }
    confirmAction(
      `Restaurar ${it.name}?`,
      "Ele volta para a agenda junto com os outros splits ativos. Se quiser só um, arquive o outro depois.",
      "Restaurar",
      () => {
        restoreArchivedSplit(it.id);
        refresh();
      }
    );
  };

  return (
    <SafeAreaView className="flex-1 bg-surface">
      <ScreenHeader title="Splits arquivados" fallbackHref="/routine" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}>
        {items.length === 0 ? (
          <Text className="font-sans text-ink-soft" style={{ fontSize: 14, lineHeight: 20 }}>
            Nenhum split arquivado. Quando você aceita um split novo do Coach, o anterior fica guardado aqui.
          </Text>
        ) : (
          <>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 14, lineHeight: 20 }}>
              Ficam fora da agenda. Seus treinos antigos continuam no histórico.
            </Text>
            {items.map((it) => (
              <View key={it.id} className={CARD} style={{ gap: 6 }}>
                <Text className="font-sans text-ink font-semibold" style={{ fontSize: 16 }}>{it.name}</Text>
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13, lineHeight: 18 }}>
                  {[
                    `arquivado em ${dayMonth(it.archivedAt)}`,
                    it.origin ? `trocado por ${it.origin.replacedBy ?? "split novo"} (Coach)` : null,
                    `${it.units} ${it.units === 1 ? "unidade" : "unidades"}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                  <ActionButton variant="secondary" label="Ver" onPress={() => router.push(`/routine/${it.id}`)} />
                  <ActionButton variant="secondary" label="Restaurar" onPress={() => restore(it)} />
                  {it.origin?.undoable && <ActionButton variant="ghost" label="Desfazer a troca do Coach" onPress={() => undoSwap(it)} />}
                </View>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
