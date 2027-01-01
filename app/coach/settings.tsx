import { useState } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ActionButton } from "@/components/ui/ActionButton";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { Input } from "@/components/ui/input";
import { confirmAction } from "@/components/AppModal";
import { CARD, CardRow, CoachStatusNotice, FieldLabel, Spinner, StatusLine } from "@/components/coach/CoachUi";
import { DevicesSection } from "@/components/coach/DevicesSection";
import { KeySection } from "@/components/coach/KeySection";
import { ModelSection } from "@/components/coach/ModelSection";
import { ProfileSection } from "@/components/coach/ProfileSection";
import { ApiError } from "@/api/client";
import { deleteCoachAccount, disconnectCoach } from "@/api/coach";
import { coach } from "@/api/coach";
import { hostLabel, timeAgo } from "@/api/coachFormat";
import { flushOutbox } from "@/api/outbox";
import { deleteOutbox, reviveOutbox } from "@/db/queries";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import type { CoachSettings } from "@/api/types";
import { useTheme } from "@/theme";
import { pluralize } from "@/utils/plural";

const KIND_LABEL: Record<string, string> = {
  bootstrap: "Histórico inicial",
  catalog: "Catálogo de exercícios",
  routine: "Rotina",
  session: "Sessão",
};

/** S2 · Configurar o Coach: connection, key, model, profile, devices, danger zone. */
export default function CoachSettingsScreen() {
  const { colors } = useTheme();
  const desktop = useWindowDimensions().width >= 960;
  const state = useCoachState();
  const settings = useApiResource<CoachSettings>(() => coach.getSettings(), !!state.connection);
  const [sending, setSending] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);
  const [local, setLocal] = useState<CoachSettings | null>(null);

  const column = desktop ? { width: 720, alignSelf: "center" as const } : undefined;
  const data = local ?? settings.data;

  if (!state.connection) {
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader title="Coach" fallbackHref="/settings" />
        <View style={{ padding: 16, ...(column ?? {}) }}>
          <CoachStatusNotice
            icon="lan-disconnect"
            title="Coach desconectado"
            text="Conecte este aparelho a uma API para configurar o Coach."
            action={{ label: "Conectar à API", onPress: () => router.replace("/coach/connect") }}
          />
        </View>
      </View>
    );
  }

  const sendNow = async () => {
    setSending(true);
    try {
      await flushOutbox();
    } finally {
      setSending(false);
      state.refresh();
    }
  };

  const retryDead = (id: number) => {
    reviveOutbox(id, new Date().toISOString());
    state.refresh();
    void flushOutbox().finally(state.refresh);
  };

  const doDisconnect = async (flushFirst: boolean) => {
    setBusy(true);
    try {
      await disconnectCoach({ flushFirst });
      setDisconnectOpen(false);
      router.replace("/settings");
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    setBusy(true);
    setDangerError(null);
    try {
      await deleteCoachAccount();
      setDeleteOpen(false);
      router.replace("/settings");
    } catch (e) {
      setDangerError(
        e instanceof ApiError && (e.code === "network" || e.code === "timeout")
          ? "Sem conexão com a API. Conecte-se e tente de novo."
          : "Não foi possível apagar os dados agora."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title="Coach" fallbackHref="/settings" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <View style={column}>
          {state.needsRepair && (
            <View style={{ marginBottom: 16 }}>
              <CoachStatusNotice
                tone="amber"
                icon="link-off"
                title="Aparelho desconectado"
                text="O servidor não reconhece mais este aparelho. Conecte de novo com um código novo."
                action={{ label: "Conectar de novo", onPress: () => router.push("/coach/connect") }}
                live
              />
            </View>
          )}

          <FieldLabel>CONEXÃO</FieldLabel>
          <View className={CARD} style={{ gap: 8 }}>
            <StatusLine tone={state.needsRepair ? "amber" : state.queuedOffline ? "amber" : "green"} text={state.needsRepair ? "Reconexão necessária" : state.queuedOffline ? "Sem conexão com a API" : "Conectado"} />
            <Text selectable className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
              {hostLabel(state.connection.url)}
            </Text>
            <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
              {state.connection.connectedAt ? `Conectado ${timeAgo(state.connection.connectedAt)}` : ""}
              {state.lastSync ? ` · último envio ${timeAgo(state.lastSync)}` : ""}
            </Text>
            {state.pending > 0 && (
              <View style={{ gap: 6 }}>
                <Text accessibilityLiveRegion="polite" className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                  {pluralize(state.pending, "envio na fila", "envios na fila")}
                </Text>
                <View style={{ flexDirection: "row" }}>
                  <ActionButton variant="secondary" label={sending ? "Enviando…" : "Enviar agora"} onPress={() => void sendNow()} disabled={sending} />
                </View>
              </View>
            )}
            {state.dead.map((item) => (
              <View key={item.id} style={{ gap: 6, paddingTop: 8 }}>
                <CoachStatusNotice
                  tone="red"
                  icon="alert-circle-outline"
                  title={`${KIND_LABEL[item.kind] ?? item.kind}: envio recusado`}
                  text={item.last_error ?? "O servidor recusou este envio."}
                  action={{ label: "Tentar de novo", onPress: () => retryDead(item.id) }}
                  secondary={{
                    label: "Descartar envio",
                    onPress: () =>
                      confirmAction("Descartar o envio?", "Esse dado não vai para o Coach. O treino continua salvo aqui.", "Descartar", () => {
                        deleteOutbox(item.id);
                        state.refresh();
                      }),
                  }}
                />
              </View>
            ))}
          </View>

          <KeySection />
          {settings.loading && !data ? (
            <Spinner label="Carregando configurações…" />
          ) : settings.error && !data ? (
            <CoachStatusNotice
              icon="lan-disconnect"
              title="Sem conexão com a API"
              text="Não foi possível carregar modelo e perfil."
              action={{ label: "Tentar de novo", onPress: settings.reload }}
            />
          ) : data ? (
            <>
              <ModelSection model={data.model} onSaved={(id) => setLocal({ ...data, model: id })} />
              <ProfileSection settings={data} onSaved={setLocal} />
            </>
          ) : null}

          <DevicesSection />

          <View className={CARD} style={{ marginBottom: 24 }}>
            <CardRow
              title="Ver dados enviados"
              lines={["O que o Coach recebeu nas últimas análises"]}
              onPress={() => router.push("/coach/sent-data")}
            />
          </View>

          <FieldLabel>ZONA DE PERIGO</FieldLabel>
          <View className={CARD} style={{ gap: 10, borderColor: colors["accent-red"] }}>
            <View style={{ flexDirection: "row" }}>
              <ActionButton variant="secondary" label="Desconectar este aparelho" onPress={() => setDisconnectOpen(true)} />
            </View>
            <View style={{ flexDirection: "row" }}>
              <ActionButton variant="secondary" label="Apagar meus dados da API" onPress={() => { setTyped(""); setDangerError(null); setDeleteOpen(true); }} />
            </View>
          </View>
        </View>
      </ScrollView>

      <Dialog open={disconnectOpen} onOpenChange={(o) => !busy && setDisconnectOpen(o)}>
        <SheetDialogContent desktopMaxWidth={420} aria-describedby={undefined}>
          <View className="px-5 pb-2 pt-5">
            <DialogTitle className="font-display text-lg leading-6">Desconectar este aparelho?</DialogTitle>
          </View>
          <View className="px-5 pb-5" style={{ gap: 12 }}>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>
              Os treinos daqui não são apagados. O aparelho para de enviar e de receber análises; as análises já feitas
              continuam na API.
            </Text>
            {state.pending > 0 && (
              <Text className="font-sans text-ink" style={{ fontSize: 14, fontWeight: "600" }}>
                {pluralize(state.pending, "envio ainda não foi", "envios ainda não foram")} para a API. Se desconectar
                agora, {state.pending === 1 ? "ele se perde" : "eles se perdem"}.
              </Text>
            )}
            {busy && <Spinner label="Desconectando…" />}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {state.pending > 0 && <ActionButton label="Enviar e desconectar" onPress={() => void doDisconnect(true)} disabled={busy} />}
              <ActionButton variant="secondary" label={state.pending > 0 ? "Desconectar sem enviar" : "Desconectar"} onPress={() => void doDisconnect(false)} disabled={busy} />
              <ActionButton variant="ghost" label="Cancelar" onPress={() => setDisconnectOpen(false)} disabled={busy} />
            </View>
          </View>
        </SheetDialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={(o) => !busy && setDeleteOpen(o)}>
        <SheetDialogContent desktopMaxWidth={460} aria-describedby={undefined}>
          <View className="px-5 pb-2 pt-5">
            <DialogTitle className="font-display text-lg leading-6">Apagar meus dados da API?</DialogTitle>
          </View>
          <View className="px-5 pb-5" style={{ gap: 12 }}>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>
              Apaga da API sessões, análises, chave do OpenRouter, configurações e aparelhos conectados. Isso não tem
              volta.
            </Text>
            <Text className="font-sans text-ink" style={{ fontSize: 14, fontWeight: "700" }}>
              Os treinos deste aparelho não são apagados.
            </Text>
            <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
              Cópias de segurança do servidor podem guardar esses dados por até 14 dias antes de sumirem.
            </Text>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
              Para confirmar, digite APAGAR:
            </Text>
            <Input value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} accessibilityLabel="Digite APAGAR para confirmar" />
            {dangerError && (
              <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 13 }}>
                {dangerError}
              </Text>
            )}
            {busy && <Spinner label="Apagando…" />}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <ActionButton label="Apagar tudo" onPress={() => void doDelete()} disabled={busy || typed.trim().toUpperCase() !== "APAGAR"} />
              <ActionButton variant="secondary" label="Cancelar" onPress={() => setDeleteOpen(false)} disabled={busy} />
            </View>
          </View>
        </SheetDialogContent>
      </Dialog>
    </View>
  );
}
