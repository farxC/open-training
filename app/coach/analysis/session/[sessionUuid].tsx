import { useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Linking, ScrollView, Text, View, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router, useLocalSearchParams } from "expo-router";
import { ActionSheet } from "@/components/ActionSheet";
import { confirmAction } from "@/components/AppModal";
import { ScreenHeader } from "@/components/ScreenHeader";
import { CARD, CoachStatusNotice, SectionLabel, Spinner } from "@/components/coach/CoachUi";
import { ExerciseResultCard } from "@/components/coach/ExerciseResultCard";
import { IconButton } from "@/components/ui/ActionButton";
import { coach } from "@/api/coach";
import { estimateAnalysisCostUsd, formatUsd } from "@/api/coachFormat";
import { checkinSummary } from "@/api/checkinScales";
import { isCoachConnected } from "@/api/connection";
import {
  analysisNotice,
  OPENROUTER_CREDITS_URL,
  sendNotice,
  type NoticeAction,
  type NoticeSpec,
} from "@/api/coachView";
import type { SessionAnalysisResponse } from "@/api/types";
import { getSessionByUuid, getSessionCheckin } from "@/db/queries";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import { useSessionAnalysis } from "@/hooks/useSessionAnalysis";
import { useTheme } from "@/theme";
import type { Tone } from "@/components/coach/CoachUi";

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>["name"];

/** Alert kinds → icon and tone (SPEC S4.2). The colour is never the only signal: the icon and the label stay. */
const ALERT_META: Record<string, { icon: IconName; tone: Tone; label: string }> = {
  dor: { icon: "bandage", tone: "red", label: "Dor" },
  fadiga: { icon: "battery-low", tone: "amber", label: "Fadiga" },
  sono: { icon: "weather-night", tone: "amber", label: "Sono" },
  falha_frequente: { icon: "alert-octagon-outline", tone: "amber", label: "Falha frequente" },
  esforco_baixo: { icon: "speedometer-slow", tone: "neutral", label: "Esforço baixo" },
  esforco_nao_registrado: { icon: "pencil-outline", tone: "neutral", label: "Esforço não registrado" },
  aderencia: { icon: "calendar-alert", tone: "neutral", label: "Aderência" },
};

const PAIN_TEXT = "O Coach não sugere carga para essa região. Se a dor continuar, procure um profissional de saúde.";

