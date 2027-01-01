import { useState } from "react";
import { Text, View } from "react-native";
import { ActionButton } from "@/components/ui/ActionButton";
import { Input } from "@/components/ui/input";
import { confirmAction } from "@/components/AppModal";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { formatUsd, maskedKey, spokenKey, timeAgo } from "@/api/coachFormat";
import type { OpenRouterKeyStatus, OpenRouterKeyTest } from "@/api/types";
import { useApiResource } from "@/hooks/useApiResource";
import { useTheme } from "@/theme";
import { CARD, CoachStatusNotice, FieldLabel, Spinner } from "./CoachUi";

function keyErrorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "openrouter_invalid_key") return "O OpenRouter recusou essa chave.";
    if (e.code === "network" || e.code === "timeout") return "Sem conexão com a API. Tente de novo.";
    return e.message;
  }
  return "Não foi possível salvar a chave.";
}

/** S2.2 · OpenRouter key: typed here once, sent to the server, never read back (only the last 4 characters). */
export function KeySection({ onChanged }: { onChanged?: () => void }) {
  const { colors } = useTheme();
  const key = useApiResource<OpenRouterKeyStatus>(() => coach.getKey());
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [test, setTest] = useState<{ info: OpenRouterKeyTest; at: string } | null>(null);
  const [testError, setTestError] = useState<ApiError | null>(null);

  const status = key.data;
  const hasKey = !!status?.configured;

  const save = async () => {
    const typed = value.trim();
    if (!typed) return;
    setBusy("save");
    setError(null);
    try {
      const res = await coach.putKey(typed);
      setValue(""); // the key leaves the React state as soon as it is sent
      setReveal(false);
      setEditing(false);
      setTest(null);
      setSaved(`Chave salva, terminada em ${res.last4 ?? ""}`);
      key.reload();
      onChanged?.();
    } catch (e) {
      // Kept in the field on a rejection so a typo can be fixed; cleared on anything else.
      if (!(e instanceof ApiError && (e.code === "openrouter_invalid_key" || e.code === "validation_failed"))) setValue("");
      setError(keyErrorText(e));
    } finally {
      setBusy(null);
    }
  };

  const runTest = async () => {
    setBusy("test");
    setTestError(null);
    try {
      setTest({ info: await coach.testKey(), at: new Date().toISOString() });
    } catch (e) {
      setTestError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(null);
    }
  };

  const remove = () =>
    confirmAction(
      "Remover a chave?",
      "As próximas análises ficam sem o comentário do Coach até você salvar outra chave. Os números continuam.",
      "Remover",
      () => {
        coach
          .deleteKey()
          .then(() => {
            setTest(null);
            key.reload();
            onChanged?.();
          })
          .catch((e: unknown) => setError(keyErrorText(e)));
      }
    );

  const field = (
    <View>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <Input
            value={value}
            onChangeText={setValue}
            placeholder="sk-or-…"
            secureTextEntry={!reveal}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            importantForAutofill="no"
            editable={busy === null}
            accessibilityLabel="Chave do OpenRouter"
          />
        </View>
        <ActionButton variant="secondary" label={reveal ? "Ocultar" : "Mostrar"} onPress={() => setReveal((v) => !v)} />
      </View>
      <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 8 }}>
        A chave fica cifrada no seu servidor. Este aparelho nunca recebe a chave de volta: só mostramos os 4 últimos
        caracteres.
      </Text>
      {busy === "save" && <View style={{ marginTop: 8 }}><Spinner label="Validando com o OpenRouter…" /></View>}
      {error && (
        <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 13, marginTop: 8 }}>
          {error}
        </Text>
      )}
      <View style={{ flexDirection: "row", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <ActionButton label="Salvar chave" onPress={() => void save()} disabled={busy !== null || !value.trim()} />
        {hasKey && (
          <ActionButton
            variant="secondary"
            label="Cancelar"
            onPress={() => {
              setEditing(false);
              setValue("");
              setError(null);
            }}
          />
        )}
      </View>
      <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 10 }}>
        Onde pego uma chave? No OpenRouter (navegador): Keys › Create key. Defina um limite de crédito na própria chave.
      </Text>
    </View>
  );

  return (
    <View style={{ marginBottom: 24 }}>
      <FieldLabel>CHAVE DO OPENROUTER</FieldLabel>
      <View className={CARD}>
        {key.loading && !status ? (
          <Spinner label="Carregando…" />
        ) : key.error && !status ? (
          <CoachStatusNotice
            icon="lan-disconnect"
            title="Sem conexão com a API"
            text="Confira se o servidor está no ar e tente de novo."
            action={{ label: "Tentar de novo", onPress: key.reload }}
          />
        ) : hasKey && !editing ? (
          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text
                accessibilityLabel={spokenKey(status?.last4)}
                className="font-sans text-ink font-semibold"
                style={{ fontSize: 15 }}
              >
                Chave {maskedKey(status?.last4)}
              </Text>
              <Text className="font-sans" style={{ color: colors["accent-green"], fontSize: 13 }}>
                {status?.status === "ok" ? "✓ Válida" : (status?.status ?? "")}
              </Text>
            </View>
            {saved && (
              <Text accessibilityLiveRegion="polite" className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                {saved}
              </Text>
            )}
            {test && (
              <View accessibilityLiveRegion="polite" style={{ gap: 2 }}>
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                  {test.info.limitRemaining == null
                    ? "Sem limite de gasto"
                    : `Créditos restantes: ${formatUsd(test.info.limitRemaining)}`}
                  {` · usados ${formatUsd(test.info.usage)}`}
                </Text>
                {test.info.isFreeTier && (
                  <Text className="font-sans text-ink-soft" style={{ fontSize: 12 }}>
                    Plano grátis · Modelos pagos podem falhar sem créditos.
                  </Text>
                )}
                <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                  Testada {timeAgo(test.at)}
                </Text>
              </View>
            )}
            {testError && (
              <CoachStatusNotice
                tone={testError.code === "openrouter_insufficient_credits" ? "amber" : "red"}
                icon={testError.code === "openrouter_invalid_key" ? "key-remove" : "credit-card-off-outline"}
                title={
                  testError.code === "openrouter_invalid_key"
                    ? "Chave recusada"
                    : testError.code === "openrouter_insufficient_credits"
                      ? "Sem créditos no OpenRouter"
                      : "Não foi possível testar"
                }
                text={
                  testError.code === "openrouter_invalid_key"
                    ? `O OpenRouter não aceitou a chave terminada em ${status?.last4 ?? ""}.`
                    : testError.message
                }
                live
              />
            )}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
              <ActionButton label={busy === "test" ? "Testando…" : "Testar"} variant="secondary" onPress={() => void runTest()} disabled={busy !== null} />
              <ActionButton label="Trocar" variant="secondary" onPress={() => setEditing(true)} />
              <ActionButton label="Remover" variant="secondary" onPress={remove} />
            </View>
          </View>
        ) : (
          field
        )}
      </View>
    </View>
  );
}
