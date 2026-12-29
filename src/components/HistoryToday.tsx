import { useMemo, useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useNewSessionSheet } from "@/context/NewSessionSheetContext";
import { useRecorderContext } from "@/context/SessionRecorderContext";
import { getExerciseById, getLastStrengthSession, getSessionById } from "@/db/queries";
import type { HistoryData } from "@/hooks/useHistoryData";
import { useRegisterWorkout } from "@/hooks/useRegisterWorkout";
import type { useRoutine } from "@/hooks/useRoutine";
import { useSessionStarters } from "@/hooks/useStartSession";
import { cn } from "@/lib/utils";
import type { Exercise, SessionSummary } from "@/types";
import { todayISO } from "@/utils/cycle";
import { primaryGroupLabel } from "@/utils/exercisePicker";
import {
  findNextEntry,
  todayModel,
  type TodayAction,
  type TodayModel,
} from "@/utils/historyToday";
import {
  elapsedMinutes,
  programWeekLabel,
  START_ERROR,
  suggestedEntries,
  suggestionDetail,
} from "@/utils/newSession";
import { sessionDisplayName } from "@/utils/sessionName";
import { weekSummaryText } from "@/utils/historyWeek";
import { WeekStrip, useWeekOverview } from "@/components/HistoryWeek";

type Routine = ReturnType<typeof useRoutine>;

interface TodayProps {
  routine: Routine;
  sessions: SessionSummary[];
  history: Pick<HistoryData, "groupLabelsBySession">;
}

/**
 * The state of "Hoje" and what each action does. The same plan rules as the
 * "Registrar treino" sheet (`scheduleForDate`, `suggestedEntries`) and the same
 * starters, so both create the same session.
 */
export function useHistoryToday({ routine, sessions, history }: TodayProps) {
  const { state: recorder } = useRecorderContext();
  const register = useRegisterWorkout();
  const sheet = useNewSessionSheet();
  const starters = useSessionStarters(routine);
  const [error, setError] = useState<string | null>(null);
  const today = todayISO();

  const schedule = routine.scheduleForDate(today);
  const entries = suggestedEntries(schedule.planned, schedule.override);
  const entry = entries[0];

  const liveRow = recorder.isRecording ? sessions.find((s) => s.id === recorder.sessionId) : undefined;
  // A workout without sets is not in `sessions` yet (`getSessions` leaves it out), so the
  // name comes from the recorder (split day) and the row itself (the name the user gave).
  const liveName = useMemo(
    () => (recorder.isRecording && recorder.sessionId != null ? getSessionById(recorder.sessionId)?.name : null),
    // `sessions` is only a trigger: the name is re-read when the screen refocuses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recorder.isRecording, recorder.sessionId, sessions],
  );
  const liveUnitLabel =
    recorder.splitId == null || recorder.unitId == null
      ? undefined
      : routine.unitsBySplit[recorder.splitId]?.find((u) => u.id === recorder.unitId)?.label;

  const noSplit = routine.splits.length === 0;
  // `sessions` is only a trigger: the list is re-read when the screen refocuses.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const last = useMemo(() => (noSplit ? getLastStrengthSession() : null), [noSplit, sessions]);
  const lastExercises = useMemo(
    () =>
      (last?.exercise_ids ?? [])
        .map((id) => getExerciseById(id))
        .filter((exercise): exercise is Exercise => exercise != null),
    [last],
  );

  const model = todayModel({
    today,
    recording: recorder.isRecording
      ? {
          title: sessionDisplayName({
            name: liveRow?.name ?? liveName,
            modality: liveRow?.modality ?? recorder.modality,
            unitLabel: liveUnitLabel,
            groupLabels: liveRow
              ? (history.groupLabelsBySession.get(liveRow.id) ?? [])
              : recorder.selectedExercises.map(primaryGroupLabel),
          }),
          elapsedLabel: recorder.startTime ? register.elapsedLabel : null,
          setsDone: liveRow?.set_count ?? 0,
          elapsedMinutes: register.elapsedSec != null ? elapsedMinutes(register.elapsedSec) : null,
        }
      : null,
    splitCount: routine.splits.length,
    planned: schedule.planned,
    override: schedule.override,
    sessions,
    entryDetail: entry?.unit
      ? suggestionDetail(
          routine.resolvedTargetsForUnit(entry.unit, entry.split, today).exercises.length,
          programWeekLabel(
            (routine.programsBySplit[entry.split.id] ?? []).find((p) => p.is_active) ?? null,
            entry.split.anchor_date,
            today,
          ),
        )
      : null,
    next: findNextEntry(today, routine.scheduleForDate),
    last: last
      ? {
          title: sessionDisplayName({
            name: last.name,
            modality: last.modality,
            unitLabel: last.unit_label,
            groupLabels: lastExercises.map(primaryGroupLabel),
          }),
          date: last.date,
        }
      : null,
  });

  const begin = (create: () => void) => {
    setError(null);
    try {
      create();
    } catch {
      setError(START_ERROR);
      return;
    }
    router.push("/session/new");
  };

  const act = (action: TodayAction) => {
    switch (action.id) {
      case "continue":
        router.push("/session/new");
        return;
      case "start":
        if (entry) begin(() => starters.startEntry(entry, today));
        return;
      case "view": {
        const done = entry?.unit ? sessions.find((s) => s.date === today && s.unit_id === entry.unit!.id) : undefined;
        if (done) router.push(`/session/${done.id}`);
        return;
      }
      case "open-routine":
        router.push("/routine");
        return;
      case "register-anyway":
      case "register":
        sheet.open();
        return;
      case "repeat":
        if (last) begin(() => starters.startRepeat(last, lastExercises, today));
        return;
    }
  };

  return {
    model,
    error,
    act,
    openSheet: sheet.open,
    openRoutine: () => router.push("/routine"),
  };
}

