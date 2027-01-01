import { useEffect, useMemo, useState } from "react";
import { ScrollView, Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router } from "expo-router";
import { ActionButton, FilterChip } from "@/components/ui/ActionButton";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { notify } from "@/components/AppModal";
import { CoachStatusNotice, FieldLabel } from "@/components/coach/CoachUi";
import { ProposalBlockNotice } from "@/components/coach/ProposalBlockNotice";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { listSwapPlaces } from "@/coach/proposalData";
import { composeReason, requestFailure, SWAP_REASON_MAX, SWAP_REASONS } from "@/coach/proposalView";
import { useProposalReadiness } from "@/hooks/useProposalReadiness";
import { useTheme } from "@/theme";

/** S6.2 · "Trocar exercício": where, why, and the request for a proposal. */
export function SwapSheet({
  visible,
  exerciseUuid,
  exerciseName,
  onClose,
}: {
  visible: boolean;
  exerciseUuid: string;
  exerciseName: string;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const ready = useProposalReadiness(visible);
  const places = useMemo(() => (visible ? listSwapPlaces(exerciseUuid) : []), [visible, exerciseUuid]);
  const [placeKey, setPlaceKey] = useState<string | null>(null);
  const [chip, setChip] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setPlaceKey(places.length ? `${places[0].splitUuid}:${places[0].unitOrdinal}` : null);
    setChip(null);
    setText("");
    setBusy(false);
  }, [visible, places]);

  const place = places.find((p) => `${p.splitUuid}:${p.unitOrdinal}` === placeKey) ?? null;
  const cost = ready.costLine("swap");
  const canAsk = !!place && !ready.block && !ready.loading && !busy;

  const ask = async () => {
    if (!place) return;
    setBusy(true);
    try {
      const res = await coach.proposeSwap({
        exerciseUuid,
        splitUuid: place.splitUuid,
        unitOrdinal: place.unitOrdinal,
        reason: composeReason(chip, text, SWAP_REASON_MAX),
      });
      onClose();
      router.push(`/coach/proposal/${res.analysisId}`);
    } catch (e) {
      const f = requestFailure(e instanceof ApiError ? e.code : "internal", e instanceof ApiError ? e.message : undefined);
      notify("Não deu para pedir a proposta", f.text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={visible} onOpenChange={(o) => !o && onClose()}>
      <SheetDialogContent desktopMaxWidth={520} aria-describedby={undefined}>
        <View style={{ paddingHorizontal: 24, paddingTop: 20 }}>
          <DialogTitle className="font-display text-[22px] leading-7 tracking-tight">Trocar exercício</DialogTitle>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 14, marginTop: 2 }}>{exerciseName}</Text>
        </View>
        <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 16, gap: 4 }}>
          {places.length === 0 ? (
            <CoachStatusNotice
              tone="amber"
              icon="alert-outline"
              title="Este exercício não está em nenhum split ativo."
              text="A troca vale para a rotina."
              action={{ label: "Abrir Rotina", onPress: () => { onClose(); router.push("/routine"); } }}
            />
          ) : places.length === 1 ? (
            <Text className="font-sans text-ink" style={{ fontSize: 14 }}>{`${places[0].splitName} · ${places[0].unitLabel}`}</Text>
          ) : (
            <View accessibilityRole="radiogroup">
              <FieldLabel>ONDE</FieldLabel>
              {places.map((p) => {
                const k = `${p.splitUuid}:${p.unitOrdinal}`;
                const on = k === placeKey;
                return (
                  <TouchableOpacity
                    key={k}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${p.splitName}, ${p.unitLabel}`}
                    onPress={() => setPlaceKey(k)}
                    style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 }}
                  >
                    <MaterialCommunityIcons name={on ? "radiobox-marked" : "radiobox-blank"} size={22} color={on ? colors["brand-500"] : colors["ink-mute"]} />
                    <Text className="font-sans text-ink" style={{ fontSize: 14, flex: 1 }}>{`${p.splitName} · ${p.unitLabel}`}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <FieldLabel>POR QUÊ? (OPCIONAL)</FieldLabel>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {SWAP_REASONS.map((r) => (
              <FilterChip key={r} label={r} active={chip === r} onPress={() => setChip(chip === r ? null : r)} />
            ))}
          </View>
          <View style={{ marginTop: 8 }}>
            <Input
              accessibilityLabel="Conte mais, se quiser"
              placeholder="conte mais, se quiser"
              value={text}
              maxLength={SWAP_REASON_MAX}
              onChangeText={setText}
            />
            <Text className="font-data text-ink-mute" style={{ fontSize: 11, alignSelf: "flex-end", marginTop: 2 }}>{`${text.length}/${SWAP_REASON_MAX}`}</Text>
          </View>

          <Text className="font-sans text-ink-soft" style={{ fontSize: 13, lineHeight: 18, marginTop: 8 }}>
            O Coach pode sugerir um exercício do seu catálogo ou um exercício novo. Nada muda até você aceitar.
          </Text>
          {!!cost && <Text className="font-data text-ink-soft" style={{ fontSize: 12 }}>{cost}</Text>}
          {places.length > 0 && <ProposalBlockNotice block={ready.block} onRetry={ready.reload} onNavigate={onClose} />}
          <View style={{ marginTop: 10 }}>
            <ActionButton label={busy ? "Aguarde…" : "Pedir proposta"} onPress={() => void ask()} disabled={!canAsk} />
          </View>
        </ScrollView>
      </SheetDialogContent>
    </Dialog>
  );
}
