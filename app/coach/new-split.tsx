import { useMemo, useState } from "react";
import { ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router } from "expo-router";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ActionButton, FilterChip } from "@/components/ui/ActionButton";
import { Input } from "@/components/ui/input";
import { notify } from "@/components/AppModal";
import { CARD, CoachStatusNotice, FieldLabel, SectionLabel, Spinner } from "@/components/coach/CoachUi";
import { ProposalBlockNotice } from "@/components/coach/ProposalBlockNotice";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { listActiveSplits, rememberKeep } from "@/coach/proposalData";
import {
  composeReason,
  requestFailure,
  settingsSummary,
  sortByName,
  SPLIT_KEEP_PREVIEW,
  SPLIT_REASON_MAX,
  SPLIT_REASONS,
} from "@/coach/proposalView";
import { useCoachState } from "@/hooks/useCoachState";
import { useProposalReadiness } from "@/hooks/useProposalReadiness";
import { useTheme } from "@/theme";

/** S7 · Pedir novo split. Reached only from the Coach tab; a session analysis never leads here. */
export default function NewSplitScreen() {
  const { colors } = useTheme();
  const desktop = useWindowDimensions().width >= 960;
  const state = useCoachState();
  const ready = useProposalReadiness(!!state.connection);
  const splits = useMemo(() => listActiveSplits(), []);
  const [splitUuid, setSplitUuid] = useState<string | null>(splits[0]?.splitUuid ?? null);
  const [chip, setChip] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [keep, setKeep] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const column = desktop ? { width: 720, alignSelf: "center" as const } : undefined;

  const current = splits.find((s) => s.splitUuid === splitUuid) ?? null;
  const keepList = useMemo(() => sortByName(current?.exercises ?? []), [current]);
  const visible = showAll ? keepList : keepList.slice(0, SPLIT_KEEP_PREVIEW);
  const days = ready.settings?.daysPerWeek ?? null;
  const missingDays = !ready.loading && !ready.block && !days;
  const cost = ready.costLine("split");
  const canAsk = !ready.block && !ready.loading && !missingDays && !busy;

  const toggleKeep = (uuid: string) => setKeep((k) => (k.includes(uuid) ? k.filter((x) => x !== uuid) : [...k, uuid]));
  const pickSplit = (uuid: string) => {
    setSplitUuid(uuid);
    setKeep([]);
    setShowAll(false);
  };

  const ask = async () => {
    setBusy(true);
    try {
      const res = await coach.proposeSplit({
        replaceSplitUuid: current?.splitUuid ?? null,
        reason: composeReason(chip, text, SPLIT_REASON_MAX),
        keepExerciseUuids: keep.length ? keep : undefined,
      });
      rememberKeep(res.analysisId, keep);
      router.replace(`/coach/proposal/${res.analysisId}`);
    } catch (e) {
      const f = requestFailure(e instanceof ApiError ? e.code : "internal", e instanceof ApiError ? e.message : undefined);
      notify("Não deu para pedir a proposta", f.text);
    } finally {
      setBusy(false);
    }
  };

  if (!state.connection) {
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader title="Novo split" fallbackHref="/profile" />
        <View style={{ padding: 16, ...(column ?? {}) }}>
          <ProposalBlockNotice block="not_connected" onRetry={ready.reload} />
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title="Novo split" fallbackHref="/profile" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 40, ...(column ?? {}) }}>
        <View className={CARD} style={{ gap: 4 }}>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 14, lineHeight: 20 }}>
            O Coach monta uma proposta. Seu split atual continua valendo até você aceitar.
          </Text>

          <FieldLabel>SUBSTITUIR</FieldLabel>
          {splits.length === 0 ? (
            <Text className="font-sans text-ink" style={{ fontSize: 14 }}>
              Você ainda não tem split. O Coach monta o primeiro.
            </Text>
          ) : splits.length === 1 ? (
            <Text className="font-sans text-ink" style={{ fontSize: 14 }}>{`Substitui: ${splits[0].name}`}</Text>
          ) : (
            <View accessibilityRole="radiogroup">
              {splits.map((s) => {
                const on = s.splitUuid === splitUuid;
                return (
                  <TouchableOpacity
                    key={s.splitUuid}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={s.name}
                    onPress={() => pickSplit(s.splitUuid)}
                    style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 }}
                  >
                    <MaterialCommunityIcons name={on ? "radiobox-marked" : "radiobox-blank"} size={22} color={on ? colors["brand-500"] : colors["ink-mute"]} />
                    <Text className="font-sans text-ink" style={{ fontSize: 14, flex: 1 }}>{s.name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14 }}>
            <SectionLabel>BASE DA PROPOSTA</SectionLabel>
            <TouchableOpacity
              accessibilityRole="link"
              accessibilityLabel="Editar a base da proposta"
              onPress={() => router.push("/coach/settings")}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "600" }}>editar ›</Text>
            </TouchableOpacity>
          </View>
          {ready.loading ? (
            <Spinner label="Carregando…" />
          ) : (
            <View style={{ gap: 2 }}>
              {!!settingsSummary(ready.settings) && (
                <Text className="font-sans text-ink" style={{ fontSize: 14 }}>{settingsSummary(ready.settings)}</Text>
              )}
              {!!ready.settings?.limitations && (
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>{`Limitações: ${ready.settings.limitations}`}</Text>
              )}
            </View>
          )}
          {missingDays && (
            <CoachStatusNotice
              tone="amber"
              icon="alert-outline"
              title="Informe quantos dias você treina para o Coach montar o split"
              action={{ label: "Informar", onPress: () => router.push("/coach/settings") }}
              live
            />
          )}

          <FieldLabel>POR QUÊ? (OPCIONAL)</FieldLabel>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {SPLIT_REASONS.map((r) => (
              <FilterChip key={r} label={r} active={chip === r} onPress={() => setChip(chip === r ? null : r)} />
            ))}
          </View>
          <View style={{ marginTop: 8 }}>
            <Input accessibilityLabel="Conte mais" placeholder="conte mais" value={text} maxLength={SPLIT_REASON_MAX} onChangeText={setText} />
            <Text className="font-data text-ink-mute" style={{ fontSize: 11, alignSelf: "flex-end", marginTop: 2 }}>{`${text.length}/${SPLIT_REASON_MAX}`}</Text>
          </View>

          {keepList.length > 0 && (
            <View>
              <FieldLabel>MANTER ESTES EXERCÍCIOS (OPCIONAL)</FieldLabel>
              {visible.map((e) => {
                const on = keep.includes(e.uuid);
                return (
                  <TouchableOpacity
                    key={e.uuid}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={e.name}
                    onPress={() => toggleKeep(e.uuid)}
                    style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 }}
                  >
                    <MaterialCommunityIcons name={on ? "checkbox-marked" : "checkbox-blank-outline"} size={22} color={on ? colors["brand-500"] : colors["ink-mute"]} />
                    <Text className="font-sans text-ink" style={{ fontSize: 14, flex: 1 }}>{e.name}</Text>
                  </TouchableOpacity>
                );
              })}
              {keepList.length > SPLIT_KEEP_PREVIEW && (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showAll }}
                  accessibilityLabel={showAll ? "Mostrar menos" : "Mostrar todos"}
                  onPress={() => setShowAll((v) => !v)}
                  style={{ minHeight: 44, justifyContent: "center" }}
                >
                  <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "600" }}>
                    {showAll ? "Mostrar menos" : `Mostrar todos (${keepList.length})`}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {!!cost && <Text className="font-data text-ink-soft" style={{ fontSize: 12, marginTop: 10 }}>{cost}</Text>}
          <ProposalBlockNotice block={ready.block} onRetry={ready.reload} />
          <View style={{ marginTop: 10 }}>
            <ActionButton label={busy ? "Aguarde…" : "Pedir proposta"} onPress={() => void ask()} disabled={!canAsk} />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
