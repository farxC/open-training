import { Text, TouchableOpacity, View } from "react-native";
import { router } from "expo-router";
import { ActionButton } from "@/components/ui/ActionButton";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import { coach } from "@/api/coach";
import { hostLabel } from "@/api/coachFormat";
import { maskedKey } from "@/api/coachFormat";
import { CARD, CoachStatusNotice, SectionLabel, StatusLine } from "./CoachUi";
import type { Tone } from "./CoachUi";
import { pluralize } from "@/utils/plural";

/** "COACH" at the top of Ajustes: connect, or a summary that opens the Coach settings. */
export function CoachSection() {
  const state = useCoachState();
  const connected = state.connection !== null;
  // Model / key are read from the API; offline the card just shows the connection.
  const settings = useApiResource(() => coach.getSettings(), connected);
  const key = useApiResource(() => coach.getKey(), connected);

  if (!connected) {
    return (
      <View style={{ marginBottom: 24 }}>
        <SectionLabel>COACH</SectionLabel>
        {state.needsRepair ? (
          <CoachStatusNotice
            tone="red"
            icon="link-variant-off"
            title="Este aparelho foi desconectado"
            text="O token não vale mais. Conecte de novo com um código novo."
            action={{ label: "Conectar de novo", onPress: () => router.push("/coach/connect") }}
          />
        ) : (
          <View className={CARD} style={{ gap: 8 }}>
            <Text className="font-sans text-ink font-semibold text-base">Coach desconectado</Text>
            <Text className="font-sans text-ink-mute text-xs">Análises das sessões com IA, no seu servidor.</Text>
            <View style={{ marginTop: 4 }}>
              <ActionButton label="Conectar à API" icon="link-variant" onPress={() => router.push("/coach/connect")} />
            </View>
          </View>
        )}
      </View>
    );
  }

  let tone: Tone = "green";
  let status = "Conectado";
  if (state.dead.length > 0) {
    tone = "red";
    status = "Envio recusado";
  } else if (state.pending > 0 && state.queuedOffline) {
    tone = "amber";
    status = "Na fila";
  } else if (settings.data && !settings.data.model) {
    tone = "amber";
    status = "Escolha um modelo";
  } else if (key.data && !key.data.configured) {
    tone = "amber";
    status = "Falta a chave do OpenRouter";
  }
  const detail = [
    settings.data?.model ? `Modelo: ${settings.data.model}` : null,
    key.data?.last4 ? `chave ${maskedKey(key.data.last4)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View style={{ marginBottom: 24 }}>
      <SectionLabel>COACH</SectionLabel>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Coach, ${status}, ${hostLabel(state.connection?.url ?? "")}. Abrir configurações`}
        className={CARD}
        style={{ gap: 4 }}
        onPress={() => router.push("/coach/settings")}
      >
        <StatusLine tone={tone} text={`${status} · ${hostLabel(state.connection?.url ?? "")}`} />
        {detail ? <Text className="font-sans text-ink-mute text-xs">{detail}</Text> : null}
        {state.pending > 0 ? (
          <Text className="font-sans text-ink-mute text-xs">
            {pluralize(state.pending, "envio na fila", "envios na fila")}
          </Text>
        ) : null}
      </TouchableOpacity>
    </View>
  );
}
