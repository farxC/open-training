import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ActionButton } from "@/components/ui/ActionButton";
import { Input } from "@/components/ui/input";
import { CoachStatusNotice, FieldLabel, ProgressBar, Spinner } from "@/components/coach/CoachUi";
import { ApiError } from "@/api/client";
import { coach, connectToCoach, devicePlatform } from "@/api/coach";
import {
  defaultDeviceName,
  isCompletePairingCode,
  maskPairingCode,
  needsHttpsWarning,
  normalizeApiUrl,
  pairingCodeValue,
  validDeviceName,
} from "@/api/coachFormat";
import { getSavedUrl } from "@/api/connection";
import { flushOutbox } from "@/api/outbox";
import { useCoachState } from "@/hooks/useCoachState";
import { getCoachUploadCounts, getOutboxItem } from "@/db/queries";
import { useTheme } from "@/theme";
import { pluralize } from "@/utils/plural";

type UrlStatus = "idle" | "checking" | "ok" | "unreachable" | "not_api";
type Phase = "form" | "connecting" | "uploading" | "done";

const SENT_ITEMS = [
  "Sessões e séries registradas",
  "Check-ins depois do treino",
  "Catálogo de exercícios e a rotina",
  "Objetivo, dias por semana, limitações e ano de nascimento (se você informar)",
];

