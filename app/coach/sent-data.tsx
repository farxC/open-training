import { useState } from "react";
import { ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { ScreenHeader } from "@/components/ScreenHeader";
import { CARD, CoachStatusNotice, Spinner } from "@/components/coach/CoachUi";
import { coach } from "@/api/coach";
import { formatUsd, shortDate } from "@/api/coachFormat";
import type { Analysis } from "@/api/types";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import { useTheme } from "@/theme";

const STATUS_LABEL: Record<string, string> = {
  queued: "Na fila",
  running: "Analisando",
  done: "Pronta",
  failed: "Erro",
  needs_key: "Sem chave",
  needs_model: "Sem modelo",
};

function Context({ id }: { id: string }) {
  const ctx = useApiResource<unknown>(() => coach.analysisContext(id));
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const { colors } = useTheme();
  if (ctx.loading && ctx.data === undefined) return <Spinner label="Carregando…" />;
  if (ctx.error) {
    return <CoachStatusNotice icon="lan-disconnect" title="Sem conexão com a API" action={{ label: "Tentar de novo", onPress: ctx.reload }} />;
  }
  const obj = (ctx.data && typeof ctx.data === "object" ? ctx.data : { dados: ctx.data }) as Record<string, unknown>;
  return (
    <View style={{ gap: 6 }}>
      {Object.entries(obj).map(([key, value]) => {
        const open = !!openKeys[key];
        return (
          <View key={key}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={key}
              onPress={() => setOpenKeys((s) => ({ ...s, [key]: !open }))}
              style={{ flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6 }}
            >
              <MaterialCommunityIcons name={open ? "chevron-down" : "chevron-right"} size={20} color={colors["ink-mute"]} />
              <Text className="font-data text-ink" style={{ fontSize: 13 }}>{key}</Text>
            </TouchableOpacity>
            {open && (
              <Text selectable className="font-data text-ink-soft" style={{ fontSize: 11 }}>
                {JSON.stringify(value, null, 2)}
              </Text>
            )}
          </View>
        );
      })}
      <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 4 }}>
        A chave do OpenRouter nunca entra nesses dados.
      </Text>
    </View>
  );
}

function runTitle(a: Analysis): string {
  return a.kind === "session" ? "Análise da sessão" : "Explicação de exercício";
}

/** S2.6 · Ver dados enviados: the last runs and exactly what the model received. */
export default function CoachSentDataScreen() {
  const desktop = useWindowDimensions().width >= 960;
  const state = useCoachState();
  const list = useApiResource(() => coach.analyses("?limit=30"), !!state.connection);
  const [openId, setOpenId] = useState<string | null>(null);
  const column = desktop ? { width: 720, alignSelf: "center" as const } : undefined;

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title="Dados enviados" fallbackHref="/coach/settings" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <View style={column}>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 12 }}>
            Estes são os dados que o Coach mandou ao modelo em cada análise. Toque numa análise para ver.
          </Text>
          {!state.connection ? (
            <CoachStatusNotice icon="lan-disconnect" title="Coach desconectado" text="Conecte o Coach para ver os dados enviados." />
          ) : list.loading && !list.data ? (
            <Spinner label="Carregando…" />
          ) : list.error && !list.data ? (
            <CoachStatusNotice icon="lan-disconnect" title="Sem conexão com a API" text="Não foi possível carregar as análises." action={{ label: "Tentar de novo", onPress: list.reload }} />
          ) : !list.data?.analyses.length ? (
            <View className={CARD}>
              <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }}>Nenhuma análise ainda</Text>
              <Text className="font-sans text-ink-mute" style={{ fontSize: 13, marginTop: 4 }}>
                Depois do primeiro treino analisado, os dados enviados aparecem aqui.
              </Text>
            </View>
          ) : (
            list.data.analyses.map((a) => {
              const open = openId === a.id;
              const tokens = a.usage ? (a.usage.promptTokens ?? 0) + (a.usage.completionTokens ?? 0) : null;
              return (
                <View key={a.id} className={CARD} style={{ marginBottom: 10 }}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    onPress={() => setOpenId(open ? null : a.id)}
                    style={{ minHeight: 44, justifyContent: "center" }}
                  >
                    <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }}>
                      {runTitle(a)} · {STATUS_LABEL[a.status] ?? a.status}
                    </Text>
                    <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 2 }}>
                      {shortDate(a.createdAt)}
                      {a.model ? ` · ${a.model}` : ""}
                      {tokens != null ? ` · ${tokens} tokens` : ""}
                      {a.usage?.costUsd != null ? ` · ${formatUsd(a.usage.costUsd)}` : ""}
                    </Text>
                  </TouchableOpacity>
                  {open && <View style={{ marginTop: 8 }}><Context id={a.id} /></View>}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}
