import { Text, TextInput, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { RoutineUnit, RoutineUnitExercise } from "@/types";
import type { TargetPatch } from "@/hooks/useRoutine";
import { NumField } from "@/components/TargetFields";
import { SortableExerciseList } from "@/components/SortableExerciseList";
import { useTheme } from "@/theme";

export function strengthSummary(exercises: RoutineUnitExercise[]): string {
  if (exercises.length === 0) return "—";
  const first = exercises[0];
  const sets = first.target_sets > 0 ? `${first.target_sets}s` : null;
  const reps =
    first.target_reps_max != null
      ? `${first.target_reps}–${first.target_reps_max}`
      : first.target_reps > 0
        ? String(first.target_reps)
        : null;
  const weight = first.target_weight_kg ? `@ ${first.target_weight_kg}kg` : null;
  const parts = [sets, reps ? `× ${reps}` : null, weight].filter(Boolean);
  const suffix = exercises.length > 1 ? ` +${exercises.length - 1}` : "";
  return parts.length > 0 ? parts.join(" ") + suffix : "—";
}

interface StrengthPlanTableProps {
  units: RoutineUnit[];
  exercisesByUnit: Record<number, RoutineUnitExercise[]>;
  expandedUnitId: number | null;
  onToggleExpand: (id: number) => void;
  onRename: (unitId: number, label: string) => void;
  onAddExercise: (unitId: number) => void;
  onRemoveExercise: (id: number) => void;
  onUpdateTargets: (exerciseId: number, patch: TargetPatch) => void;
  onReorderExercises: (unitId: number, orderedIds: number[]) => void;
  onMoveUp?: (unitId: number) => void;
  onMoveDown?: (unitId: number) => void;
  onDelete?: (unitId: number) => void;
}

export function StrengthPlanTable({
  units,
  exercisesByUnit,
  expandedUnitId,
  onToggleExpand,
  onRename,
  onAddExercise,
  onRemoveExercise,
  onUpdateTargets,
  onReorderExercises,
  onMoveUp,
  onMoveDown,
  onDelete,
}: StrengthPlanTableProps) {
  const { colors } = useTheme();
  if (units.length === 0) return null;

  return (
    <View
      className="bg-surface-card rounded-2xl mb-3 overflow-hidden"
      style={{ borderWidth: 1, borderColor: colors["surface-border"] }}
    >
      {units.map((unit, i) => {
        const exercises = exercisesByUnit[unit.id] ?? [];
        const expanded = expandedUnitId === unit.id;
        const summary = strengthSummary(exercises);

        return (
          <View
            key={unit.id}
            style={i > 0 ? { borderTopWidth: 1, borderTopColor: colors["surface-border"] } : undefined}
          >
            {/* Compact summary row */}
            <TouchableOpacity accessibilityRole="button"
              onPress={() => onToggleExpand(unit.id)}
              className="flex-row items-center px-3 py-3"
              style={{ gap: 10 }}
              activeOpacity={0.7}
            >
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  backgroundColor: colors["ink"],
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Text className="font-sans" style={{ color: colors["surface-card"], fontSize: 10, fontWeight: "700" }}>{i + 1}</Text>
              </View>

              <Text className="font-sans text-ink text-sm font-medium" style={{ flex: 1 }} numberOfLines={1}>
                {unit.label}
              </Text>

              <Text
                className="font-sans text-ink-mute text-xs"
                numberOfLines={1}
                style={{ maxWidth: 160, flexShrink: 1 }}
              >
                {summary}
              </Text>

              <Text className="font-sans text-ink-faint text-xs" style={{ flexShrink: 0 }}>
                {expanded ? "▲" : "▼"}
              </Text>
            </TouchableOpacity>

            {/* Expanded editing panel */}
            {expanded && (
              <View
                className="px-4 pb-4"
                style={{ borderTopWidth: 1, borderTopColor: colors["surface-elevated"] }}
              >
                {/* Label + controls */}
                <View className="flex-row items-center mt-3 mb-3" style={{ gap: 8 }}>
                  <TextInput
                    value={unit.label}
                    onChangeText={(label) => onRename(unit.id, label)}
                    placeholder="Nome do treino"
                    placeholderTextColor={colors["ink-faint"]}
                    className="font-sans flex-1 text-ink text-sm bg-surface-elevated rounded-lg px-3 py-2"
                  />
                  {onMoveUp && i > 0 && (
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover para cima" onPress={() => onMoveUp(unit.id)} className="px-1">
                      <Text className="font-sans text-ink-mute text-base">↑</Text>
                    </TouchableOpacity>
                  )}
                  {onMoveDown && i < units.length - 1 && (
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover para baixo" onPress={() => onMoveDown(unit.id)} className="px-1">
                      <Text className="font-sans text-ink-mute text-base">↓</Text>
                    </TouchableOpacity>
                  )}
                  {onDelete && (
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Excluir" onPress={() => onDelete(unit.id)} className="px-1">
                      <MaterialCommunityIcons name="trash-can-outline" size={18} color={colors["accent-red"]} />
                    </TouchableOpacity>
                  )}
                </View>

                <SortableExerciseList
                  data={exercises}
                  keyExtractor={(ex) => String(ex.id)}
                  onReorder={(reordered) => onReorderExercises(unit.id, reordered.map((ex) => ex.id))}
                  renderItem={({ item: ex, index, dragHandleIcon, DragHandle }) => (
                    <View className="py-2" style={{ borderTopWidth: 1, borderTopColor: colors["surface-elevated"] }}>
                      <View className="flex-row items-center justify-between mb-2">
                        <DragHandle style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                          {dragHandleIcon}
                          <Text className="font-sans text-ink-mute text-xs" style={{ width: 20 }}>{index + 1}.</Text>
                          <Text className="font-sans text-ink text-sm flex-1">{ex.exercise_name}</Text>
                        </DragHandle>
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Excluir" onPress={() => onRemoveExercise(ex.id)} className="px-2">
                          <MaterialCommunityIcons name="trash-can-outline" size={16} color={colors["ink-soft"]} />
                        </TouchableOpacity>
                      </View>
                      <View className="flex-row items-center flex-wrap" style={{ gap: 8 }}>
                        <NumField
                          value={ex.target_sets}
                          onChange={(n) => onUpdateTargets(ex.id, { target_sets: n ?? 0 })}
                          suffix="séries"
                          integer
                        />
                        <Text className="font-sans text-ink-faint text-sm">×</Text>
                        <NumField
                          value={ex.target_reps}
                          onChange={(n) => onUpdateTargets(ex.id, { target_reps: n ?? 0 })}
                          integer
                        />
                        <Text className="font-sans text-ink-faint text-xs">–</Text>
                        <NumField
                          value={ex.target_reps_max}
                          onChange={(n) => onUpdateTargets(ex.id, { target_reps_max: n })}
                          suffix="reps"
                          integer
                        />
                        <NumField
                          value={ex.target_weight_kg}
                          onChange={(n) => onUpdateTargets(ex.id, { target_weight_kg: n })}
                          suffix="kg"
                        />
                      </View>
                    </View>
                  )}
                />

                {exercises.length === 0 && (
                  <Text className="font-sans text-ink-faint text-xs mb-3">Sem exercícios definidos</Text>
                )}

                <TouchableOpacity accessibilityRole="button"
                  className="mt-3 py-2 rounded-xl items-center"
                  style={{ borderWidth: 1, borderColor: colors["surface-border"], borderStyle: "dashed" }}
                  onPress={() => onAddExercise(unit.id)}
                >
                  <Text className="font-sans text-ink text-xs font-medium">+ Adicionar exercício</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
