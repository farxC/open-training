import { useCallback, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionSheet, type ActionSheetItem } from "./ActionSheet";
import { DistanceSessionForm } from "./DistanceSessionForm";
import { MuscleSeriesSessionCard } from "./MuscleSeriesSessionCard";
import { PhotoAttachment } from "./PhotoAttachment";
import { RestBar } from "./RestBar";
import { SessionProgress } from "./SessionProgress";
import { SessionTimerBadge, useSessionClock } from "./SessionTimer";
import { SetLogger } from "./SetLogger";
import { SortableExerciseList } from "./SortableExerciseList";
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
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { DESKTOP_MIN_WIDTH } from "@/components/ui/dialogLayout";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { Text } from "@/components/ui/text";
import { notify } from "@/components/AppModal";
import { isDistanceModality } from "@/data/modalities";
import { getMuscleSeriesForSession } from "@/db/queries";
import { useRestTimer } from "@/hooks/useRestTimer";
import { useSessionRecorder } from "@/hooks/useSessionRecorder";
import { cn } from "@/lib/utils";
import type {
  Exercise,
  Modality,
  RoutineSplit,
  RoutineUnit,
  SessionPhoto,
} from "@/types";
import { toMuscleSeriesRows } from "@/utils/analyticsAgg";
import { todayISO } from "@/utils/cycle";
import { primaryGroupLabel } from "@/utils/exercisePicker";
import { sessionContextLine, sessionDisplayName } from "@/utils/sessionName";
import {
  currentExerciseIndex,
  formatStopwatch,
  spokenStopwatch,
} from "@/utils/sessionLogging";

interface Props {
  modality: Modality;
  date: string;
  split: RoutineSplit | null;
  unit: RoutineUnit | null;
  name: string;
  onNameChange: (value: string) => void;
  notes: string;
  onNotesChange: (value: string) => void;
  photos: SessionPhoto[];
  onAddPhoto: (uri: string) => void;
  onRemovePhoto: (id: number) => void;
  onChangeDate: () => void;
  onOpenPicker: () => void;
  /** Throws the session away and leaves the screen. */
  onDiscard: () => void;
  onFinish: () => void;
}

