import { useMemo } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { router } from "expo-router";
import { ActionButton, FilterChip } from "@/components/ui/ActionButton";
import { CARD, CoachStatusNotice, Spinner } from "@/components/coach/CoachUi";
import { AppliedChanges, NewSplitEntry, PendingProposals } from "@/components/coach/ProposalsSection";
import { CoachVerdictBadge } from "@/components/coach/CoachVerdictBadge";
import { coach } from "@/api/coach";
import {
  agoLabel,
  allInsufficient,
  countByFilter,
  dayLabel,
  matchesFilter,
  rowSpokenLabel,
  sortByAttention,
  supportLine,
  toVerdictKey,
  type CoachFilter,
} from "@/api/coachView";
import type { ExerciseStatus } from "@/api/types";
import { getExerciseIdByUuid, getOutboxItem } from "@/db/queries";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import { useExerciseStatuses } from "@/hooks/useExerciseStatuses";
import { useTheme } from "@/theme";

export const FILTER_PARAM: Record<string, CoachFilter> = {
  estagnados: "stalled",
  regredindo: "regressing",
  progredindo: "progressing",
};

export function filterFromParam(p: string | undefined): CoachFilter {
  return (p && FILTER_PARAM[p]) || "all";
}

export function paramFromFilter(f: CoachFilter): string | undefined {
  return Object.entries(FILTER_PARAM).find(([, v]) => v === f)?.[0];
}

const FILTERS: { id: CoachFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "stalled", label: "Estagnados" },
  { id: "regressing", label: "Regredindo" },
  { id: "progressing", label: "Progredindo" },
];

/** Tiny e1RM trend: decorative (the row's spoken label carries the numbers). */
function Sparkline({ values }: { values: number[] }) {
  const { colors } = useTheme();
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 24, width: 44 }}
    >
      {values.map((v, i) => (
        <View
          key={i}
          style={{
            flex: 1,
            height: 6 + ((v - min) / span) * 18,
            borderRadius: 1,
            backgroundColor: i === values.length - 1 ? colors["ink-soft"] : colors["ink-faint"],
          }}
        />
      ))}
    </View>
  );
}

function Row({ s }: { s: ExerciseStatus }) {
  const { colors } = useTheme();
  const id = getExerciseIdByUuid(s.exerciseUuid);
  const day = dayLabel(s.lastDate);
  const trend = (s.evidence ?? []).map((e) => e.e1rm).filter((v): v is number => v != null);
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={rowSpokenLabel(s)}
      disabled={id == null}
      onPress={() => id != null && router.push(`/exercises/${id}`)}
      style={{
        minHeight: 64,
        paddingVertical: 10,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        borderBottomWidth: 1,
        borderBottomColor: colors["surface-border"],
      }}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }} numberOfLines={1}>
          {s.name}
        </Text>
        <CoachVerdictBadge value={s.state} />
        <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }} numberOfLines={1}>
          {[supportLine(s), day].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <Sparkline values={trend.slice(-6)} />
      <MaterialCommunityIcons name="chevron-right" size={20} color={colors["ink-mute"]} />
    </TouchableOpacity>
  );
}

function Skeleton() {
  const { colors } = useTheme();
  return (
    <View accessibilityLabel="Carregando" aria-busy>
      {Array.from({ length: 6 }).map((_, i) => (
        <View key={i} style={{ minHeight: 64, justifyContent: "center", gap: 6, borderBottomWidth: 1, borderBottomColor: colors["surface-border"] }}>
          <View style={{ height: 14, width: "55%", borderRadius: 6, backgroundColor: colors["surface-tint"] }} />
          <View style={{ height: 10, width: "35%", borderRadius: 5, backgroundColor: colors["surface-tint"] }} />
        </View>
      ))}
    </View>
  );
}

