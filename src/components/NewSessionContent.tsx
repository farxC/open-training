import { useMemo, useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { MonthCalendar } from "@/components/MonthCalendar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DialogTitle } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { modalitiesOfCategory } from "@/data/modalities";
import { getExerciseById, getLastStrengthSession, getSessions } from "@/db/queries";
import { useRoutine, type DayScheduleEntry } from "@/hooks/useRoutine";
import { useStartSession } from "@/hooks/useStartSession";
import { cn } from "@/lib/utils";
import type { Exercise, Modality, RoutineSplit } from "@/types";
import { dateToISO, todayISO } from "@/utils/cycle";
import { primaryGroupLabel } from "@/utils/exercisePicker";
import {
  dateChipA11yLabel,
  dateChipLabel,
  groupsTitle,
  programWeekLabel,
  repeatSubtitle,
  shortDate,
  suggestedEntries,
  suggestionDetail,
} from "@/utils/newSession";

const START_ERROR = "Não foi possível começar o treino. Tente de novo.";

export interface NewSessionContentProps {
  /** `sheet` lives in the "Registrar treino" dialog, `page` is /session/new. */
  variant: "sheet" | "page";
  /** Closes the sheet; on the page it leaves the screen. */
  onClose: () => void;
  /** The live session exists: the sheet closes and opens the recording screen,
   *  the page switches to it by itself. */
  onStarted: () => void;
  /** "Outro dia do split ›": the list of the split's days for `date`. */
  onOtherDay: (split: RoutineSplit, date: string) => void;
  /** Ref of the first action, so the sheet can focus it when it opens. */
  primaryRef?: React.Ref<View>;
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text className="text-xs font-semibold uppercase tracking-widest text-ink-mute">{children}</Text>
  );
}

/**
 * The content of "Registrar treino": the day the plan suggests, a shortcut to
 * repeat the last strength workout and a grid of free workouts. Tapping any of
 * them creates the live session right away.
 */
