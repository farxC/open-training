import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ActionSheet, type ActionSheetItem } from "./ActionSheet";
import { ExerciseConfigEditor } from "./ExerciseConfigEditor";
import { SetRow, type RowDraft } from "./SetRow";
import { VariationSwapModal } from "./VariationSwapModal";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import {
  addSet,
  deleteSet,
  getExerciseById,
  getExerciseConfig,
  getExercises,
  getPreviousSetsForExercises,
  getSessionExercise,
  getSetsBySession,
  updateSessionExerciseConfig,
  updateSet,
  getExerciseUuidById,
  listDoneSessionAnalyses,
} from "@/db/queries";
import { isCoachConnected } from "@/api/connection";
import { findCoachTarget, nextTargetLine, nextTargetSpoken, TARGET_MAX_AGE_DAYS } from "@/api/coachView";
import { exerciseConfigSummary } from "@/data/exerciseConfig";
import type {
  Exercise,
  ExerciseConfig,
  RoutineUnitExercise,
  SessionExercise,
} from "@/types";
import {
  formatDecimal,
  initialRowCount,
  parseDecimal,
  prefillFor,
  previousLabel,
  progressLabel,
  progressSpoken,
  targetLabel,
} from "@/utils/sessionLogging";

interface Props {
  exerciseId: number;
  exerciseName: string;
  sessionId: number;
  targets?: RoutineUnitExercise;
  dragHandleIcon?: React.ReactNode;
  DragHandle?: React.ComponentType<{
    style?: StyleProp<ViewStyle>;
    children?: React.ReactNode;
  }>;
  index?: number;
  /** Expanded shows the set table; collapsed is a one-line summary. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  /** Open an exercise with the rows its plan and last session suggest (default).
   *  Editing a saved workout turns this off: only the saved sets show. */
  padToPlan?: boolean;
  onRemoveExercise: () => void;
  /** Without it the menu has no "Trocar variação". */
  onSwapVariation?: (exercise: Exercise) => void;
  onSetsChanged?: () => void;
  /** Reported after every change so the screen can draw its overall progress. */
  onProgress?: (exerciseId: number, done: number, total: number) => void;
  /** A set was just checked; the screen decides whether that starts a rest. */
  onSetChecked?: (info: { exerciseId: number; isLastRow: boolean }) => void;
}

let rowCounter = 0;
const nextKey = () => `row-${++rowCounter}`;

function toPatch(row: RowDraft) {
  const rpe = parseDecimal(row.rpe);
  const rir = row.rir === "" ? null : parseInt(row.rir, 10);
  return {
    reps: Math.round(parseDecimal(row.reps)),
    weight_kg: parseDecimal(row.weight),
    rpe: rpe > 0 ? rpe : null,
    rir: rir != null && Number.isFinite(rir) ? rir : null,
    failure: (row.failure ? 1 : 0) as 0 | 1,
  };
}

