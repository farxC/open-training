import { useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router } from "expo-router";
import { CARD } from "@/components/coach/CoachUi";
import { CoachVerdictBadge } from "@/components/coach/CoachVerdictBadge";
import {
  effortReadingLine,
  nextTargetLine,
  nextTargetSpoken,
  ptNum,
  SAME_LOAD_NOTE,
  wantsMoreReserve,
} from "@/api/coachView";
import { getExerciseIdByUuid } from "@/db/queries";
import type { DetectionEvidence, ExerciseDetection, SessionAnalysisResponse } from "@/api/types";
import { useTheme } from "@/theme";

type Verdict = SessionAnalysisResponse["exercises"][number];

const MIN_SESSIONS = 4;

function shortDay(iso: string): string {
  const [, m, d] = iso.split("-");
  return m && d ? `${d}/${m}` : iso;
}

export function EvidenceTable({ rows }: { rows: DetectionEvidence[] }) {
  const { colors } = useTheme();
  const cell = { fontSize: 12, flex: 1 } as const;
  return (
    <View accessibilityRole="summary" style={{ marginTop: 8, gap: 4 }}>
      <View style={{ flexDirection: "row" }}>
        {["Dia", "Topo", "Reserva", "Falhas", "e1RM"].map((h) => (
          <Text key={h} className="font-sans text-ink-mute" style={{ ...cell, fontWeight: "700" }}>
            {h}
          </Text>
        ))}
      </View>
      {rows.map((r) => (
        <View key={r.date} style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: colors["surface-border"], paddingTop: 4 }}>
          <Text className="font-data text-ink" style={cell}>{shortDay(r.date)}</Text>
          <Text className="font-data text-ink" style={cell}>
            {r.topLoad != null ? `${ptNum(r.topLoad, 2)}${r.repsAtTop != null ? `×${r.repsAtTop}` : ""}` : "—"}
          </Text>
          <Text className="font-data text-ink" style={cell}>{r.rirTop != null ? ptNum(r.rirTop, 1) : "—"}</Text>
          <Text className="font-data text-ink" style={cell}>{r.failureSets}</Text>
          <Text className="font-data text-ink" style={cell}>{r.e1rm != null ? ptNum(r.e1rm, 1) : "—"}</Text>
        </View>
      ))}
    </View>
  );
}

/** One exercise of the session analysis: rules first, the AI's words on top when they exist. */
export function ExerciseResultCard({ detection, verdict }: { detection: ExerciseDetection; verdict?: Verdict }) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [numbers, setNumbers] = useState(false);
  const evidence = detection.evidence ?? [];
  const latest = evidence[evidence.length - 1];
  const few = detection.state === "insufficient_data";
  const exposures = detection.window?.exposures ?? evidence.length;
  const target = verdict?.nextTarget ?? null;
  const reserve = wantsMoreReserve(detection);
  const sameLoad = !!target && reserve && latest?.topLoad != null && target.weightKg === latest.topLoad;
  const comment = verdict?.comment ?? "";
  const cited = verdict?.citedMetrics ?? [];
  const exerciseId = getExerciseIdByUuid(detection.exerciseUuid);

  return (
    <View className={CARD} style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15, flexShrink: 1 }}>
          {detection.name}
        </Text>
        <CoachVerdictBadge value={detection.state} />
      </View>

      {detection.window?.configChanged && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <MaterialCommunityIcons name="swap-horizontal" size={14} color={colors["ink-soft"]} />
          <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>
            Configuração mudou; contando daí
          </Text>
        </View>
      )}

      {few ? (
        <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
          {exposures} de {MIN_SESSIONS} sessões necessárias
        </Text>
      ) : (
        !!effortReadingLine(latest) && (
          <Text className="font-data text-ink-soft" style={{ fontSize: 12 }}>
            {effortReadingLine(latest)}
          </Text>
        )
      )}

      {!!comment && (
        <View>
          <Text className="font-sans text-ink" style={{ fontSize: 14, lineHeight: 20 }} numberOfLines={expanded ? undefined : 3}>
            {comment}
          </Text>
          {comment.length > 140 && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={expanded ? "Ler menos" : "Ler mais"}
              onPress={() => setExpanded((v) => !v)}
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "600" }}>
                {expanded ? "Ler menos" : "Ler mais"}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {target && (
        <View
          accessible
          accessibilityLabel={`Próxima vez. ${nextTargetSpoken(target, reserve)}`}
          style={{ backgroundColor: colors["surface-tint"], borderRadius: 12, padding: 12, gap: 4 }}
        >
          <Text className="font-sans text-ink-soft" style={{ fontSize: 11, fontWeight: "700", letterSpacing: 1 }}>
            PRÓXIMA VEZ
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <MaterialCommunityIcons name="bullseye-arrow" size={18} color={colors["ink"]} />
            <Text className="font-data text-ink" style={{ fontSize: 14, flex: 1 }}>
              {nextTargetLine(target, reserve)}
            </Text>
          </View>
          {sameLoad && (
            <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>
              {SAME_LOAD_NOTE}
            </Text>
          )}
        </View>
      )}

      {cited.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {cited.slice(0, 4).map((c) => (
            <View key={c} style={{ backgroundColor: colors["surface-tint"], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>{c}</Text>
            </View>
          ))}
          {cited.length > 4 && (
            <View style={{ paddingHorizontal: 6, paddingVertical: 4 }}>
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>+{cited.length - 4}</Text>
            </View>
          )}
        </View>
      )}

      {evidence.length > 0 && (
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
          {numbers && <EvidenceTable rows={evidence} />}
        </View>
      )}

      {exerciseId != null && (
        <TouchableOpacity
          accessibilityRole="link"
          accessibilityLabel={`Por quê? Detalhes de ${detection.name}`}
          onPress={() => router.push(`/exercises/${exerciseId}`)}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text className="font-sans text-ink" style={{ fontSize: 13, fontWeight: "600" }}>Por quê? ›</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}