export function NewSessionContent({ variant, onClose, onStarted, onOtherDay, primaryRef }: NewSessionContentProps) {
  const r = useRoutine();
  const start = useStartSession();
  const today = todayISO();
  const [date, setDate] = useState(today);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [error, setError] = useState<string | null>(null);
  const [pickedIndex, setPickedIndex] = useState(0);
  const [othersOpen, setOthersOpen] = useState(false);

  // Read once per opening: the sheet remounts each time it opens.
  const sessions = useMemo(() => getSessions(), []);
  const last = useMemo(() => getLastStrengthSession(), []);
  const lastExercises = useMemo(
    () =>
      (last?.exercise_ids ?? [])
        .map((id) => getExerciseById(id))
        .filter((exercise): exercise is Exercise => exercise != null),
    [last],
  );

  const schedule = r.scheduleForDate(date);
  const entries = suggestedEntries(schedule.planned, schedule.override);
  const entry: DayScheduleEntry | undefined = entries[Math.min(pickedIndex, entries.length - 1)];
  const others = entries.filter((e) => e !== entry);

  const run = (action: () => void) => {
    setError(null);
    try {
      action();
    } catch {
      setError(START_ERROR);
      return;
    }
    onStarted();
  };

  const startEntry = (target: DayScheduleEntry) =>
    run(() => {
      if (!target.unit) return;
      const { exercises, programWeekId } = r.resolvedTargetsForUnit(target.unit, target.split, date);
      start({
        date,
        modality: target.split.modality,
        splitId: target.split.id,
        unitId: target.unit.id,
        programWeekId,
        targets: exercises,
      });
    });

  const startFree = (modality: Modality) =>
    run(() => start({ date, modality, splitId: null, unitId: null, programWeekId: null }));

  const startRepeat = () => {
    if (!last) return;
    run(() => {
      const split = last.split_id != null ? r.splits.find((s) => s.id === last.split_id) : undefined;
      const unit = split ? (r.unitsBySplit[split.id] ?? []).find((u) => u.id === last.unit_id) : undefined;
      const resolved = split && unit ? r.resolvedTargetsForUnit(unit, split, date) : null;
      const targetsByExercise = new Map((resolved?.exercises ?? []).map((t) => [t.exercise_id, t]));
      start({
        date,
        modality: last.modality,
        splitId: split?.id ?? null,
        unitId: unit?.id ?? null,
        programWeekId: resolved?.programWeekId ?? null,
        items: lastExercises.map((exercise) => ({ exercise, targets: targetsByExercise.get(exercise.id) })),
      });
    });
  };

  const freeModalities = [...modalitiesOfCategory("strength"), ...modalitiesOfCategory("endurance")];
  const firstTime = !entry && !last && sessions.length === 0;
  const isSheet = variant === "sheet";

  if (calendarOpen) {
    return (
      <View className="gap-4">
        <View className="flex-row items-center gap-3">
          <Text role="heading" aria-level={2} className="flex-1 font-display text-[22px] leading-7 tracking-tight">
            Data do treino
          </Text>
          <Button variant="ghost" size="sm" onPress={() => setCalendarOpen(false)}>
            <Text>Voltar</Text>
          </Button>
        </View>
        <MonthCalendar
          monthDate={calendarMonth}
          onMonthChange={setCalendarMonth}
          selectedDate={date}
          onSelectDate={(next) => {
            setDate(next);
            setPickedIndex(0);
            setOthersOpen(false);
            setCalendarOpen(false);
          }}
        />
        <Button
          variant="outline"
          onPress={() => {
            setDate(dateToISO(new Date()));
            setPickedIndex(0);
            setCalendarOpen(false);
          }}
        >
          <Text>Usar hoje</Text>
        </Button>
      </View>
    );
  }

  const done = entry ? sessions.some((s) => s.date === date && s.split_id === entry.split.id) : false;
  const entryExercises = entry?.unit ? r.resolvedTargetsForUnit(entry.unit, entry.split, date).exercises : [];
  const entryProgram = entry ? ((r.programsBySplit[entry.split.id] ?? []).find((p) => p.is_active) ?? null) : null;
  const dayWord = date === today ? "hoje" : shortDate(date);

  return (
    <View className="gap-5">
      <View className="flex-row items-center gap-3">
        {isSheet ? (
          <DialogTitle className="flex-1 font-display text-[22px] leading-7 tracking-tight">
            Registrar treino
          </DialogTitle>
        ) : (
          <Text role="heading" aria-level={1} className="flex-1 font-display text-[22px] leading-7 tracking-tight">
            Registrar treino
          </Text>
        )}
        <Button
          variant="outline"
          size="sm"
          accessibilityLabel={dateChipA11yLabel(date, today)}
          onPress={() => setCalendarOpen(true)}
        >
          <Icon name="calendar-blank-outline" size={16} className="text-ink-soft" />
          <Text className="text-sm">{dateChipLabel(date, today)}</Text>
        </Button>
        {isSheet ? (
          <Button variant="ghost" size="icon" accessibilityLabel="Fechar" onPress={onClose}>
            <Icon name="close" size={18} className="text-ink-soft" />
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onPress={onClose}>
            <Text>Cancelar</Text>
          </Button>
        )}
      </View>

      {error && (
        <Text role="alert" className="text-sm text-accent-red">
          {error}
        </Text>
      )}

      {firstTime && (
        <Text className="text-sm text-ink-mute">Escolha uma modalidade para o seu primeiro treino.</Text>
      )}

      {entry?.unit && (
        <View className="gap-3">
          <Card
            role="group"
            aria-label={`Sugerido ${dayWord}: ${entry.unit.label}`}
            accessibilityLabel={`Sugerido ${dayWord}: ${entry.unit.label}`}
            className={cn("gap-3 px-4 py-4 shadow-none", done ? "border-border" : "border-[1.5px] border-primary")}
          >
            {done ? (
              <Text className="text-xs font-semibold uppercase tracking-widest text-accent-green">
                {date === today ? "Feito hoje" : `Feito em ${shortDate(date)}`} ✓ · {entry.split.name}
              </Text>
            ) : (
              <Text className="text-xs font-semibold uppercase tracking-widest text-primary">
                {date === today ? "Sugerido hoje" : `Sugerido para ${shortDate(date)}`} · {entry.split.name}
              </Text>
            )}
            <View className="gap-1">
              <Text className="text-base font-semibold">{entry.unit.label}</Text>
              <Text className="text-sm text-ink-mute">
                {suggestionDetail(
                  entryExercises.length,
                  programWeekLabel(entryProgram, entry.split.anchor_date, date),
                )}
              </Text>
            </View>
            {done ? (
              <Button ref={primaryRef} variant="outline" className="w-full" onPress={() => startEntry(entry)}>
                <Text>Treinar de novo</Text>
              </Button>
            ) : (
              <Button ref={primaryRef} className="w-full" onPress={() => startEntry(entry)}>
                <Text>Começar</Text>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="self-center"
              onPress={() => onOtherDay(entry.split, date)}
            >
              <Text>Outro dia do split ›</Text>
            </Button>
          </Card>

          {others.length > 0 && (
            <View className="gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                accessibilityState={{ expanded: othersOpen }}
                onPress={() => setOthersOpen((open) => !open)}
              >
                <Text className="text-ink-mute">Outros previstos ({others.length}) ›</Text>
              </Button>
              {othersOpen &&
                others.map((other) => (
                  <Button
                    key={`${other.split.id}-${other.unit?.id}`}
                    variant="outline"
                    className="h-14 justify-between rounded-xl px-4"
                    onPress={() => {
                      setPickedIndex(entries.indexOf(other));
                      setOthersOpen(false);
                    }}
                  >
                    <Text className="text-sm font-medium">{other.unit?.label}</Text>
                    <Text className="text-xs text-ink-mute">{other.split.name}</Text>
                  </Button>
                ))}
            </View>
          )}
        </View>
      )}

      {last && lastExercises.length > 0 && (
        <Button
          variant="outline"
          size="none"
          className="h-14 justify-start gap-3 rounded-xl px-4"
          accessibilityLabel="Repetir último treino"
          onPress={startRepeat}
        >
          <Icon name="repeat" size={20} className="text-ink-soft" />
          <View className="flex-1">
            <Text className="text-sm font-semibold">Repetir último treino</Text>
            <Text className="text-xs text-ink-mute" numberOfLines={1}>
              {repeatSubtitle({
                groups: groupsTitle(lastExercises.map(primaryGroupLabel)),
                dateISO: last.date,
                exerciseCount: lastExercises.length,
              })}
            </Text>
          </View>
          <Icon name="chevron-right" size={20} className="text-ink-mute" />
        </Button>
      )}

      <View className="gap-3">
        <SectionLabel>Treino livre</SectionLabel>
        <View className="flex-row gap-3">
          {freeModalities.slice(0, 3).map((m) => (
            <ModalityTile
              key={m.key}
              icon={m.icon as IconName}
              label={m.label}
              accessibilityLabel={`Treino livre de ${m.label}`}
              onPress={() => startFree(m.key)}
            />
          ))}
        </View>
        <View className="flex-row gap-3">
          {freeModalities.slice(3).map((m) => (
            <ModalityTile
              key={m.key}
              icon={m.icon as IconName}
              label={m.label}
              accessibilityLabel={`Treino livre de ${m.label}`}
              onPress={() => startFree(m.key)}
            />
          ))}
          <ModalityTile
            icon="file-upload-outline"
            label="Importar .fit"
            accessibilityLabel="Importar arquivo .fit"
            onPress={() => {
              if (isSheet) {
                onClose();
                router.push("/import-fit");
              } else {
                router.replace("/import-fit");
              }
            }}
          />
        </View>
      </View>
    </View>
  );
}

function ModalityTile({
  icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: IconName;
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  return (
    <Button
      variant="outline"
      size="none"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      className="h-[88px] flex-1 flex-col gap-2 rounded-2xl"
    >
      <Icon name={icon} size={26} className="text-ink-soft" />
      <Text className="text-[13px] font-semibold text-ink-soft" numberOfLines={1}>
        {label}
      </Text>
    </Button>
  );
}
