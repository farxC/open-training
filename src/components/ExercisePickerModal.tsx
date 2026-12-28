import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  FlatList,
  Modal,
  Pressable,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useExercises } from "@/hooks/useExercises";
import {
  MODALITY_CATEGORIES,
  isDistanceModality,
  isStrengthCategory,
  modalitiesOfCategory,
  modalityLabel,
} from "@/data/modalities";
import { MUSCLE_LABELS, MUSCLE_OPTIONS, muscleGroupLabel } from "@/data/muscleGroups";
import { fromMuscleMap, MuscleGroupEditor, toMuscleMap } from "@/components/MuscleGroupEditor";
import type { Exercise, Modality, MuscleGroup } from "@/types";
import { useTheme } from "@/theme";
import { EQUIPMENT_LABELS, TYPE_LABELS } from "@/data/exerciseMeta";
import { useDialogLayout } from "@/components/ui/dialogLayout";

interface Props {
  visible: boolean;
  onConfirm: (exercises: Exercise[]) => void;
  onClose: () => void;
  modality?: Modality; // when set, list is filtered and new exercises inherit this modality
}

export function ExercisePickerModal({ visible, onConfirm, onClose, modality }: Props) {
  const { colors } = useTheme();
  // Desktop: a centered dialog beside the sidebar. Mobile: the bottom sheet.
  const layout = useDialogLayout({ sheetMinHeight: "62%", desktopHeight: 720 });
  const [search, setSearch] = useState("");
  const { exercises, createCustom, updateMuscleGroups } = useExercises();

  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [formMuscles, setFormMuscles] = useState<Set<MuscleGroup>>(new Set());
  const [formModality, setFormModality] = useState<Modality>("musculacao");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [editingExercise, setEditingExercise] = useState<Exercise | null>(null);
  const [editMuscles, setEditMuscles] = useState<Map<MuscleGroup, number>>(new Map());
  const [expandedRootIds, setExpandedRootIds] = useState<Set<number>>(new Set());
  const effModality: Modality = modality ?? formModality;

  const toggleExpanded = (rootId: number) => {
    setExpandedRootIds((prev) => {
      const next = new Set(prev);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });
  };

  const toggleFormMuscle = (mg: MuscleGroup) => {
    setFormMuscles((prev) => {
      const next = new Set(prev);
      if (next.has(mg)) next.delete(mg);
      else next.add(mg);
      return next;
    });
  };

  const startEdit = (ex: Exercise) => {
    setEditingExercise(ex);
    setEditMuscles(toMuscleMap(ex.muscle_groups));
  };

  const handleSaveEdit = () => {
    if (!editingExercise || editMuscles.size === 0) return;
    // Only the exercise's default changes here — sessions already recorded keep
    // the muscle-group snapshot they were logged with.
    updateMuscleGroups(editingExercise.id, fromMuscleMap(editMuscles));
    setEditingExercise(null);
  };

  // Mount/animate the sheet in response to `visible` so the exit transition can
  // finish playing before the Modal actually unmounts.
  const [mounted, setMounted] = useState(visible);
  const translateY = useRef(new Animated.Value(48)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      setSelectedIds(new Set());
      setSearch("");
      setCreating(false);
      setEditingExercise(null);
      setExpandedRootIds(new Set());
      translateY.setValue(48);
      backdropOpacity.setValue(0);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 20,
          stiffness: 260,
          mass: 0.9,
          useNativeDriver: false,
        }),
      ]).start();
    } else if (mounted) {
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 160,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.timing(translateY, {
          toValue: 48,
          duration: 180,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: false,
        }),
      ]).start(() => setMounted(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const filtered = exercises.filter(
    (e) =>
      (!modality || e.modality === modality) &&
      e.name.toLowerCase().includes(search.toLowerCase())
  );

  // Variations are discovered by expanding their parent's group row, not as
  // standalone entries under a muscle-group header — grouping below only
  // considers roots. The search branch stays flat (unchanged): a variation
  // matching the search term must still be findable even if its parent doesn't.
  const roots = filtered.filter((e) => e.parent_exercise_id === null);
  const variationsByParentId = new Map<number, Exercise[]>();
  for (const e of filtered) {
    if (e.parent_exercise_id === null) continue;
    const list = variationsByParentId.get(e.parent_exercise_id) ?? [];
    list.push(e);
    variationsByParentId.set(e.parent_exercise_id, list);
  }

  // Endurance exercises carry no muscle groups, so they'd fall out of a listing
  // keyed purely by group — they bucket under their modality name instead.
  const grouped = roots.reduce<Record<string, Exercise[]>>((acc, ex) => {
    const headers = ex.muscle_groups.length
      ? ex.muscle_groups.map((g) => muscleGroupLabel(g.muscle_group))
      : [modalityLabel(ex.modality)];
    for (const header of headers) {
      if (!acc[header]) acc[header] = [];
      acc[header].push(ex);
    }
    return acc;
  }, {});

  type ListItem =
    | { kind: "header"; label: string }
    | { kind: "exercise"; exercise: Exercise; indent?: boolean }
    | { kind: "group"; root: Exercise; variations: Exercise[]; expanded: boolean };

  const rootListItems = (root: Exercise): ListItem[] => {
    const variations = variationsByParentId.get(root.id);
    if (!variations || variations.length === 0) {
      return [{ kind: "exercise", exercise: root }];
    }
    const expanded = expandedRootIds.has(root.id);
    if (!expanded) return [{ kind: "group", root, variations, expanded }];
    return [
      { kind: "group", root, variations, expanded },
      { kind: "exercise", exercise: root, indent: true },
      ...variations.map((v) => ({ kind: "exercise" as const, exercise: v, indent: true })),
    ];
  };

  const listData: ListItem[] = search
    ? filtered.map((ex) => ({ kind: "exercise" as const, exercise: ex }))
    : Object.entries(grouped).flatMap(([label, exs]) => [
        { kind: "header" as const, label },
        ...exs.flatMap(rootListItems),
      ]);

  const resetForm = () => {
    setCreating(false);
    setName("");
    setFormMuscles(new Set());
  };

  const toggleExercise = (ex: Exercise) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(ex.id)) next.delete(ex.id);
      else next.add(ex.id);
      return next;
    });
  };

  const handleCreate = () => {
    const nm = name.trim();
    if (!nm) return;
    const isDistance = isDistanceModality(effModality);
    const tracksMuscles = isStrengthCategory(effModality);
    if (tracksMuscles && formMuscles.size === 0) return;
    // Avoid a UNIQUE-name crash: if it already exists, just select it.
    const existing = exercises.find((e) => e.name.toLowerCase() === nm.toLowerCase());
    if (existing) {
      setSelectedIds((prev) => new Set(prev).add(existing.id));
      resetForm();
      return;
    }
    const created = createCustom({
      name: nm,
      muscle_groups: tracksMuscles ? Array.from(formMuscles) : [],
      equipment: isDistance ? "bodyweight" : "other",
      type: "compound",
      is_custom: 0, // createExercise forces is_custom = 1
      modality: effModality,
    });
    setSelectedIds((prev) => new Set(prev).add(created.id));
    resetForm();
  };

  const handleConfirm = () => {
    const chosen = exercises.filter((e) => selectedIds.has(e.id));
    if (chosen.length === 0) return;
    onConfirm(chosen);
    onClose();
  };

  if (!mounted) return null;

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose}>
      <View style={layout.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Fechar"
          onPress={onClose}
          style={{ position: "absolute", top: 0, left: layout.leftInset, right: 0, bottom: 0 }}
        >
          <Animated.View
            style={{ flex: 1, backgroundColor: colors["ink"], opacity: backdropOpacity.interpolate({
              inputRange: [0, 1],
              outputRange: [0, 0.45],
            }) }}
          />
        </Pressable>

        <Animated.View
          style={{
            transform: [{ translateY: translateY.interpolate({ inputRange: [0, 48], outputRange: [0, layout.desktop ? 24 : 420] }) }],
            opacity: backdropOpacity.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }),
            backgroundColor: colors["surface"],
            ...layout.panel,
            shadowColor: colors["shadow"],
            shadowOffset: { width: 0, height: -8 },
            shadowOpacity: 0.16,
            shadowRadius: 28,
            elevation: 16,
          }}
        >
          <SafeAreaView edges={["bottom"]} style={{ flex: 1 }}>
            {!layout.desktop && (
              <View style={{ alignItems: "center", paddingTop: 10, paddingBottom: 2 }}>
                <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: colors["surface-border"] }} />
              </View>
            )}

            <View className="flex-row items-center px-4 pt-3 pb-2">
              <View className="flex-1">
                <Text className="text-ink font-display font-semibold text-2xl" style={{ letterSpacing: -0.4 }}>
                  {editingExercise ? "Editar grupos musculares" : creating ? "Novo exercício" : "Selecionar exercícios"}
                </Text>
                {!creating && !editingExercise && (
                  <Text className="font-sans text-ink-mute text-xs mt-0.5">
                    Toque para escolher — pode selecionar vários
                  </Text>
                )}
              </View>
              <TouchableOpacity accessibilityRole="button"
                onPress={editingExercise ? () => setEditingExercise(null) : creating ? resetForm : onClose}
                hitSlop={10}
                style={{ padding: 4 }}
              >
                <Text className="font-sans text-ink-soft text-base">{editingExercise || creating ? "Voltar" : "Fechar"}</Text>
              </TouchableOpacity>
            </View>

            {editingExercise ? (
              <View className="mx-4 flex-1">
                <Text className="font-sans text-ink text-sm font-medium mb-3">{editingExercise.name}</Text>
                <MuscleGroupEditor value={editMuscles} onChange={setEditMuscles} />
                <TouchableOpacity accessibilityRole="button"
                  className="py-3 rounded-xl items-center bg-brand-500"
                  style={{ opacity: editMuscles.size > 0 ? 1 : 0.5 }}
                  disabled={editMuscles.size === 0}
                  onPress={handleSaveEdit}
                >
                  <Text className="font-sans text-brand-ink font-semibold text-sm">Salvar</Text>
                </TouchableOpacity>
              </View>
            ) : creating ? (
              <View className="mx-4 flex-1">
                <TextInput
                  className="font-sans bg-surface-card text-ink rounded-xl px-4 py-3 mb-3"
                  placeholder="Nome do exercício"
                  placeholderTextColor={colors["ink-faint"]}
                  value={name}
                  onChangeText={setName}
                  autoFocus
                />

                {!modality && (
                  <>
                    <Text className="font-sans text-ink-mute text-xs mb-2" style={{ letterSpacing: 1, fontWeight: "700" }}>
                      MODALIDADE
                    </Text>
                    {MODALITY_CATEGORIES.map((cat) => (
                      <View key={cat.key} className="mb-3">
                        <Text
                          className="font-sans text-ink-faint mb-1.5"
                          style={{ fontSize: 10, letterSpacing: 1, fontWeight: "700" }}
                        >
                          {cat.label.toUpperCase()}
                        </Text>
                        <View className="flex-row" style={{ gap: 8, flexWrap: "wrap" }}>
                          {modalitiesOfCategory(cat.key).map((m) => {
                            const on = formModality === m.key;
                            return (
                              <TouchableOpacity accessibilityRole="button"
                                key={m.key}
                                className="py-2 px-3 rounded-xl items-center"
                                style={{
                                  flexGrow: 1,
                                  flexBasis: 90,
                                  borderWidth: 1,
                                  borderColor: on ? colors["ink"] : colors["surface-border"],
                                  backgroundColor: on ? colors["ink"] : "transparent",
                                }}
                                onPress={() => setFormModality(m.key)}
                              >
                                <Text className="font-sans" style={{ color: on ? colors["surface-card"] : colors["ink-soft"], fontSize: 13, fontWeight: "600" }}>
                                  {m.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    ))}
                  </>
                )}

                {isStrengthCategory(effModality) && (
                  <>
                    <Text className="font-sans text-ink-mute text-xs mb-2" style={{ letterSpacing: 1, fontWeight: "700" }}>
                      GRUPO MUSCULAR
                    </Text>
                    <View className="flex-row flex-wrap mb-4" style={{ gap: 8 }}>
                      {MUSCLE_OPTIONS.map((mg) => {
                        const on = formMuscles.has(mg);
                        return (
                          <TouchableOpacity accessibilityRole="button"
                            key={mg}
                            className="px-3 py-1.5 rounded-full"
                            style={{
                              borderWidth: 1,
                              borderColor: on ? colors["ink"] : colors["surface-border"],
                              backgroundColor: on ? colors["ink"] : "transparent",
                            }}
                            onPress={() => toggleFormMuscle(mg)}
                          >
                            <Text className="font-sans" style={{ color: on ? colors["surface-card"] : colors["ink-soft"], fontSize: 12, fontWeight: "600" }}>
                              {MUSCLE_LABELS[mg]}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}

                <Text className="font-sans text-ink-faint text-xs mb-4">
                  Modalidade: {modalityLabel(effModality)}
                </Text>

                <TouchableOpacity accessibilityRole="button"
                  className="py-3 rounded-xl items-center bg-brand-500"
                  style={{ opacity: name.trim() && (!isStrengthCategory(effModality) || formMuscles.size > 0) ? 1 : 0.5 }}
                  disabled={!name.trim() || (isStrengthCategory(effModality) && formMuscles.size === 0)}
                  onPress={handleCreate}
                >
                  <Text className="font-sans text-brand-ink font-semibold text-sm">Criar e selecionar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View className="mx-4 mb-3 flex-row" style={{ gap: 8 }}>
                  <TextInput
                    className="font-sans bg-surface-card text-ink rounded-xl px-4 py-3 flex-1"
                    placeholder="Buscar…"
                    placeholderTextColor={colors["ink-faint"]}
                    value={search}
                    onChangeText={setSearch}
                  />
                  <TouchableOpacity accessibilityRole="button"
                    className="rounded-xl items-center justify-center px-4 bg-brand-500"
                    onPress={() => setCreating(true)}
                  >
                    <Text className="font-sans text-brand-ink text-sm font-medium">+ Novo</Text>
                  </TouchableOpacity>
                </View>

                <FlatList
                  data={listData}
                  keyExtractor={(item, i) =>
                    item.kind === "header"
                      ? `h-${item.label}`
                      : item.kind === "group"
                        ? `g-${item.root.id}`
                        : String(item.exercise.id) + i
                  }
                  renderItem={({ item }) => {
                    if (item.kind === "header") {
                      return (
                        <Text className="font-sans text-ink-mute text-xs font-semibold uppercase tracking-wider px-4 pt-4 pb-1">
                          {item.label}
                        </Text>
                      );
                    }
                    if (item.kind === "group") {
                      const defaultVariation =
                        item.variations.find((v) => v.is_default_variation) ?? item.variations[0];
                      const selected = selectedIds.has(defaultVariation.id);
                      return (
                        <View
                          className="flex-row items-center px-4 py-3"
                          style={{
                            gap: 12,
                            borderBottomWidth: item.expanded ? 0 : 1,
                            borderBottomColor: colors["surface-border"],
                            backgroundColor: selected ? colors["surface-elevated"] : "transparent",
                          }}
                        >
                          {/* The row's buttons are siblings, not nested: a button inside a
                              button is invalid HTML on web and merges their names. */}
                          <TouchableOpacity
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected }}
                            aria-checked={selected}
                            className="flex-1 flex-row items-center"
                            style={{ gap: 12 }}
                            onPress={() => toggleExercise(defaultVariation)}
                            activeOpacity={0.6}
                          >
                          <View
                            style={{
                              width: 22,
                              height: 22,
                              borderRadius: 11,
                              borderWidth: selected ? 0 : 1.5,
                              borderColor: colors["surface-border"],
                              backgroundColor: selected ? colors["ink"] : "transparent",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            {selected && <MaterialCommunityIcons name="check" size={13} color={colors["surface-card"]} />}
                          </View>
                          <View className="flex-1">
                            <Text className="font-sans text-ink text-sm">{item.root.name}</Text>
                            <Text className="font-sans text-ink-mute text-xs">{defaultVariation.name}</Text>
                          </View>
                          </TouchableOpacity>
                          <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.expanded ? "Recolher variações" : "Expandir variações"}
                            onPress={(e) => {
                              e.stopPropagation();
                              toggleExpanded(item.root.id);
                            }}
                            hitSlop={10}
                            style={{ padding: 6 }}
                          >
                            <MaterialCommunityIcons
                              name={item.expanded ? "chevron-up" : "chevron-down"}
                              size={20}
                              color={colors["ink-soft"]}
                            />
                          </TouchableOpacity>
                        </View>
                      );
                    }
                    const selected = selectedIds.has(item.exercise.id);
                    return (
                      <View
                        className="flex-row items-center px-4 py-3"
                        style={{
                          gap: 12,
                          paddingLeft: item.indent ? 32 : 16,
                          borderBottomWidth: 1,
                          borderBottomColor: colors["surface-border"],
                          backgroundColor: selected ? colors["surface-elevated"] : "transparent",
                        }}
                      >
                        <TouchableOpacity
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: selected }}
                            aria-checked={selected}
                          className="flex-1 flex-row items-center"
                          style={{ gap: 12 }}
                          onPress={() => toggleExercise(item.exercise)}
                          activeOpacity={0.6}
                        >
                        <View
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 11,
                            borderWidth: selected ? 0 : 1.5,
                            borderColor: colors["surface-border"],
                            backgroundColor: selected ? colors["ink"] : "transparent",
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          {selected && <MaterialCommunityIcons name="check" size={13} color={colors["surface-card"]} />}
                        </View>
                        <View className="flex-1">
                          <Text className="font-sans text-ink text-sm">{item.exercise.name}</Text>
                          <Text className="font-sans text-ink-mute text-xs">
                            {[
                              item.exercise.muscle_groups.map((g) => muscleGroupLabel(g.muscle_group)).join(", "),
                              EQUIPMENT_LABELS[item.exercise.equipment],
                              TYPE_LABELS[item.exercise.type],
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </Text>
                        </View>
                        </TouchableOpacity>
                        {isStrengthCategory(item.exercise.modality) && (
                          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Editar exercício"
                            onPress={(e) => {
                              e.stopPropagation();
                              startEdit(item.exercise);
                            }}
                            hitSlop={10}
                            style={{ padding: 6 }}
                          >
                            <MaterialCommunityIcons name="pencil-outline" size={18} color={colors["ink-soft"]} />
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  }}
                  keyboardShouldPersistTaps="handled"
                />

                {selectedIds.size > 0 && (
                  <View
                    style={{
                      paddingHorizontal: 16,
                      paddingTop: 10,
                      paddingBottom: 14,
                      borderTopWidth: 1,
                      borderTopColor: colors["surface-border"],
                      backgroundColor: colors["surface"],
                    }}
                  >
                    <TouchableOpacity accessibilityRole="button"
                      className="py-3 rounded-xl items-center bg-brand-500"
                      onPress={handleConfirm}
                      activeOpacity={0.85}
                    >
                      <Text className="font-sans text-brand-ink font-semibold text-sm">
                        Adicionar {selectedIds.size} exercício{selectedIds.size > 1 ? "s" : ""}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </SafeAreaView>
        </Animated.View>
      </View>
    </Modal>
  );
}
