import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { ActionButton } from "@/components/ui/ActionButton";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { confirmAction } from "@/components/AppModal";
import { coach } from "@/api/coach";
import { countdownLabel, hostLabel, timeAgo } from "@/api/coachFormat";
import { getSavedUrl } from "@/api/connection";
import type { CoachDevice, PairingCode } from "@/api/types";
import { useApiResource } from "@/hooks/useApiResource";
import { CARD, CoachStatusNotice, FieldLabel, Spinner } from "./CoachUi";

/** S2.5 · Devices paired to this account, revoke, and a pairing code for another device. */
export function DevicesSection() {
  const devices = useApiResource<CoachDevice[]>(() => coach.devices());
  const [code, setCode] = useState<PairingCode | null>(null);
  const [codeError, setCodeError] = useState(false);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [open]);

  const expired = !!code && new Date(code.expiresAt).getTime() <= now.getTime();

  const generate = async () => {
    setOpen(true);
    setCode(null);
    setCodeError(false);
    try {
      setCode(await coach.newPairingCode());
    } catch {
      setCodeError(true);
    }
  };

  const revoke = (d: CoachDevice) =>
    confirmAction(
      `Desconectar ${d.name}?`,
      "Esse aparelho deixa de enviar e receber análises. Os treinos dele continuam nele.",
      "Desconectar",
      () => {
        coach.revokeDevice(d.id).then(devices.reload).catch(() => devices.reload());
      }
    );

  return (
    <View style={{ marginBottom: 24 }}>
      <FieldLabel>APARELHOS</FieldLabel>
      <View className={CARD} style={{ gap: 10 }}>
        {devices.loading && !devices.data ? (
          <Spinner label="Carregando…" />
        ) : devices.error && !devices.data ? (
          <CoachStatusNotice
            icon="lan-disconnect"
            title="Sem conexão com a API"
            action={{ label: "Tentar de novo", onPress: devices.reload }}
          />
        ) : (
          devices.data?.map((d) => (
            <View key={d.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 }}>
              <View style={{ flex: 1 }}>
                <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14 }}>
                  {d.name}
                  {d.current ? " · este aparelho" : ""}
                </Text>
                <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                  {d.platform} · visto {d.lastSeenAt ? timeAgo(d.lastSeenAt) : "nunca"}
                </Text>
              </View>
              {!d.current && <ActionButton variant="secondary" label="Desconectar" onPress={() => revoke(d)} />}
            </View>
          ))
        )}
        <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
          Cada aparelho envia as próprias sessões; o Coach junta tudo numa análise só.
        </Text>
        <View style={{ flexDirection: "row" }}>
          <ActionButton variant="secondary" label="Conectar outro aparelho" onPress={() => void generate()} />
        </View>
      </View>

      <Dialog open={open} onOpenChange={setOpen}>
        <SheetDialogContent desktopMaxWidth={420} aria-describedby={undefined}>
          <View className="px-5 pb-2 pt-5">
            <DialogTitle className="font-display text-lg leading-6">Conectar outro aparelho</DialogTitle>
          </View>
          <View className="px-5 pb-5" style={{ gap: 12 }}>
            {codeError ? (
              <CoachStatusNotice tone="red" icon="lan-disconnect" title="Não foi possível gerar o código" text="Sem conexão com a API." action={{ label: "Tentar de novo", onPress: () => void generate() }} live />
            ) : !code ? (
              <Spinner label="Gerando código…" />
            ) : (
              <View style={{ gap: 6 }}>
                <Text
                  accessibilityLabel={`Código ${code.code.split("").join(" ")}`}
                  selectable
                  className="font-data text-ink"
                  style={{ fontSize: 32, letterSpacing: 3, textAlign: "center" }}
                >
                  {code.code}
                </Text>
                <Text accessibilityLiveRegion="polite" className="font-sans text-ink-mute" style={{ textAlign: "center", fontSize: 13 }}>
                  {expired ? "Código expirado" : `Vale por ${countdownLabel(code.expiresAt, now)}`}
                </Text>
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                  No outro aparelho: Ajustes › Coach › Conectar à API. Endereço: {hostLabel(getSavedUrl() ?? "")}
                </Text>
              </View>
            )}
            <View style={{ flexDirection: "row", gap: 8 }}>
              {(expired || codeError) && <ActionButton label="Gerar outro" onPress={() => void generate()} />}
              <ActionButton variant="secondary" label="Fechar" onPress={() => setOpen(false)} />
            </View>
          </View>
        </SheetDialogContent>
      </Dialog>
    </View>
  );
}
