import { useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router } from "expo-router";
import { ActionButton } from "@/components/ui/ActionButton";
import { CARD, SectionLabel, StatusLine } from "@/components/coach/CoachUi";
import { CheckinSheet } from "@/components/coach/CheckinSheet";
import { checkinSummary } from "@/api/checkinScales";
import { isCoachConnected } from "@/api/connection";
import { enqueueSession, flushOutbox } from "@/api/outbox";
import { analysisNotice, nextTargetCount, ruleCounts, sendNotice, VERDICTS } from "@/api/coachView";
import type { SessionAnalysisResponse } from "@/api/types";
import { getMeta, getSessionCheckin, saveSessionCheckin, setMeta, type SessionCheckin } from "@/db/queries";
import { useCoachState } from "@/hooks/useCoachState";
import { useSessionAnalysis } from "@/hooks/useSessionAnalysis";
import { useTheme } from "@/theme";

const HINT_KEY = "coach.session_hint_dismissed";

/** Card of the session detail (SPEC S4.1): delivery/analysis state, rule counts and the check-in. */
export function CoachSessionCard({ sessionId, sessionUuid }: { sessionId: number; sessionUuid: string }) {
  const { colors } = useTheme();
  const state = useCoachState();
  const a = useSessionAnalysis(sessionUuid);
  const [checkin, setCheckin] = useState<SessionCheckin | null>(() => getSessionCheckin(sessionId));
  const [sheet, setSheet] = useState(false);
  const [dismissed, setDismissed] = useState(() => getMeta(HINT_KEY) === "1");

  const connected = !!state.connection;
  const open = () => router.push(`/coach/analysis/session/${sessionUuid}`);
  const analysis = a.analysis;

  if (!connected && !analysis) {
    if (dismissed) return null;
    return (
      <View className={CARD} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <MaterialCommunityIcons name="chart-timeline-variant" size={20} color={colors["ink-soft"]} />
        <Text className="font-sans text-ink-soft" style={{ fontSize: 13, flex: 1 }}>
          Conecte o Coach para analisar esta sessão
        </Text>
        <ActionButton variant="secondary" label="Conectar" onPress={() => router.push("/coach/connect")} />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Dispensar"
          onPress={() => {
            setMeta(HINT_KEY, "1");
            setDismissed(true);
          }}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <MaterialCommunityIcons name="close" size={18} color={colors["ink-mute"]} />
        </TouchableOpacity>
      </View>
    );
  }

  // Sessions recorded before pairing have no analysis and nothing in the outbox.
  if (connected && a.loaded && !analysis && !a.waiting && !a.delivery.dead && !a.needsRepair && !a.apiError) return null;
  if (!analysis && !a.loaded && !a.waiting) return null;

  const delivery = sendNotice({
    connected,
    needsRepair: a.needsRepair || state.needsRepair,
    dead: a.delivery.dead,
    queued: a.delivery.queued,
    offline: a.delivery.offline,
    sending: false,
  });
  const status = analysis ? analysisNotice(analysis, null, a.timedOut ? 130_000 : 0) : null;
  const notice = delivery ?? status;

  const response =
    analysis?.status === "done" && analysis.response && "exercises" in analysis.response
      ? (analysis.response as SessionAnalysisResponse)
      : null;
  const counts = ruleCounts(analysis?.detection?.exercises ?? []);
  const targets = nextTargetCount(response);

  const onCheckinDone = (answers: SessionCheckin | null) => {
    setSheet(false);
    if (!answers) return;
    saveSessionCheckin(sessionId, answers, new Date().toISOString());
    setCheckin(getSessionCheckin(sessionId));
    if (isCoachConnected()) {
      enqueueSession(sessionUuid, { analyze: false });
      void flushOutbox().then(a.refresh);
    }
  };

  const summary = checkinSummary(checkin);

  return (
    <View className={CARD} style={{ gap: 8 }}>
      <SectionLabel>COACH</SectionLabel>

      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Ver análise"
        onPress={open}
        style={{ gap: 6, minHeight: 44, justifyContent: "center" }}
      >
        {notice ? (
          <View style={{ gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <MaterialCommunityIcons name={notice.icon as never} size={18} color={colors["ink-soft"]} />
              <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14, flex: 1 }}>
                {notice.title}
              </Text>
            </View>
            {!!notice.text && (
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                {notice.text}
              </Text>
            )}
          </View>
        ) : (
          <StatusLine tone="green" text="Análise pronta" />
        )}

        {!!response?.summary && (
          <Text className="font-sans text-ink" style={{ fontSize: 14, lineHeight: 20 }} numberOfLines={2}>
            {response.summary}
          </Text>
        )}

        {counts.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {!response && (
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>Pelas regras:</Text>
            )}
            {counts.map((c) => (
              <View key={c.key} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <MaterialCommunityIcons name={VERDICTS[c.key].icon as never} size={14} color={colors["ink-soft"]} />
                <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>
                  {c.count} {VERDICTS[c.key].label.toLowerCase()}
                </Text>
              </View>
            ))}
          </View>
        )}

        {targets > 0 && (
          <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>
            Próxima vez: {targets} {targets === 1 ? "alvo novo" : "alvos novos"}
          </Text>
        )}
      </TouchableOpacity>

      {connected && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {summary ? (
            <>
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12, flex: 1 }}>
                {summary}
              </Text>
              <ActionButton variant="ghost" label="Editar" onPress={() => setSheet(true)} />
            </>
          ) : (
            <>
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12, flex: 1 }}>
                Check-in pulado
              </Text>
              <ActionButton variant="ghost" label="Responder agora" onPress={() => setSheet(true)} />
            </>
          )}
        </View>
      )}

      <View>
        <ActionButton variant="secondary" label="Ver análise" onPress={open} />
      </View>

      <CheckinSheet visible={sheet} initial={checkin} onDone={onCheckinDone} />
    </View>
  );
}