/** S1 · Conectar à API: address + pairing code, then the history goes up in the background. */
export default function CoachConnectScreen() {
  const { colors } = useTheme();
  const desktop = useWindowDimensions().width >= 960;
  const state = useCoachState();

  const [url, setUrl] = useState(getSavedUrl() ?? "");
  const [urlStatus, setUrlStatus] = useState<UrlStatus>("idle");
  const [version, setVersion] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [code, setCode] = useState("");
  const [deviceName, setDeviceName] = useState(defaultDeviceName(devicePlatform()));
  const [phase, setPhase] = useState<Phase>("form");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showSent, setShowSent] = useState(false);
  const codeRef = useRef<{ focus: () => void } | null>(null);

  const normalized = normalizeApiUrl(url);

  const verify = async () => {
    if (!normalized) return;
    setUrlStatus("checking");
    setShowDetails(false);
    try {
      const res = await coach.health(normalized);
      if (res && typeof res.version === "string" && typeof res.rulesVersion !== "undefined") {
        setVersion(res.version);
        setUrlStatus("ok");
      } else {
        setUrlStatus("not_api");
      }
    } catch (e) {
      // A server that answers with something else is not ours; silence is "unreachable".
      setUrlStatus(e instanceof ApiError && e.status > 0 && e.code !== "internal" ? "not_api" : "unreachable");
    }
  };

  const canConnect =
    !!normalized && isCompletePairingCode(code) && validDeviceName(deviceName) && phase === "form";

  const connect = async () => {
    if (!normalized || !canConnect) return;
    setPhase("connecting");
    setCodeError(null);
    setFormError(null);
    try {
      await connectToCoach({ url: normalized, code: pairingCodeValue(code), deviceName: deviceName.trim() });
      setCode(""); // the code is single-use and is not kept
      setPhase("uploading");
    } catch (e) {
      setPhase("form");
      const err = e instanceof ApiError ? e : null;
      if (err?.code === "pairing_invalid") {
        setCodeError("Código inválido ou expirado. Gere um novo no servidor.");
        setTimeout(() => codeRef.current?.focus(), 0);
      } else if (err?.code === "rate_limited") {
        const min = Math.max(1, Math.ceil(err.retryAfterSec / 60));
        setCodeError(`Muitas tentativas. Tente de novo em ${min} min.`);
      } else if (err?.code === "network" || err?.code === "timeout") {
        setFormError("Não conseguimos falar com a API. Confira o endereço e tente de novo.");
      } else {
        setFormError(err?.message ?? "Não foi possível conectar.");
      }
    }
  };

  // The upload is the bootstrap item of the outbox: done when it left the queue.
  const bootstrapPending = state.connection ? getOutboxItem("bootstrap", "all") : null;
  useEffect(() => {
    if (phase === "uploading" && state.connection && !bootstrapPending) setPhase("done");
  }, [phase, state.connection, bootstrapPending]);

  const counts = getCoachUploadCounts();
  const countLine = `${pluralize(counts.sessions, "sessão", "sessões")} · ${pluralize(counts.exercises, "exercício", "exercícios")}`;
  const stalled = bootstrapPending && (bootstrapPending.status === "dead" || bootstrapPending.attempts > 0);

  const column = desktop ? { width: 480, alignSelf: "center" as const } : undefined;

  return (
    <View className="flex-1 bg-surface">
      <ScreenHeader title="Conectar à API" fallbackHref="/settings" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <View style={column}>
          {phase === "uploading" || phase === "done" ? (
            <View style={{ gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <MaterialCommunityIcons name="check-circle" size={22} color={colors["accent-green"]} />
                <Text accessibilityRole="header" className="font-display text-ink" style={{ fontSize: 22 }}>
                  Conectado
                </Text>
              </View>
              {phase === "uploading" ? (
                <>
                  <Text className="font-sans text-ink font-semibold">Enviando seu histórico</Text>
                  <ProgressBar now={1} max={2} label="Enviando o histórico" />
                  <Text className="font-sans text-ink-mute text-xs">{countLine}</Text>
                  {stalled ? (
                    <CoachStatusNotice
                      tone="neutral"
                      icon="cloud-upload-outline"
                      title="O histórico vai ser enviado em segundo plano"
                      text="O pareamento continua válido. Tentamos de novo sozinhos."
                      action={{ label: "Tentar agora", onPress: () => void flushOutbox() }}
                    />
                  ) : (
                    <Text className="font-sans text-ink-mute text-xs">Pode usar o app enquanto isso.</Text>
                  )}
                  <ActionButton variant="secondary" label="Continuar" onPress={() => router.replace("/settings")} />
                </>
              ) : (
                <>
                  <ProgressBar now={2} max={2} label="Histórico enviado" />
                  <Text className="font-sans text-ink font-semibold">Tudo enviado.</Text>
                  <Text className="font-sans text-ink-mute text-xs">{countLine}</Text>
                  <ActionButton label="Configurar o Coach" onPress={() => router.replace("/coach/settings")} />
                </>
              )}
            </View>
          ) : (
            <>
              <Text className="font-sans text-ink-soft" style={{ fontSize: 14, lineHeight: 20 }}>
                O Coach roda no seu servidor. Este aparelho se conecta com o endereço e um código de pareamento gerado
                lá. Não há cadastro.
              </Text>

              <FieldLabel>ENDEREÇO DA API</FieldLabel>
              <Input
                value={url}
                onChangeText={(t) => {
                  setUrl(t);
                  setUrlStatus("idle");
                }}
                onBlur={() => normalized && urlStatus === "idle" && void verify()}
                placeholder="https://treino.meuservidor.com"
                keyboardType="url"
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="URL"
                editable={phase === "form"}
                accessibilityLabel="Endereço da API"
              />
              {urlStatus === "checking" && <Spinner label="Procurando a API…" />}
              {urlStatus === "ok" && (
                <Text className="font-sans" style={{ color: colors["accent-green"], fontSize: 13, marginTop: 6 }}>
                  ✓ API encontrada · versão {version}
                </Text>
              )}
              {urlStatus === "unreachable" && (
                <View accessibilityLiveRegion="polite" style={{ marginTop: 6, gap: 4 }}>
                  <Text className="font-sans" style={{ color: colors["accent-red"], fontSize: 13 }}>
                    Não encontramos uma API nesse endereço.
                  </Text>
                  <Text
                    accessibilityRole="button"
                    className="font-sans text-ink-soft"
                    style={{ fontSize: 12, textDecorationLine: "underline" }}
                    onPress={() => setShowDetails((v) => !v)}
                  >
                    Detalhes
                  </Text>
                  {showDetails && (
                    <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                      Confira o endereço e se o servidor está no ar. No navegador, o servidor também precisa liberar
                      este site em OT_CORS_ORIGINS.
                    </Text>
                  )}
                </View>
              )}
              {urlStatus === "not_api" && (
                <Text className="font-sans" style={{ color: colors["accent-red"], fontSize: 13, marginTop: 6 }}>
                  Esse endereço respondeu, mas não é uma API do open-training.
                </Text>
              )}
              {normalized && needsHttpsWarning(normalized) && (
                <Text className="font-sans" style={{ color: colors["accent-amber-ink"], fontSize: 12, marginTop: 6 }}>
                  Sem HTTPS, o código e o token passam sem proteção. Use só na sua rede local.
                </Text>
              )}
              <View style={{ marginTop: 8, alignSelf: "flex-start" }}>
                <ActionButton
                  variant="secondary"
                  label="Verificar"
                  icon="check-network-outline"
                  disabled={!normalized || urlStatus === "checking" || phase !== "form"}
                  onPress={() => void verify()}
                />
              </View>

              <FieldLabel>CÓDIGO DE PAREAMENTO</FieldLabel>
              <Input
                ref={codeRef as never}
                value={code}
                onChangeText={(t) => {
                  setCode(maskPairingCode(t));
                  setCodeError(null);
                }}
                placeholder="ABCD-EFGH"
                autoCapitalize="characters"
                autoCorrect={false}
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                editable={phase === "form"}
                accessibilityLabel="Código de pareamento"
                accessibilityHint={codeError ?? undefined}
                className="font-data"
              />
              {codeError ? (
                <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 13, marginTop: 6 }}>
                  {codeError}
                </Text>
              ) : (
                <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 6 }}>
                  Gere no servidor com `otctl pair --new-user`, ou em outro aparelho já conectado. Vale 15 minutos e só
                  uma vez.
                </Text>
              )}

              <FieldLabel>NOME DESTE APARELHO</FieldLabel>
              <Input
                value={deviceName}
                onChangeText={setDeviceName}
                maxLength={40}
                editable={phase === "form"}
                accessibilityLabel="Nome deste aparelho"
              />

              {formError && (
                <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 13, marginTop: 12 }}>
                  {formError}
                </Text>
              )}

              <View style={{ marginTop: 20 }}>
                <ActionButton
                  label={phase === "connecting" ? "Conectando…" : "Conectar"}
                  onPress={() => void connect()}
                  disabled={!canConnect}
                />
              </View>

              <Text
                accessibilityRole="button"
                className="font-sans text-ink-soft"
                style={{ fontSize: 13, marginTop: 16, textDecorationLine: "underline" }}
                onPress={() => setShowSent((v) => !v)}
              >
                O que é enviado ›
              </Text>
              {showSent && (
                <View style={{ marginTop: 8, gap: 4 }}>
                  {SENT_ITEMS.map((i) => (
                    <Text key={i} className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                      • {i}
                    </Text>
                  ))}
                  <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 4 }}>
                    Não vai nome, foto nem e-mail. A chave do OpenRouter fica cifrada no servidor.
                  </Text>
                </View>
              )}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