type TodayState = ReturnType<typeof useHistoryToday>;

/**
 * The "Hoje" block of the desktop side column. Every action is 44 px tall (the
 * Button's `sm:` heights are 32/36, and hitSlop does nothing on web).
 */
export function HistoryTodayCard({ model, error, act, openSheet, openRoutine }: TodayState) {
  return (
    <Card className="gap-3 px-4 py-4 shadow-none">
      <Text
        role="heading"
        aria-level={2}
        className={cn(
          "text-xs font-semibold uppercase tracking-widest",
          model.kind === "planned" ? "text-primary" : "text-ink-mute",
        )}
      >
        {model.overline}
      </Text>
      <View className="gap-1">
        <View className="flex-row items-center gap-1.5">
          {model.titleDone && <Icon name="check" size={18} className="text-accent-green" />}
          <Text className="shrink text-base font-semibold" numberOfLines={2}>
            {model.title}
          </Text>
        </View>
        {model.detail ? <Text className="text-sm text-ink-mute">{model.detail}</Text> : null}
      </View>
      {model.action && (
        <Button
          variant={model.action.primary ? "default" : "outline"}
          className="h-11 w-full sm:h-11"
          accessibilityLabel={model.action.a11yLabel}
          onPress={() => act(model.action!)}
        >
          {model.action.primary && <Icon name="play" size={16} className="text-primary-foreground" />}
          <Text>{model.action.label}</Text>
        </Button>
      )}
      {error && (
        <Text role="alert" className="text-sm text-accent-red">
          {error}
        </Text>
      )}
      {model.morePlanned > 0 && (
        <Button variant="ghost" size="sm" className="h-11 self-start sm:h-11" onPress={openSheet}>
          <Text className="text-ink-mute">
            +{model.morePlanned} previsto{model.morePlanned === 1 ? "" : "s"} ›
          </Text>
        </Button>
      )}
      {model.buildRoutineLink && (
        <Button variant="ghost" size="sm" className="h-11 self-start sm:h-11" onPress={openRoutine}>
          <Text className="text-ink-mute">Montar rotina ›</Text>
        </Button>
      )}
    </Card>
  );
}

export type { TodayModel };

/**
 * The compact block of the mobile Histórico: one card, the Hoje row (the whole
 * row is the target, its carmine "Começar ›" is only visual) and, once there is
 * history, the week strip. It replaces the side column below 760 px.
 */
export function HistoryCompact({
  routine,
  sessions,
  history,
}: TodayProps & { routine: Routine }) {
  const today = useHistoryToday({ routine, sessions, history });
  const overview = useWeekOverview(sessions, todayISO());
  const { model, error, act, openRoutine } = today;
  // Without a routine or a past workout the only useful link is to build one.
  const routineLink = model.kind === "no-split" && model.action?.id === "register";
  const shortLabel = routineLink ? "Montar rotina" : model.action?.shortLabel;
  const press = routineLink ? openRoutine : model.action ? () => act(model.action!) : null;
  const label = routineLink ? "Montar rotina" : model.action?.a11yLabel;

  const content = (
    <>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-[10px] font-semibold uppercase tracking-widest text-ink-mute">{model.overline}</Text>
        <View className="flex-row items-center gap-1.5">
          {model.titleDone && <Icon name="check" size={16} className="text-accent-green" />}
          <Text className="shrink text-[15px] font-semibold" numberOfLines={1}>
            {model.title}
          </Text>
        </View>
        {(model.kind === "planned" || model.kind === "recording") && model.detail ? (
          <Text className="text-xs text-ink-mute" numberOfLines={1}>
            {model.detail}
          </Text>
        ) : null}
      </View>
      {shortLabel && (
        <View aria-hidden className="flex-row items-center gap-0.5">
          <Text className="text-sm font-semibold text-primary">{shortLabel}</Text>
          <Icon name="chevron-right" size={18} className="text-primary" />
        </View>
      )}
    </>
  );

  return (
    <Card className="mb-5 gap-0 overflow-hidden py-0 shadow-none">
      {press ? (
        <Button
          variant="plain"
          size="none"
          className="min-h-14 justify-start gap-3 px-4 py-3"
          accessibilityLabel={label}
          onPress={press}
        >
          {content}
        </Button>
      ) : (
        <View className="min-h-14 flex-row items-center gap-3 px-4 py-3">{content}</View>
      )}
      {error && (
        <Text role="alert" className="px-4 pb-3 text-sm text-accent-red">
          {error}
        </Text>
      )}
      {sessions.length > 0 && (
        <View
          role="img"
          aria-label={overview.label}
          accessibilityLabel={overview.label}
          className="flex-row items-center gap-3 border-t border-border px-4 py-3"
        >
          <View style={{ width: 7 * 14 + 6 * 4 }}>
            <WeekStrip days={overview.days} label="" size={14} gap={4} decorative />
          </View>
          <Text className="flex-1 text-xs text-ink-soft" numberOfLines={1}>
            {weekSummaryText(overview.totals.sessions, overview.streak)}
          </Text>
        </View>
      )}
    </Card>
  );
}
