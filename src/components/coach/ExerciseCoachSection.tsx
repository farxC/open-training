import { useState } from "react";
import { Linking, Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router } from "expo-router";
import { confirmAction } from "@/components/AppModal";
import { SectionHeader } from "@/components/SectionHeader";
import { ActionButton } from "@/components/ui/ActionButton";
import { CARD, CoachStatusNotice, SectionLabel, Spinner } from "@/components/coach/CoachUi";
import { SwapSheet } from "@/components/coach/SwapSheet";
import { CoachVerdictBadge } from "@/components/coach/CoachVerdictBadge";
import { EvidenceTable } from "@/components/coach/ExerciseResultCard";
import { coach } from "@/api/coach";
import { estimateAnalysisCostUsd, formatUsd } from "@/api/coachFormat";
import {
  analysisNotice,
  canExplainAgain,
  dayLabel,
  isStalledKey,
  OPENROUTER_CREDITS_URL,
  supportLine,
  toVerdictKey,
  type NoticeAction,
  type NoticeSpec,
} from "@/api/coachView";
import type { Analysis, ExerciseStatus, ExplainResponse } from "@/api/types";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import { useExerciseExplanation } from "@/hooks/useExerciseExplanation";
import { cachedExerciseStatus } from "@/hooks/useExerciseStatuses";
import { useTheme } from "@/theme";

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>["name"];

const ACTION_ICONS: Record<string, IconName> = {
  mais_reserva: "battery-plus-outline",
  microcarga: "plus-circle-outline",
  faixa_reps: "swap-vertical",
  variacao: "shuffle-variant",
  tecnica: "school-outline",
};

function isExplain(r: unknown): r is ExplainResponse {
  return !!r && typeof r === "object" && Array.isArray((r as ExplainResponse).likelyCauses);
}

function causeTitle(state: string): string {
  const key = toVerdictKey(state);
  if (key === "regressing") return "POR QUE CAIU";
  return isStalledKey(key) ? "POR QUE TRAVOU" : "O QUE O COACH VÊ";
}

function Explanation({ analysis, state }: { analysis: Analysis; state: string }) {
  const { colors } = useTheme();
  const r = isExplain(analysis.response) ? analysis.response : null;
  if (!r) return null;
  const when = dayLabel(analysis.finishedAt ?? analysis.createdAt);
  return (
    <View style={{ gap: 10 }}>
      <SectionLabel>{`${causeTitle(state)} · COACH (IA)${when ? ` · ${when.toUpperCase()}` : ""}`}</SectionLabel>
      {r.likelyCauses.map((c, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 8 }}>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>•</Text>
          <Text className="font-sans text-ink" style={{ fontSize: 14, lineHeight: 20, flex: 1 }}>{c}</Text>
        </View>
      ))}
      {r.actions.length > 0 && <SectionLabel>O QUE TENTAR</SectionLabel>}
      {r.actions.map((a, i) => (
        <View key={i} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
          <Text className="font-data text-ink-soft" style={{ fontSize: 13, width: 16 }}>{i + 1}.</Text>
          <MaterialCommunityIcons name={ACTION_ICONS[a.kind] ?? "lightbulb-outline"} size={18} color={colors["ink-soft"]} />
          <View style={{ flex: 1 }}>
            <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14 }}>{a.title}</Text>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13, lineHeight: 18 }}>{a.detail}</Text>
          </View>
        </View>
      ))}
      {r.citedMetrics.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {r.citedMetrics.slice(0, 4).map((m) => (
            <View key={m} style={{ backgroundColor: colors["surface-tint"], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>{m}</Text>
            </View>
          ))}
        </View>
      )}
      {!!analysis.model && (
        <Text className="font-data text-ink-mute" style={{ fontSize: 11 }}>{analysis.model}</Text>
      )}
    </View>
  );
}

