import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ActionButton } from "@/components/ui/ActionButton";
import { confirmAction } from "@/components/AppModal";
import { restoreArchivedSplit } from "@/coach/archivedSplits";
import { formatRowTarget, unitHeading } from "@/coach/proposalView";
import { getSplitById, getUnitExercises, getUnits } from "@/db/queries";
import { useTheme } from "@/theme";
import { router } from "expo-router";

function dayMonth(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

/** An archived split, read-only: no editing and no "Iniciar treino" (S9 · Ver). */
export function ArchivedSplitView({ splitId }: { splitId: number }) {
  const { colors } = useTheme();
  const split = getSplitById(splitId);
  if (!split) return null;
  const units = getUnits(splitId);

  const restore = () =>
    confirmAction(
      `Restaurar ${split.name}?`,
      "Ele volta para a agenda junto com os outros splits ativos. Se quiser só um, arquive o outro depois.",
      "Restaurar",
      () => {
        restoreArchivedSplit(splitId);
        router.replace(`/routine/${splitId}`);
      }
    );

  return (
    <SafeAreaView className="flex-1 bg-surface">
      <ScreenHeader title={split.name} fallbackHref="/routine/archived" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 14 }}>
        <View
          accessibilityRole="summary"
          style={{ backgroundColor: colors["surface-tint"], borderRadius: 16, padding: 14, gap: 8 }}
        >
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
            {`Arquivado em ${dayMonth(split.archived_at)} · fora da agenda`}
          </Text>
          <View style={{ alignSelf: "flex-start" }}>
            <ActionButton variant="secondary" label="Restaurar" onPress={restore} />
          </View>
        </View>
        {units.map((u) => (
          <View key={u.id} style={{ gap: 4 }}>
            <Text className="font-sans text-ink-mute" style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2 }}>
              {unitHeading(split.mode, u)}
            </Text>
            {getUnitExercises(u.id).map((e) => (
              <View key={e.id} style={{ flexDirection: "row", gap: 8, minHeight: 32, alignItems: "center" }}>
                <Text className="font-sans text-ink" style={{ flex: 1, fontSize: 14 }}>{e.exercise_name}</Text>
                <Text className="font-data text-ink-soft" style={{ fontSize: 13 }}>{formatRowTarget(e)}</Text>
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