/** S5 · Evolução › Coach: one line per strength exercise, in attention order. */
export function CoachTab({ filter, onFilter }: { filter: CoachFilter; onFilter: (f: CoachFilter) => void }) {
  const state = useCoachState();
  const connected = !!state.connection;
  const list = useExerciseStatuses(connected);
  const key = useApiResource(() => coach.getKey(), connected && !list.error);
  const settings = useApiResource(() => coach.getSettings(), connected && !list.error);

  const sorted = useMemo(() => sortByAttention(list.rows), [list.rows]);
  const counts = useMemo(() => countByFilter(list.rows), [list.rows]);
  const visible = sorted.filter((r) => matchesFilter(toVerdictKey(r.state), filter));

  if (!connected) {
    return (
      <View className={CARD} style={{ gap: 8 }}>
        <Text className="font-sans text-ink font-semibold" style={{ fontSize: 16 }}>
          O Coach lê o seu histórico
        </Text>
        <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>
          Ele avisa quando um exercício trava ou regride, e sugere o próximo passo.
        </Text>
        <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>
          Os dados vão só para a sua API, que você hospeda.
        </Text>
        <View style={{ marginTop: 4, alignSelf: "flex-start" }}>
          <ActionButton label="Conectar à API" onPress={() => router.push("/coach/connect")} />
        </View>
      </View>
    );
  }

  const bootstrapping = getOutboxItem("bootstrap", "all")?.status === "pending";
  const noKey = key.data && !key.data.configured;
  const noModel = !noKey && settings.data && !settings.data.model;

  return (
    <View style={{ gap: 12 }}>
      {state.needsRepair && (
        <CoachStatusNotice
          tone="red"
          icon="link-variant-off"
          title="Este aparelho foi desconectado"
          text="Conecte de novo com um código novo."
          action={{ label: "Conectar de novo", onPress: () => router.push("/coach/connect") }}
          live
        />
      )}
      {bootstrapping && <Spinner label="Enviando seu histórico…" />}
      {(noKey || noModel) && !state.needsRepair && (
        <CoachStatusNotice
          tone="amber"
          icon={noKey ? "key-outline" : "robot-outline"}
          title={`Comentários do Coach desligados: falta ${noKey ? "a chave" : "o modelo"}`}
          action={{ label: "Resolver", onPress: () => router.push("/coach/settings") }}
        />
      )}
      {list.error && list.rows.length > 0 && (
        <CoachStatusNotice
          icon="lan-disconnect"
          title={`Sem conexão com a API${list.cachedAt ? ` · dados de ${agoLabel(list.cachedAt)}` : ""}`}
          action={{ label: "Tentar de novo", onPress: list.reload }}
        />
      )}

      {!state.needsRepair && <PendingProposals enabled={connected} />}

      {list.rows.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {FILTERS.map((f) => (
            <FilterChip key={f.id} label={`${f.label} ${counts[f.id]}`} active={filter === f.id} onPress={() => onFilter(f.id)} />
          ))}
        </View>
      )}

      {!list.loaded || (list.loading && list.rows.length === 0) ? (
        <Skeleton />
      ) : list.error && list.rows.length === 0 ? (
        <CoachStatusNotice
          icon="lan-disconnect"
          title="Sem conexão com a API"
          text="Não foi possível ler o Coach agora."
          action={{ label: "Tentar de novo", onPress: list.reload }}
        />
      ) : list.rows.length === 0 ? (
        <View className={CARD} style={{ gap: 4 }}>
          <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }}>Nada para analisar ainda</Text>
          <Text className="font-sans text-ink-mute" style={{ fontSize: 13 }}>
            Registre treinos de força; o Coach lê os exercícios das últimas 6 semanas.
          </Text>
        </View>
      ) : (
        <View>
          {allInsufficient(list.rows) && (
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 8 }}>
              O Coach precisa de 4 sessões em 3 semanas por exercício para dizer se travou.
            </Text>
          )}
          {visible.length === 0 ? (
            <View style={{ gap: 8, paddingVertical: 12, alignItems: "flex-start" }}>
              <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>
                {filter === "stalled"
                  ? "Nenhum exercício estagnado agora."
                  : filter === "regressing"
                    ? "Nenhum exercício regredindo agora."
                    : "Nenhum exercício progredindo agora."}
              </Text>
              <ActionButton variant="secondary" label="Ver todos" onPress={() => onFilter("all")} />
            </View>
          ) : (
            visible.map((s) => <Row key={s.exerciseUuid} s={s} />)
          )}
        </View>
      )}

      <AppliedChanges />
      <NewSplitEntry />
    </View>
  );
}
