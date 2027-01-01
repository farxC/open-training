import { useState } from "react";
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ThemePicker } from "@/components/ThemePicker";
import { exportBackup } from "@/db/exportFile";
import { pickImportFile } from "@/db/importFile";
import { validateExportPayload } from "@/db/importExport";
import { applyImport } from "@/db/importExportApply";
import { notify } from "@/components/AppModal";
import { router } from "expo-router";
import { ActionButton } from "@/components/ui/ActionButton";
import { useTheme } from "@/theme";
import { pluralize } from "@/utils/plural";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { CoachSection } from "@/components/coach/CoachSection";

function SectionLabel({ children }: { children: string }) {
  return (
    <Text
      className="font-sans text-ink-mute"
      style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2, marginBottom: 10 }}
    >
      {children}
    </Text>
  );
}

export default function SettingsScreen() {
  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const { colors, scheme, preference } = useTheme();
  const desktop = useWindowDimensions().width >= 960;

  const handleExport = async () => {
    setBusy("export");
    try {
      await exportBackup();
    } catch (err) {
      notify("Erro ao exportar", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleImport = async () => {
    setBusy("import");
    try {
      const content = await pickImportFile();
      if (content === null) return;
      const payload = validateExportPayload(JSON.parse(content));
      const summary = applyImport(payload);
      notify(
        "Importação concluída",
        [
          pluralize(summary.exercisesAdded, "exercício novo", "exercícios novos"),
          pluralize(summary.sessionsAdded, "sessão nova", "sessões novas"),
          pluralize(summary.splitsAdded, "rotina nova", "rotinas novas"),
          pluralize(summary.programsAdded, "programa novo", "programas novos"),
        ].join("\n")
      );
    } catch (err) {
      notify("Erro ao importar", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const card = "bg-surface-card rounded-2xl p-4 border border-surface-border";

  return (
    <View className="flex-1 bg-surface">
      {/* Ajustes is a tab on mobile and a sidebar section on desktop, so it has
          no back arrow. Desktop gets the shared title row below instead. */}
      {desktop ? null : <ScreenHeader title="Ajustes" showBack={false} />}
      <ScrollView contentContainerStyle={{ paddingBottom: 32 }}>
      <ScreenContainer title={desktop ? "Ajustes" : undefined} style={desktop ? undefined : { paddingTop: 4 }}>
        <CoachSection />

        <SectionLabel>APARÊNCIA</SectionLabel>
        <View className={card} style={{ marginBottom: 24 }}>
          <Text className="font-sans text-ink font-semibold text-base">Tema</Text>
          <Text className="font-sans text-ink-mute text-xs mt-1 mb-3">
            {/* Only "Sistema" needs the resolved scheme spelled out — under a
                fixed choice the chip already says which one is on. */}
            {preference === "system"
              ? `Seguindo o aparelho — agora em ${scheme === "dark" ? "escuro" : "claro"}.`
              : "Escolha fixa, independente do tema do aparelho."}
          </Text>
          <ThemePicker />
        </View>

        <View style={{ marginBottom: 20, gap: 8 }}>
          <Text className="font-sans text-ink font-semibold">Relógio e corridas</Text>
          <ActionButton label="Importar arquivo .fit" icon="file-upload-outline" disabled={busy !== null}
            onPress={() => router.push("/import-fit")} />
          <ActionButton label="Importar do Health Connect" icon="watch" disabled={busy !== null}
            onPress={() => router.push("/health-connect")} />
          <Text className="font-sans text-ink-mute text-xs">
            Conecte seu relógio pelo app Android. Batimentos e cadência das corridas importadas aparecem no detalhe da sessão.
          </Text>
        </View>
        <SectionLabel>DADOS</SectionLabel>

        <TouchableOpacity accessibilityRole="button"
          className={card}
          style={{ marginBottom: 12 }}
          onPress={handleExport}
          disabled={busy !== null}
        >
          <Text className="font-sans text-ink font-semibold text-base">Exportar dados</Text>
          <Text className="font-sans text-ink-mute text-xs mt-1">
            Gera um arquivo com todo o seu histórico de treinos, exercícios e rotinas.
          </Text>
          {busy === "export" && <ActivityIndicator style={{ marginTop: 8 }} color={colors["ink"]} />}
        </TouchableOpacity>

        <TouchableOpacity accessibilityRole="button" className={card} onPress={handleImport} disabled={busy !== null}>
          <Text className="font-sans text-ink font-semibold text-base">Importar dados</Text>
          <Text className="font-sans text-ink-mute text-xs mt-1">
            Sessões, exercícios e rotinas do arquivo serão adicionados aos seus dados atuais.
          </Text>
          {busy === "import" && <ActivityIndicator style={{ marginTop: 8 }} color={colors["ink"]} />}
        </TouchableOpacity>
      </ScreenContainer>
      </ScrollView>
    </View>
  );
}