const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function dayTitle(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return Number.isNaN(d.getTime()) ? "" : `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function isSessionResponse(r: unknown): r is SessionAnalysisResponse {
  return !!r && typeof r === "object" && Array.isArray((r as SessionAnalysisResponse).exercises);
}

function Notice({ spec, onAction }: { spec: NoticeSpec; onAction: (id: NoticeAction) => void }) {
  return (
    <CoachStatusNotice
      tone={spec.tone}
      icon={spec.icon as IconName}
      title={spec.title}
      text={spec.text}
      live={spec.live}
      action={spec.action ? { label: spec.action.label, onPress: () => onAction(spec.action!.id) } : undefined}
      secondary={spec.secondary ? { label: spec.secondary.label, onPress: () => onAction(spec.secondary!.id) } : undefined}
    />
  );
}

/** S4.2 · the analysis of one session: the rules appear at once, the AI's words when they arrive. */
export default function SessionAnalysisScreen() {
  const { sessionUuid } = useLocalSearchParams<{ sessionUuid: string }>();
  const uuid = sessionUuid ?? null;
  const { colors } = useTheme();
  const desktop = useWindowDimensions().width >= 960;
  const state = useCoachState();
  const a = useSessionAnalysis(uuid);
  const [menu, setMenu] = useState(false);
  const session = useMemo(() => (uuid ? getSessionByUuid(uuid) : null), [uuid]);
  const checkin = useMemo(() => (session ? getSessionCheckin(session.id) : null), [session]);
  const connected = !!state.connection;

  const analysis = a.analysis;
  const badKey = analysis?.status === "failed" && analysis.error?.code === "openrouter_invalid_key";
  const key = useApiResource(() => coach.getKey(), connected && badKey);

  // Announce once when the result lands (ready, error or no key), not on every poll.
  const prev = useRef<string | null>(null);
  useEffect(() => {
    const now = analysis?.status ?? null;
    const was = prev.current;
    prev.current = now;
    if (!now || was === now || !(was === "queued" || was === "running")) return;
    if (now === "done") AccessibilityInfo.announceForAccessibility("Análise pronta");
    else if (now === "failed") AccessibilityInfo.announceForAccessibility("A análise falhou");
    else if (now === "needs_key") AccessibilityInfo.announceForAccessibility("Falta a chave do OpenRouter");
  }, [analysis?.status]);

  const response = analysis?.status === "done" && isSessionResponse(analysis.response) ? analysis.response : null;
  const detection = analysis?.detection?.exercises ?? [];

  const elapsed = a.timedOut ? 130_000 : 0;
  const delivery = sendNotice({
    connected,
    needsRepair: a.needsRepair || state.needsRepair,
    dead: a.delivery.dead,
    queued: a.delivery.queued,
    offline: a.delivery.offline,
    sending: false,
  });
  const status = analysis ? analysisNotice(analysis, key.data?.last4 ?? null, elapsed) : null;
  const notice = delivery ?? status;
  const working = !!notice?.working;

  const reanalyzable =
    !!analysis && (analysis.stale || analysis.status === "failed" || analysis.status === "needs_key" || analysis.status === "needs_model");

  const reanalyze = async () => {
    if (!analysis) return;
    let model = analysis.model;
    let cost = "";
    try {
      const [settings, models] = await Promise.all([coach.getSettings(), coach.models()]);
      model = settings.model ?? model;
      const m = models.find((x) => x.id === model);
      if (m) cost = `Custo estimado ≈ ${formatUsd(estimateAnalysisCostUsd(m))}.`;
    } catch {
      // Without the API there is nothing to estimate; the retry itself will report the failure.
    }
    confirmAction(`Reanalisar${model ? ` com ${model}` : ""}?`, cost || "A análise usa a sua chave do OpenRouter.", "Reanalisar", () => {
      void a.retry(analysis.id);
    });
  };

  const onAction = (id: NoticeAction) => {
    switch (id) {
      case "connect":
      case "repair":
        router.push("/coach/connect");
        break;
      case "add_key":
      case "swap_key":
      case "choose_model":
      case "swap_model":
      case "details":
        router.push("/coach/settings");
        break;
      case "retry":
        if (analysis) void a.retry(analysis.id);
        break;
      case "reanalyze":
        void reanalyze();
        break;
      case "send_now":
        void a.sendNow();
        break;
      case "refresh":
        a.refresh();
        break;
      case "open_openrouter":
        void Linking.openURL(OPENROUTER_CREDITS_URL);
        break;
      default:
        break;
    }
  };

  const tokens = analysis?.usage ? (analysis.usage.promptTokens ?? 0) + (analysis.usage.completionTokens ?? 0) : null;
  const footer = analysis?.usage
    ? [
        analysis.usage.model ?? analysis.model ?? null,
        tokens ? `${tokens} tokens` : null,
        analysis.usage.costUsd != null ? formatUsd(analysis.usage.costUsd) : "custo indisponível",
        `Regras v${analysis.usage.rulesVersion}`,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  const alerts = response?.alerts ?? [];
  const hasPain = alerts.some((x) => x.kind === "dor");
  const byUuid = new Map((response?.exercises ?? []).map((e) => [e.exerciseUuid, e]));
  const summaryLine = checkinSummary(checkin);

  const main = (
    <View style={{ gap: 12 }}>
      {!connected && !analysis && (
        <CoachStatusNotice
          icon="lan-disconnect"
          title="Coach desconectado"
          text="Conecte o Coach para analisar esta sessão."
          action={{ label: "Conectar", onPress: () => router.push("/coach/connect") }}
        />
      )}
      {notice && <Notice spec={notice} onAction={onAction} />}
      {a.apiError && analysis && (
        <CoachStatusNotice
          icon="lan-disconnect"
          title="Sem conexão com a API"
          text="Mostrando o que está guardado neste aparelho."
          action={{ label: "Tentar de novo", onPress: a.refresh }}
        />
      )}
      {(working || (a.waiting && !analysis)) && !notice?.action && <Spinner label={notice?.title ?? "Analisando…"} />}

      {response?.summary ? (
        <View className={CARD} style={{ gap: 6 }}>
          <SectionLabel>RESUMO · COACH (IA)</SectionLabel>
          <Text className="font-sans text-ink" style={{ fontSize: 15, lineHeight: 22 }}>
            {response.summary}
          </Text>
        </View>
      ) : null}

      {detection.length > 0 && (
        <View style={{ gap: 10 }}>
          <SectionLabel>{response ? "POR EXERCÍCIO" : "POR EXERCÍCIO · PELAS REGRAS"}</SectionLabel>
          {detection.map((d) => (
            <ExerciseResultCard key={d.exerciseUuid} detection={d} verdict={byUuid.get(d.exerciseUuid)} />
          ))}
        </View>
      )}

      {!analysis && !a.waiting && a.loaded && connected && !notice && (
        <View className={CARD}>
          <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }}>Sem análise desta sessão</Text>
          <Text className="font-sans text-ink-mute" style={{ fontSize: 13, marginTop: 4 }}>
            Sessões gravadas antes de conectar o Coach não são analisadas.
          </Text>
        </View>
      )}
    </View>
  );

  const side = (
    <View style={{ gap: 12 }}>
      {alerts.length > 0 && (
        <View style={{ gap: 8 }}>
          <SectionLabel>ALERTAS</SectionLabel>
          {alerts.map((al, i) => {
            const meta = ALERT_META[al.kind] ?? { icon: "information-outline" as IconName, tone: "neutral" as Tone, label: "Aviso" };
            const fg = meta.tone === "red" ? colors["accent-red-ink"] : meta.tone === "amber" ? colors["accent-amber-ink"] : colors["ink-soft"];
            const bg = meta.tone === "red" ? colors["accent-red-soft"] : meta.tone === "amber" ? colors["accent-amber-soft"] : colors["surface-tint"];
            return (
              <View key={`${al.kind}-${i}`} accessible accessibilityLabel={`${meta.label}. ${al.message}`} style={{ backgroundColor: bg, borderRadius: 14, padding: 12, gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <MaterialCommunityIcons name={meta.icon} size={18} color={fg} />
                  <Text className="font-sans" style={{ color: fg, fontWeight: "700", fontSize: 13 }}>{meta.label}</Text>
                </View>
                <Text className="font-sans" style={{ color: fg, fontSize: 13, lineHeight: 18 }}>{al.message}</Text>
              </View>
            );
          })}
          {hasPain && (
            <Text className="font-sans text-ink-soft" style={{ fontSize: 12, lineHeight: 17 }}>{PAIN_TEXT}</Text>
          )}
        </View>
      )}

      {!!summaryLine && (
        <View className={CARD} style={{ gap: 4 }}>
          <SectionLabel>CHECK-IN</SectionLabel>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>{summaryLine}</Text>
        </View>
      )}

      {!!footer && (
        <Text selectable className="font-data text-ink-mute" style={{ fontSize: 11 }}>
          {footer}
        </Text>
      )}
    </View>
  );

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader
        title="Análise"
        fallbackHref="/"
        right={<IconButton label="Mais opções" icon="dots-horizontal" onPress={() => setMenu(true)} />}
      />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={desktop ? { width: 1040, alignSelf: "center" } : undefined}>
          {session && (
            <Text className="font-sans text-ink-mute" style={{ fontSize: 13, marginBottom: 12 }}>
              {[session.name, dayTitle(session.date)].filter(Boolean).join(" · ")}
            </Text>
          )}
          {desktop ? (
            <View style={{ flexDirection: "row", gap: 24, alignItems: "flex-start" }}>
              <View style={{ flex: 1 }}>{main}</View>
              <View style={{ width: 320 }}>{side}</View>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {main}
              {side}
            </View>
          )}
        </View>
      </ScrollView>

      <ActionSheet
        open={menu}
        title="Análise"
        onClose={() => setMenu(false)}
        items={[
          ...(reanalyzable && isCoachConnected()
            ? [{ key: "re", label: "Reanalisar", icon: "refresh" as IconName, onPress: () => void reanalyze() }]
            : []),
          { key: "sent", label: "Ver dados enviados", icon: "database-eye-outline" as IconName, onPress: () => router.push("/coach/sent-data") },
          ...(session
            ? [{ key: "open", label: "Abrir sessão", icon: "dumbbell" as IconName, onPress: () => router.push(`/session/${session.id}`) }]
            : []),
        ]}
      />
    </View>
  );
}