function dateLabel(date: string): string {
  if (date === todayISO()) return "hoje";
  const d = new Date(date + "T00:00:00");
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * The screen where a workout is logged: one card per exercise, a ✓ per set,
 * progress, an optional rest and the timer. Mobile has a fixed header and
 * footer around the list; desktop puts the list beside a sticky side panel.
 */
export function SessionRecording({
  modality,
  date,
  split,
  unit,
  name,
  onNameChange,
  notes,
  onNotesChange,
  photos,
  onAddPhoto,
  onRemovePhoto,
  onChangeDate,
  onOpenPicker,
  onDiscard,
  onFinish,
}: Props) {
  const recorder = useSessionRecorder();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const desktop = width >= DESKTOP_MIN_WIDTH;
  const isDistance = isDistanceModality(modality);
  const exercises = recorder.selectedExercises;

  const elapsedSec = useSessionClock(recorder.startTime);
  const running = recorder.startTime != null;
  const rest = useRestTimer();

  const [progress, setProgress] = useState<
    Record<number, { done: number; total: number }>
  >({});
  const [overrides, setOverrides] = useState<Record<number, boolean>>({});
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  const handleProgress = useCallback(
    (exerciseId: number, done: number, total: number) => {
      setProgress((prev) => {
        const old = prev[exerciseId];
        if (old && old.done === done && old.total === total) return prev;
        return { ...prev, [exerciseId]: { done, total } };
      });
    },
    [],
  );

  const progressList = exercises.map(
    (e) => progress[e.id] ?? { done: 0, total: 1 },
  );
  const totalDone = exercises.reduce(
    (sum, e) => sum + (progress[e.id]?.done ?? 0),
    0,
  );
  const totalRows = exercises.reduce(
    (sum, e) => sum + (progress[e.id]?.total ?? 0),
    0,
  );
  const currentId = exercises[currentExerciseIndex(progressList)]?.id;
  const isExpanded = (id: number) => overrides[id] ?? (desktop || id === currentId);

  const muscleSeries = useMemo(
    () =>
      recorder.sessionId != null && !isDistance
        ? toMuscleSeriesRows(getMuscleSeriesForSession(recorder.sessionId))
        : [],
    // totalDone changes after every check/uncheck, which is when the read goes stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recorder.sessionId, isDistance, totalDone, exercises.length],
  );

  const handleSetChecked = ({
    exerciseId,
    isLastRow,
  }: {
    exerciseId: number;
    isLastRow: boolean;
  }) => {
    // The clock starts with the first set of a workout done today. A workout
    // logged afterwards (another date) has no meaningful "now" to start from.
    if (!recorder.startTime && date === todayISO()) recorder.startTimer();
    const lastExercise = exercises[exercises.length - 1];
    const finishedWorkout = lastExercise?.id === exerciseId && isLastRow;
    if (!finishedWorkout) rest.start(exerciseId);
  };

  const handleSwapVariation = (fromId: number, exercise: Exercise) => {
    try {
      recorder.swapExerciseVariation(fromId, exercise);
    } catch {
      notify("Variação já presente", "Essa variação já está nesta sessão.");
    }
  };

  const requestDiscard = () => {
    if (totalDone === 0) onDiscard();
    else setDiscardOpen(true);
  };

  const nameInput = {
    name,
    modality,
    unitLabel: unit?.label,
    groupLabels: exercises.map(primaryGroupLabel),
    splitName: split?.name,
  };
  const title = sessionDisplayName(nameInput);
  const subtitle = sessionContextLine(nameInput);
  const canFinish = isDistance || exercises.length > 0;

  const menuItems: ActionSheetItem[] = [
    {
      key: "info",
      label: "Nome e fotos",
      icon: "image-edit-outline",
      onPress: () => setInfoOpen(true),
    },
    {
      key: "notes",
      label: "Observações",
      icon: "note-text-outline",
      onPress: () => setNotesOpen(true),
    },
    {
      key: "date",
      label: "Mudar data",
      icon: "calendar-edit",
      onPress: onChangeDate,
    },
  ];

  const dateLink = (
    <Button
      variant="link"
      size="none"
      // 44 px to touch, with negative margins so the line keeps its height (web ignores hitSlop).
      className="-mx-2.5 -my-3.5 h-11 px-2.5"
      aria-label={`Data do treino: ${dateLabel(date)}. Alterar`}
      onPress={onChangeDate}
    >
      <Text className="text-sm text-ink-mute underline">{dateLabel(date)}</Text>
    </Button>
  );

  const finishButton = (
    <Button
      variant={canFinish && (isDistance || exercises.length > 0) ? "default" : "outline"}
      disabled={!canFinish}
      className={cn(desktop ? "w-full" : "h-11 flex-[3]")}
      onPress={onFinish}
    >
      <Text>Concluir treino</Text>
    </Button>
  );

  const list = isDistance ? (
    exercises[0] && (
      <DistanceSessionForm
        sessionId={recorder.sessionId!}
        exerciseId={exercises[0].id}
        modality={modality}
        targets={recorder.targetsByExerciseId[exercises[0].id]}
      />
    )
  ) : exercises.length === 0 ? (
    <Card className="items-center gap-2 rounded-2xl px-6 py-8 shadow-none">
      <Text className="text-base font-semibold">Nenhum exercício ainda</Text>
      <Text className="text-center text-sm text-ink-mute">
        Adicione o primeiro para começar a marcar séries.
      </Text>
      <Button className="mt-2" onPress={onOpenPicker}>
        <Text>＋ Adicionar exercício</Text>
      </Button>
    </Card>
  ) : (
    <>
      <SortableExerciseList
        data={exercises}
        keyExtractor={(exercise) => String(exercise.id)}
        onReorder={(reordered) =>
          recorder.reorderExercisesInSession(reordered.map((e) => e.id))
        }
        renderItem={({ item: exercise, index, dragHandleIcon, DragHandle }) => (
          <SetLogger
            exerciseId={exercise.id}
            exerciseName={exercise.name}
            sessionId={recorder.sessionId!}
            targets={recorder.targetsByExerciseId[exercise.id]}
            dragHandleIcon={dragHandleIcon}
            DragHandle={DragHandle}
            index={index}
            expanded={isExpanded(exercise.id)}
            onToggleExpanded={() =>
              setOverrides((prev) => ({
                ...prev,
                [exercise.id]: !isExpanded(exercise.id),
              }))
            }
            onRemoveExercise={() =>
              recorder.removeExerciseFromSession(exercise.id)
            }
            onSwapVariation={(next) => handleSwapVariation(exercise.id, next)}
                onProgress={handleProgress}
            onSetChecked={handleSetChecked}
          />
        )}
      />
      {desktop && (
        <Button
          variant="outline"
          className="mb-4 w-full border-dashed"
          onPress={onOpenPicker}
        >
          <Text>＋ Exercício</Text>
        </Button>
      )}
    </>
  );

  const extras =
    muscleSeries.length > 0 ? (
      <View className="mb-4">
        <MuscleSeriesSessionCard data={muscleSeries} />
      </View>
    ) : null;

  const liveRegion = (
    <Text
      aria-live="polite"
      accessibilityLiveRegion="polite"
      style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
    >
      {rest.announcement}
    </Text>
  );

  const dialogs = (
    <>
      <ActionSheet
        open={menuOpen}
        title="Sessão"
        items={menuItems}
        onClose={() => setMenuOpen(false)}
      />
      <SessionTextDialog
        open={infoOpen}
        title="Nome e fotos"
        onClose={() => setInfoOpen(false)}
      >
        <Text className="mb-1 text-xs text-ink-mute">Nome da sessão</Text>
        <Input
          value={name}
          onChangeText={onNameChange}
          placeholder="Ex.: Treino de pernas pesado"
          aria-label="Nome da sessão"
        />
        <View className="mt-4">
          <PhotoAttachment
            photos={photos.map((p) => ({ id: p.id, uri: p.uri }))}
            onAdd={onAddPhoto}
            onRemove={onRemovePhoto}
          />
        </View>
      </SessionTextDialog>
      <SessionTextDialog
        open={notesOpen}
        title="Observações"
        onClose={() => setNotesOpen(false)}
      >
        <Input
          value={notes}
          onChangeText={onNotesChange}
          placeholder="Como foi o treino? (opcional)"
          aria-label="Observações"
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          className="h-28 items-start py-2"
        />
      </SessionTextDialog>
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent className="max-w-[340px] rounded-3xl bg-card p-6 sm:max-w-[340px]">
          <AlertDialogHeader className="items-stretch">
            <AlertDialogTitle className="font-display text-left text-xl">
              Descartar sessão?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-left">
              As séries marcadas serão apagadas.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row justify-end gap-3">
            <AlertDialogCancel className="rounded-xl">
              <Text>Continuar treino</Text>
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="rounded-xl"
              onPress={() => setTimeout(onDiscard, 0)}
            >
              <Text>Descartar</Text>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = e.nativeEvent.contentOffset.y > 2;
    setScrolled((prev) => (prev === next ? prev : next));
  };

  if (desktop) {
    return (
      <View className="flex-1">
        <ScrollView
          contentContainerStyle={{ paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="flex-row items-start gap-8 px-5">
            <View className="min-w-0 flex-[8]">
              <View className="flex-row items-start justify-between gap-4 pb-5 pt-3.5">
                <View className="min-w-0 flex-1">
                  <Text
                    role="heading"
                    aria-level={1}
                    className="font-display text-[32px] leading-10 tracking-tight"
                  >
                    {title}
                  </Text>
                  <View className="mt-1 flex-row flex-wrap items-center gap-1">
                    <Text className="text-sm text-ink-mute">{subtitle} ·</Text>
                    {dateLink}
                  </View>
                </View>
                <Button variant="ghost" onPress={requestDiscard}>
                  <Text>Descartar</Text>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Mais ações da sessão"
                  onPress={() => setMenuOpen(true)}
                >
                  <Icon name="dots-horizontal" size={22} />
                </Button>
              </View>
              {list}
              {extras}
            </View>
            <View
              className="flex-[4]"
              style={
                Platform.OS === "web"
                  ? ({ position: "sticky", top: 24 } as object)
                  : undefined
              }
            >
              <Card className="gap-4 rounded-2xl p-5 shadow-none">
                <View>
                  <Text className="text-[11px] font-semibold uppercase tracking-widest text-ink-mute">
                    Tempo
                  </Text>
                  <View
                    role={running ? "timer" : undefined}
                    aria-label={
                      running
                        ? `Tempo de treino ${spokenStopwatch(elapsedSec)}`
                        : undefined
                    }
                  >
                    <Text
                      className={cn(
                        "font-data text-[40px] leading-[48px]",
                        running ? "text-ink" : "text-ink-mute",
                      )}
                    >
                      {formatStopwatch(elapsedSec)}
                    </Text>
                  </View>
                  {!running && !isDistance && (
                    <Button
                      variant="link"
                      size="none"
                      className="h-auto self-start p-0"
                      aria-label="Iniciar cronômetro"
                      onPress={recorder.startTimer}
                    >
                      <Text className="text-xs text-ink-mute underline">
                        começa na 1ª série
                      </Text>
                    </Button>
                  )}
                </View>
                {!isDistance && (
                  <SessionProgress done={totalDone} total={totalRows} />
                )}
                <RestBar rest={rest} block />
                {finishButton}
                <Text className="text-xs text-ink-mute">
                  Observações, nome e fotos ficam no ⋯ do topo.
                </Text>
              </Card>
            </View>
          </View>
        </ScrollView>
        {liveRegion}
        {dialogs}
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      className="flex-1"
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <View
        className={cn(
          "border-b bg-background px-4 pb-3",
          scrolled ? "border-border" : "border-transparent",
        )}
        style={{ paddingTop: Math.max(insets.top, 8) }}
      >
        <View className="min-h-11 flex-row items-center justify-between">
          <Button variant="ghost" size="sm" className="h-11" onPress={requestDiscard}>
            <Text>Descartar</Text>
          </Button>
          <SessionTimerBadge
            running={running}
            elapsedSec={elapsedSec}
            onStart={recorder.startTimer}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Mais ações da sessão"
            onPress={() => setMenuOpen(true)}
          >
            <Icon name="dots-horizontal" size={22} />
          </Button>
        </View>
        <Text
          role="heading"
          aria-level={1}
          className="font-display text-[22px] leading-7"
          numberOfLines={1}
        >
          {title}
        </Text>
        <View className="mb-2 flex-row flex-wrap items-center gap-1">
          <Text className="text-sm text-ink-mute">{subtitle} ·</Text>
          {dateLink}
        </View>
        {!isDistance && <SessionProgress done={totalDone} total={totalRows} />}
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: 16, paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={32}
      >
        {list}
        {extras}
      </ScrollView>

      <RestBar rest={rest} />
      <View
        className="flex-row gap-3 border-t border-border bg-background px-4 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 12) }}
      >
        {!isDistance && (
          <Button
            variant="outline"
            className="h-11 flex-[2]"
            onPress={onOpenPicker}
          >
            <Text>＋ Exercício</Text>
          </Button>
        )}
        {finishButton}
      </View>
      {liveRegion}
      {dialogs}
    </KeyboardAvoidingView>
  );
}

/** A small dialog (sheet on mobile) holding one form field group and a "Pronto". */
function SessionTextDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetDialogContent
        desktopMaxWidth={480}
        layoutOptions={{ sheetMaxHeight: "80%" }}
        aria-describedby={undefined}
      >
        <View className="px-5 pb-2 pt-5">
          <DialogTitle className="font-display text-lg leading-6">
            {title}
          </DialogTitle>
        </View>
        <View className="px-5 pb-2">{children}</View>
        <View className="flex-row justify-end px-5 pb-5 pt-3">
          <Button onPress={onClose}>
            <Text>Pronto</Text>
          </Button>
        </View>
      </SheetDialogContent>
    </Dialog>
  );
}