/** S6 / S6.1 · "Coach" section of the exercise detail: rules state, numbers and "Explicar". */
export function ExerciseCoachSection({ exerciseUuid, exerciseName }: { exerciseUuid: string; exerciseName?: string }) {
  const { colors } = useTheme();
  const state = useCoachState();
  const connected = !!state.connection;
  const status = useApiResource<ExerciseStatus>(() => coach.exerciseStatus(exerciseUuid), connected);
  const explain = useExerciseExplanation(exerciseUuid, connected);
  const [numbers, setNumbers] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);

  if (!connected) return null;
  const s = status.data ?? (status.error ? cachedExerciseStatus(exerciseUuid) : null);
  // No data for this exercise (never sent, or not a strength one): nothing to say.
  if (!s && !status.loading && !status.error) return null;

  const a = explain.analysis;
  const a11yState = a?.detection?.exercises?.find((e) => e.exerciseUuid === exerciseUuid)?.state ?? null;
  const notice: NoticeSpec | null = explain.error
    ? explain.error.code === "needs_key"
      ? analysisNotice({ status: "needs_key", stale: false, error: null }, null)
      : explain.error.code === "needs_model"
        ? analysisNotice({ status: "needs_model", stale: false, error: null }, null)
        : {
            id: "net", tone: "neutral", icon: "lan-disconnect", title: "Sem conexão com a API",
            text: explain.error.code === "rate_limited" ? "Muitos pedidos seguidos. Tente de novo em instantes." : undefined,
            action: { label: "Tentar de novo", id: "retry" },
          }
    : a && !explain.working
      ? analysisNotice(a, null)
      : null;

  const act = (id: NoticeAction) => {
    if (id === "retry" || id === "reanalyze") void (id === "retry" && a ? explain.retry() : explain.ask());
    else if (id === "open_openrouter") void Linking.openURL(OPENROUTER_CREDITS_URL);
    else if (id === "refresh") explain.reload();
    else router.push(id === "repair" || id === "connect" ? "/coach/connect" : "/coach/settings");
  };

  const ask = async () => {
    const again = canExplainAgain(
      a && a.status === "done" ? { createdAt: a.createdAt, state: a11yState } : null,
      s?.state ?? "",
    );
    if (again) return explain.ask();
    let cost = "";
    try {
      const [settings, models] = await Promise.all([coach.getSettings(), coach.models()]);
      const m = models.find((x) => x.id === settings.model);
      if (m) cost = ` Custo estimado ≈ ${formatUsd(estimateAnalysisCostUsd(m))}.`;
    } catch {
      // No estimate without the API; the request will report the failure itself.
    }
    confirmAction("Explicar de novo?", `Nada mudou desde a última explicação.${cost}`, "Explicar", () => void explain.ask());
  };

  const canAsk = !!s && s.state !== "insufficient_data";
  const hasAnswer = !!a && a.status === "done";

  return (
    <View style={{ marginTop: 2, marginBottom: 22 }}>
      <SectionHeader title="Coach" />
      <View className={CARD} style={{ gap: 10 }}>
        {!s ? (
          <Spinner label="Carregando…" />
        ) : (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <CoachVerdictBadge value={s.state} />
              {!!supportLine(s) && (
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13, flexShrink: 1 }}>{supportLine(s)}</Text>
              )}
            </View>
            {s.configChanged && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <MaterialCommunityIcons name="swap-horizontal" size={14} color={colors["ink-soft"]} />
                <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>Configuração mudou; contando daí</Text>
              </View>
            )}
            {status.error && (
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                Sem conexão com a API. Mostrando o último estado guardado.
              </Text>
            )}
            {(s.evidence?.length ?? 0) > 0 && (
              <View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ expanded: numbers }}
                  accessibilityLabel="Ver números"
                  onPress={() => setNumbers((v) => !v)}
                  style={{ minHeight: 44, justifyContent: "center" }}
                >
                  <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "600" }}>
                    Ver números {numbers ? "▴" : "▾"}
                  </Text>
                </TouchableOpacity>
                {numbers && <EvidenceTable rows={s.evidence ?? []} />}
              </View>
            )}
          </>
        )}

        {explain.working && <Spinner label="Analisando…" />}
        {explain.timedOut && !explain.working && (
          <CoachStatusNotice
            icon="timer-sand"
            title="Ainda analisando"
            text="A análise continua no servidor. Volte daqui a pouco."
            action={{ label: "Atualizar", onPress: explain.reload }}
          />
        )}
        {notice && !explain.working && (
          <CoachStatusNotice
            tone={notice.tone}
            icon={notice.icon as IconName}
            title={notice.title}
            text={notice.text}
            live={notice.live}
            action={notice.action ? { label: notice.action.label, onPress: () => act(notice.action!.id) } : undefined}
            secondary={notice.secondary ? { label: notice.secondary.label, onPress: () => act(notice.secondary!.id) } : undefined}
          />
        )}
        {hasAnswer && !explain.working && s && <Explanation analysis={a!} state={s.state} />}

        {!!s && !explain.working && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {canAsk && (
              <ActionButton
                variant="secondary"
                icon="message-text-outline"
                label={hasAnswer ? "Explicar de novo" : "Explicar"}
                onPress={() => void ask()}
              />
            )}
            <ActionButton variant="secondary" icon="swap-horizontal" label="Trocar exercício" onPress={() => setSwapOpen(true)} />
          </View>
        )}
        <SwapSheet visible={swapOpen} exerciseUuid={exerciseUuid} exerciseName={exerciseName ?? "Exercício"} onClose={() => setSwapOpen(false)} />
      </View>
    </View>
  );
}