export function SetLogger({
  exerciseId,
  exerciseName,
  sessionId,
  targets,
  dragHandleIcon,
  DragHandle,
  index,
  expanded = true,
  onToggleExpanded,
  padToPlan = true,
  onRemoveExercise,
  onSwapVariation,
  onSetsChanged,
  onProgress,
  onSetChecked,
}: Props) {
  const HandleWrapper = DragHandle ?? View;

  const previous = useMemo(
    () => getPreviousSetsForExercises(sessionId, [exerciseId]).get(exerciseId) ?? [],
    [sessionId, exerciseId],
  );

  const [rows, setRows] = useState<RowDraft[]>(() => {
    const saved = getSetsBySession(sessionId)
      .filter((s) => s.exercise_id === exerciseId)
      .sort((a, b) => a.set_number - b.set_number || a.id - b.id);
    const count = initialRowCount({
      savedSets: saved.length,
      targetSets: padToPlan ? targets?.target_sets : 0,
      previousSets: padToPlan ? previous.length : 0,
    });
    const initial: RowDraft[] = saved.map((s) => ({
      key: nextKey(),
      setId: s.id,
      weight: formatDecimal(s.weight_kg),
      reps: s.reps > 0 ? String(s.reps) : "",
      rpe: formatDecimal(s.rpe),
      rir: s.rir != null ? String(s.rir) : "",
      failure: Boolean(s.failure),
      prefilled: false,
      status: "done",
    }));
    for (let i = saved.length; i < count; i++) {
      const fill = prefillFor(i, targets, previous);
      initial.push({
        key: nextKey(),
        setId: null,
        weight: fill.weight,
        reps: fill.reps,
        rpe: "",
        rir: "",
        failure: false,
        prefilled: fill.weight !== "" || fill.reps !== "",
        status: "pending",
      });
    }
    return initial;
  });
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // Last values written to the database per row, to put a cleared field back.
  const committed = useRef(new Map<string, ReturnType<typeof toPatch>>());

  // With Coach connected the effort fields open by default (they feed its reading); hiding still works per session.
  const [showEffort, setShowEffort] = useState(
    () => isCoachConnected() || rows.some((r) => r.rpe !== "" || r.rir !== "" || r.failure),
  );
  // The Coach's target for this exercise: the newest AI answer of the last 21 days.
  const coachTarget = useMemo(() => {
    if (!isCoachConnected()) return null;
    const uuid = getExerciseUuidById(exerciseId);
    if (!uuid) return null;
    const since = new Date(Date.now() - TARGET_MAX_AGE_DAYS * 86_400_000).toISOString();
    return findCoachTarget(listDoneSessionAnalyses(since), uuid);
  }, [exerciseId]);
  const [sessionExercise, setSessionExercise] =
    useState<SessionExercise | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  const [configModalVisible, setConfigModalVisible] = useState(false);
  const [draftConfig, setDraftConfig] = useState<ExerciseConfig | null>(null);
  const [swapOpen, setSwapOpen] = useState(false);

  const family = useMemo(() => {
    const exercise = getExerciseById(exerciseId);
    if (!exercise) return null;
    const all = getExercises({ include_archived: true });
    const rootId = exercise.parent_exercise_id ?? exercise.id;
    const root = all.find((e) => e.id === rootId);
    const siblings = all.filter((e) => e.parent_exercise_id === rootId);
    return root && siblings.length > 0 ? [root, ...siblings] : null;
  }, [exerciseId]);

  const refreshConfig = useCallback(() => {
    setSessionExercise(getSessionExercise(sessionId, exerciseId));
  }, [sessionId, exerciseId]);

  useEffect(() => {
    refreshConfig();
    rowsRef.current.forEach((row) => {
      if (row.status === "done") committed.current.set(row.key, toPatch(row));
    });
  }, [refreshConfig]);

  const doneCount = rows.filter((r) => r.status === "done").length;
  const total = rows.length;
  useEffect(() => {
    onProgress?.(exerciseId, doneCount, total);
  }, [exerciseId, doneCount, total, onProgress]);

  const patchRow = useCallback((key: string, patch: Partial<RowDraft>) => {
    setRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );
  }, []);

  /** Done rows keep set_number = position; rewrite the ones that moved. */
  const renumber = (list: RowDraft[]) => {
    list.forEach((row, i) => {
      if (row.status === "done" && row.setId != null) {
        updateSet(row.setId, { set_number: i + 1 });
      }
    });
  };

  const handleToggle = (key: string) => {
    const list = rowsRef.current;
    const position = list.findIndex((r) => r.key === key);
    const row = list[position];
    if (!row) return;

    if (row.status === "done" && row.setId != null) {
      // Unticking is an undo: the set leaves the workout, the values stay.
      deleteSet(row.setId);
      committed.current.delete(row.key);
      patchRow(key, { setId: null, status: "pending", prefilled: false });
      onSetsChanged?.();
      return;
    }

    const values = toPatch(row);
    if (values.reps <= 0) return;
    patchRow(key, { status: "saving" });
    try {
      const setId = addSet({
        session_id: sessionId,
        exercise_id: exerciseId,
        set_number: position + 1,
        notes: null,
        distance_km: null,
        duration_sec: null,
        pace_sec: null,
        ...values,
      });
      committed.current.set(key, values);
      patchRow(key, { setId, status: "done", prefilled: false });
      onSetsChanged?.();
      onSetChecked?.({
        exerciseId,
        isLastRow: position === list.length - 1,
      });
    } catch {
      patchRow(key, { status: "error" });
    }
  };

  const handleCommit = (key: string, extra?: Partial<RowDraft>) => {
    const row = rowsRef.current.find((r) => r.key === key);
    if (!row || row.setId == null) return;
    const values = toPatch({ ...row, ...extra });
    if (values.reps <= 0) {
      const last = committed.current.get(key);
      if (last) patchRow(key, { reps: String(last.reps) });
      return;
    }
    updateSet(row.setId, values);
    committed.current.set(key, values);
    onSetsChanged?.();
  };

  const handleAddRow = () => {
    const list = rowsRef.current;
    const last = list[list.length - 1];
    const fill = last
      ? { weight: last.weight, reps: last.reps }
      : prefillFor(list.length, targets, previous);
    setRows((prev) => [
      ...prev,
      {
        key: nextKey(),
        setId: null,
        weight: fill.weight,
        reps: fill.reps,
        rpe: "",
        rir: "",
        failure: false,
        prefilled: fill.weight !== "" || fill.reps !== "",
        status: "pending",
      },
    ]);
  };

  /** Removes the last pending row, or the last saved one when none is pending. */
  const handleRemoveSet = () => {
    const list = rowsRef.current;
    if (list.length <= 1) return;
    let at = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].status !== "done") {
        at = i;
        break;
      }
    }
    if (at === -1) at = list.length - 1;
    const row = list[at];
    if (row.status === "done" && row.setId != null) {
      deleteSet(row.setId);
      committed.current.delete(row.key);
    }
    const next = list.filter((_, i) => i !== at);
    renumber(next);
    setRows(next);
    onSetsChanged?.();
  };

  const requestRemoveExercise = () => {
    if (doneCount > 0) setRemoveConfirmOpen(true);
    else onRemoveExercise();
  };

  const openConfigEditor = () => {
    if (!sessionExercise) return;
    setDraftConfig(sessionExercise.config);
    setConfigModalVisible(true);
  };

  const saveConfig = () => {
    if (sessionExercise && draftConfig) {
      updateSessionExerciseConfig(sessionExercise.id, draftConfig);
    }
    setConfigModalVisible(false);
    refreshConfig();
  };

  // The snapshot is a copy, so "restore" means re-reading the exercise's current
  // default into the draft; it only reaches the database on save.
  const restoreExerciseDefault = () =>
    setDraftConfig(getExerciseConfig(exerciseId));

  const menuItems: ActionSheetItem[] = [
    {
      key: "effort",
      label: showEffort ? "Ocultar esforço (RPE/RIR/Falha)" : "Mostrar esforço (RPE/RIR/Falha)",
      icon: "speedometer",
      onPress: () => setShowEffort((v) => !v),
    },
    ...(sessionExercise
      ? [
          {
            key: "config",
            label: "Configurar exercício",
            icon: "tune-variant" as const,
            onPress: openConfigEditor,
          },
        ]
      : []),
    ...(family && onSwapVariation
      ? [
          {
            key: "swap",
            label: "Trocar variação",
            icon: "swap-horizontal" as const,
            onPress: () => setSwapOpen(true),
          },
        ]
      : []),
    {
      key: "remove-set",
      label: "Remover série",
      icon: "minus-circle-outline",
      disabled: rows.length <= 1,
      onPress: handleRemoveSet,
    },
    {
      key: "remove-exercise",
      label: "Remover exercício",
      icon: "trash-can-outline",
      destructive: true,
      onPress: requestRemoveExercise,
    },
  ];

  /** "Usar": weight and the minimum reps go into pending rows only; saved sets are never touched. */
  const applyCoachTarget = () => {
    if (!coachTarget) return;
    const { target } = coachTarget;
    setRows((prev) =>
      prev.map((r) =>
        r.status === "pending"
          ? {
              ...r,
              weight: target.weightKg != null ? formatDecimal(target.weightKg) : r.weight,
              reps: String(target.repsMin),
              prefilled: true,
            }
          : r,
      ),
    );
  };

  const subline = targets ? targetLabel(targets) : null;
  const config = sessionExercise
    ? exerciseConfigSummary(sessionExercise.config)
    : null;
  const allDone = total > 0 && doneCount === total;

  return (
    <Card className="mb-3 gap-0 rounded-2xl py-0 shadow-none">
      <View className="flex-row items-center pr-1">
        <HandleWrapper
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {dragHandleIcon}
        </HandleWrapper>
        <Pressable
          role="button"
          aria-expanded={expanded}
          aria-label={`${exerciseName}, ${progressSpoken(doneCount, total)}, ${expanded ? "recolher" : "expandir"}`}
          onPress={onToggleExpanded}
          disabled={!onToggleExpanded}
          className="min-h-[52px] flex-1 justify-center py-2 pr-2"
        >
          <Text className="text-base font-semibold text-ink" numberOfLines={2}>
            {index != null ? `${index + 1}. ` : ""}
            {exerciseName}
          </Text>
          {expanded ? (
            <>
              {subline && (
                <Text className="mt-0.5 text-xs text-ink-mute">{subline}</Text>
              )}
              {coachTarget && (
                <View className="mt-0.5 flex-row items-center gap-1">
                  <Icon name="bullseye-arrow" size={12} className="text-ink-soft" />
                  <Text
                    className="font-data flex-1 text-xs text-ink-soft"
                    accessibilityLabel={nextTargetSpoken(coachTarget.target, coachTarget.reserve)}
                  >
                    Coach: {nextTargetLine(coachTarget.target, coachTarget.reserve)}
                  </Text>
                </View>
              )}
              {previous.length === 0 && (
                <Text className="mt-0.5 text-xs text-ink-mute">
                  Primeira vez: sem série anterior
                </Text>
              )}
              {config ? (
                <Text className="mt-0.5 text-xs text-ink-mute">{config}</Text>
              ) : null}
            </>
          ) : (
            <Text className="font-data mt-0.5 text-xs text-ink-mute">
              {progressLabel(doneCount, total)}
            </Text>
          )}
        </Pressable>
        {expanded && coachTarget && (
          <Button
            variant="ghost"
            size="sm"
            className="h-11"
            aria-label={`Usar o alvo do Coach em ${exerciseName}`}
            onPress={applyCoachTarget}
          >
            <Text className="text-primary">Usar</Text>
          </Button>
        )}
        {expanded ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Mais ações para ${exerciseName}`}
            onPress={() => setMenuOpen(true)}
          >
            <Icon name="dots-horizontal" size={22} />
          </Button>
        ) : (
          <View className="h-11 w-11 items-center justify-center">
            <Icon
              name={allDone ? "check-circle" : "chevron-down"}
              size={20}
              className={allDone ? "text-accent-green" : "text-ink-mute"}
            />
          </View>
        )}
      </View>

      {expanded && (
        <View className="px-2 pb-3">
          <View className="flex-row items-center gap-2 px-2 pb-1">
            <Text className="w-6 text-center text-[11px] text-ink-mute">Nº</Text>
            <Text className="w-[68px] text-center text-[11px] text-ink-mute">
              Anterior
            </Text>
            <Text className="min-w-0 flex-1 text-center text-[11px] text-ink-mute">
              kg
            </Text>
            <Text className="min-w-0 flex-1 text-center text-[11px] text-ink-mute">
              Reps
            </Text>
            <Text className="w-11 text-center text-[11px] text-ink-mute">
              Feita
            </Text>
          </View>
          {rows.map((row, i) => (
            <SetRow
              key={row.key}
              draft={row}
              number={i + 1}
              exerciseName={exerciseName}
              previousText={previousLabel(previous[i])}
              rirPlaceholder={coachTarget?.reserve ? "~2" : undefined}
              showEffort={showEffort}
              onChange={(patch) => patchRow(row.key, patch)}
              onCommit={(extra) => handleCommit(row.key, extra)}
              onToggle={() => handleToggle(row.key)}
            />
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 h-11 self-start"
            onPress={handleAddRow}
          >
            <Text className="text-primary">＋ Série</Text>
          </Button>
        </View>
      )}

      <ActionSheet
        open={menuOpen}
        title={exerciseName}
        items={menuItems}
        onClose={() => setMenuOpen(false)}
      />

      <AlertDialog open={removeConfirmOpen} onOpenChange={setRemoveConfirmOpen}>
        <AlertDialogContent className="max-w-[340px] rounded-3xl bg-card p-6 sm:max-w-[340px]">
          <AlertDialogHeader className="items-stretch">
            <AlertDialogTitle className="font-display text-left text-xl">
              {`Remover ${exerciseName}?`}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-left">
              {doneCount === 1
                ? "A série feita será apagada."
                : `As ${doneCount} séries feitas serão apagadas.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row justify-end gap-3">
            <AlertDialogCancel className="rounded-xl">
              <Text>Cancelar</Text>
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="rounded-xl"
              onPress={() => setTimeout(onRemoveExercise, 0)}
            >
              <Text>Remover</Text>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {family && onSwapVariation && (
        <VariationSwapModal
          visible={swapOpen}
          currentExerciseId={exerciseId}
          family={family}
          onSelect={(exercise) => {
            setSwapOpen(false);
            onSwapVariation?.(exercise);
          }}
          onClose={() => setSwapOpen(false)}
        />
      )}

      <Modal
        visible={configModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setConfigModalVisible(false)}
      >
        <SafeAreaView className="flex-1 bg-surface">
          <View className="flex-row items-center px-4 py-3">
            <Text
              className="flex-1 font-display text-2xl font-semibold text-ink"
              style={{ letterSpacing: -0.4 }}
            >
              {exerciseName}
            </Text>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => setConfigModalVisible(false)}
            >
              <Text>Cancelar</Text>
            </Button>
          </View>
          {/* Scrollable: the config editor is taller than a phone screen, and in a
              plain View its last sections (and the save button under them) were
              simply cut off. */}
          <ScrollView
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
          >
            {draftConfig && (
              <ExerciseConfigEditor
                value={draftConfig}
                onChange={setDraftConfig}
              />
            )}
            <Button className="mt-4" onPress={saveConfig}>
              <Text>Salvar para esta sessão</Text>
            </Button>
            <Button
              variant="ghost"
              className="mt-2"
              onPress={restoreExerciseDefault}
            >
              <Text>Restaurar padrão do exercício</Text>
            </Button>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </Card>
  );
}
