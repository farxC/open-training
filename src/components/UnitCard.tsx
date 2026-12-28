import { Text, TextInput, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { Modality, RoutineUnit, RoutineUnitExercise } from "@/types";
import type { TargetPatch } from "@/hooks/useRoutine";
import { modalityConfig } from "@/data/modalities";
import { DistanceTargetFields, NumField } from "@/components/TargetFields";
import { SortableExerciseList } from "@/components/SortableExerciseList";
import { useTheme } from "@/theme";
import { pluralize } from "@/utils/plural";

interface Props {
  unit: RoutineUnit;
  exercises: RoutineUnitExercise[];
  modality: Modality;
  expanded: boolean;
  onToggleExpand: () => void;
  onRename: (label: string) => void;
  onAddExercise: () => void;
  onRemoveExercise: (id: number) => void;
  onUpdateTargets: (exerciseId: number, patch: TargetPatch) => void;
  onReorderExercises: (orderedIds: number[]) => void;
  badge?: string;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDelete?: () => void;
}

export function UnitCard({
  unit,
  exercises,
  modality,
  expanded,
  onToggleExpand,
  onRename,
  onAddExercise,
  onRemoveExercise,
  onUpdateTargets,
  onReorderExercises,
  badge,
  onMoveUp,
  onMoveDown,
  onDelete,
}: Props) {
  const { colors } = useTheme();
  const isDistance = modalityConfig(modality).targetKind === "distance";

  return (
    <View
      className="bg-surface-card rounded-2xl mb-3 overflow-hidden"
      style={{ borderWidth: 1, borderColor: colors["surface-border"] }}
    >
      <View className="flex-row items-center p-4">
        {badge !== undefined && (
          <View
            style={{
              minWidth: 34,
              height: 34,
              paddingHorizontal: 8,
              borderRadius: 17,
              backgroundColor: colors["ink"],
              alignItems: "center",
              justifyContent: "center",
              marginRight: 12,
            }}
          >
            <Text className="font-sans" style={{ color: colors["surface-card"], fontSize: 12, fontWeight: "700" }}>{badge}</Text>
          </View>
        )}
        <TextInput
          value={unit.label}
          onChangeText={onRename}
          placeholder="Nome do treino"
          placeholderTextColor={colors["ink-faint"]}
          className="font-sans flex-1 text-ink font-semibold text-base"
        />
        {onDelete && (
          <View className="flex-row items-center" style={{ gap: 10 }}>
            {onMoveUp && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover para cima" onPress={onMoveUp} className="px-1">
                <Text className="font-sans text-ink-mute text-base">↑</Text>
              </TouchableOpacity>
            )}
            {onMoveDown && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover para baixo" onPress={onMoveDown} className="px-1">
                <Text className="font-sans text-ink-mute text-base">↓</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Excluir" onPress={onDelete} className="px-1">
              <MaterialCommunityIcons name="trash-can-outline" size={18} color={colors["accent-red"]} />
            </TouchableOpacity>
          </View>
        )}
      </View>

      {isDistance ? (
        exercises[0] && (
          <View className="px-4 pb-4">
            <DistanceTargetFields
              value={exercises[0]}
              modality={modality}
              onChange={(patch) => onUpdateTargets(exercises[0].id, patch)}
            />
          </View>
        )
      ) : (
        <>
          <TouchableOpacity accessibilityRole="button" onPress={onToggleExpand} className="px-4 pb-3">
            <Text className="font-sans text-ink-mute text-sm">
              {pluralize(exercises.length, "exercício", "exercícios")} {expanded ? "▲" : "▼"}
            </Text>
          </TouchableOpacity>

          {expanded && (
            <View className="px-4 pb-4">
              <SortableExerciseList
                data={exercises}
                keyExtractor={(re) => String(re.id)}
                onReorder={(reordered) => onReorderExercises(reordered.map((re) => re.id))}
                renderItem={({ item: re, index, dragHandleIcon, DragHandle }) => (
                  <View className="py-3" style={{ borderTopWidth: 1, borderTopColor: colors["surface-border"] }}>
                    <View className="flex-row items-center justify-between mb-2">
                      <DragHandle style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                        {dragHandleIcon}
                        <Text className="font-sans text-ink-mute text-xs" style={{ width: 20 }}>{index + 1}.</Text>
                        <Text className="font-sans text-ink text-sm flex-1">{re.exercise_name}</Text>
                      </DragHandle>
                      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Excluir" onPress={() => onRemoveExercise(re.id)} className="px-2">
                        <MaterialCommunityIcons name="trash-can-outline" size={16} color={colors["ink-soft"]} />
                      </TouchableOpacity>
                    </View>

                    <View className="flex-row items-center flex-wrap" style={{ gap: 8 }}>
                      <NumField
                        value={re.target_sets}
                        onChange={(n) => onUpdateTargets(re.id, { target_sets: n ?? 0 })}
                        suffix="séries"
                        integer
                      />
                      <Text className="font-sans text-ink-faint text-sm">×</Text>
                      <NumField
                        value={re.target_reps}
                        onChange={(n) => onUpdateTargets(re.id, { target_reps: n ?? 0 })}
                        integer
                      />
                      <Text className="font-sans text-ink-faint text-xs">–</Text>
                      <NumField
                        value={re.target_reps_max}
                        onChange={(n) => onUpdateTargets(re.id, { target_reps_max: n })}
                        suffix="reps"
                        integer
                      />
                      <NumField
                        value={re.target_weight_kg}
                        onChange={(n) => onUpdateTargets(re.id, { target_weight_kg: n })}
                        suffix="kg"
                      />
                    </View>
                  </View>
                )}
              />
              <TouchableOpacity accessibilityRole="button"
                className="mt-3 py-2.5 rounded-xl items-center"
                style={{ borderWidth: 1, borderColor: colors["surface-border"], borderStyle: "dashed" }}
                onPress={onAddExercise}
              >
                <Text className="font-sans text-ink text-sm font-medium">+ Adicionar exercício</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}
    </View>
  );
}
