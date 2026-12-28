import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ActionSheet, type ActionSheetItem } from "@/components/ActionSheet";
import { confirmAction } from "@/components/AppModal";
import { fromMuscleMap, MuscleGroupEditor, toMuscleMap } from "@/components/MuscleGroupEditor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { useDialogLayout } from "@/components/ui/dialogLayout";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { Text } from "@/components/ui/text";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EQUIPMENT_LABELS } from "@/data/exerciseMeta";
import {
  MODALITY_CATEGORIES,
  isDistanceModality,
  isStrengthCategory,
  modalitiesOfCategory,
  modalityLabel,
} from "@/data/modalities";
import { MUSCLE_LABELS, MUSCLE_OPTIONS, muscleGroupLabel } from "@/data/muscleGroups";
import { getExerciseLastUsedDates, getRecentExerciseIds } from "@/db/queries";
import { useExercises } from "@/hooks/useExercises";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";
import { todayISO } from "@/utils/cycle";
import {
  buildPickerRows,
  chipGroups,
  equipmentChoices,
  exerciseMeta,
  primaryGroupLabel,
  resultsLabel,
  showCreateOption,
  type PickerChip,
  type PickerRow,
} from "@/utils/exercisePicker";
import type { Exercise, Modality, MuscleGroup } from "@/types";

interface Props {
  visible: boolean;
  onConfirm: (exercises: Exercise[]) => void;
  onClose: () => void;
  /** When set, the list is filtered and new exercises inherit this modality. */
  modality?: Modality;
  /** Exercises already in the session: listed, but not selectable again. */
  excludeExerciseIds?: number[];
}

/**
 * "Adicionar exercícios": search, a chip row (Recentes, Todos, one chip per
 * muscle group, Equipamento) and a checklist where each exercise appears once.
 * Rendered as a `Dialog`: a centered panel beside the sidebar on desktop and a
 * bottom sheet on mobile. The body mounts only while open, so every opening
 * starts from a clean search and an empty selection.
 */
export function ExercisePickerModal({ visible, onConfirm, onClose, modality, excludeExerciseIds }: Props) {
  return (
    <Dialog open={visible} onOpenChange={(open) => !open && onClose()}>
      <PickerContent
        onConfirm={onConfirm}
        onClose={onClose}
        modality={modality}
        excludeExerciseIds={excludeExerciseIds}
      />
    </Dialog>
  );
}

type PickerView = { kind: "list" } | { kind: "create" } | { kind: "edit"; exercise: Exercise };

/** The Radix dialog props only exist on web; native ignores them. */
function webDialogProps(handlers: {
  onEscapeKeyDown: (e: Event) => void;
  onOpenAutoFocus: (e: Event) => void;
}): object {
  return Platform.OS === "web" ? handlers : {};
}

function PickerContent({ onConfirm, onClose, modality, excludeExerciseIds }: Omit<Props, "visible">) {
  const layout = useDialogLayout();
  const searchRef = useRef<TextInput>(null);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<PickerView>({ kind: "list" });
  const viewRef = useRef(view);
  viewRef.current = view;
  const searchValueRef = useRef(search);
  searchValueRef.current = search;
  const desktop = layout.desktop;

  const handleEscape = useCallback((event: Event) => {
    // Escape steps back one level: out of a form, then out of a search, then out.
    if (viewRef.current.kind !== "list") {
      event.preventDefault();
      setView({ kind: "list" });
    } else if (searchValueRef.current) {
      event.preventDefault();
      setSearch("");
    }
  }, []);

  const handleOpenAutoFocus = useCallback(
    (event: Event) => {
      // Desktop only: on mobile the search field would open the keyboard unasked.
      if (desktop) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    },
    [desktop]
  );

  return (
    <SheetDialogContent
      layoutOptions={{ sheetMinHeight: "80%", desktopHeight: 720 }}
      aria-describedby={undefined}
      {...webDialogProps({ onEscapeKeyDown: handleEscape, onOpenAutoFocus: handleOpenAutoFocus })}
    >
      <PickerBody
        search={search}
        setSearch={setSearch}
        searchRef={searchRef}
        view={view}
        setView={setView}
        onConfirm={onConfirm}
        onClose={onClose}
        modality={modality}
        excludeExerciseIds={excludeExerciseIds}
      />
    </SheetDialogContent>
  );
}

interface BodyProps extends Omit<Props, "visible"> {
  search: string;
  setSearch: (value: string) => void;
  searchRef: React.RefObject<TextInput>;
  view: PickerView;
  setView: (view: PickerView) => void;
}

function PickerBody({
  search,
  setSearch,
  searchRef,
  view,
  setView,
  onConfirm,
  onClose,
  modality,
  excludeExerciseIds,
}: BodyProps) {
  const router = useRouter();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const layout = useDialogLayout();
  const { exercises, refresh, createCustom, updateMuscleGroups, archive } = useExercises();

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [recentIds, setRecentIds] = useState<number[]>([]);
  const [lastUsed, setLastUsed] = useState<Map<number, string>>(new Map());
  const [chipChoice, setChipChoice] = useState<PickerChip | null>(null);
  const [equipment, setEquipment] = useState<Exercise["equipment"] | null>(null);
  const [equipmentOpen, setEquipmentOpen] = useState(false);
  const [expandedRootIds, setExpandedRootIds] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Map<number, Exercise>>(new Map());
  const [menuFor, setMenuFor] = useState<Exercise | null>(null);

  const load = useCallback(() => {
    setStatus("loading");
    // One tick, so the skeleton paints before the (synchronous) queries run.
    setTimeout(() => {
      try {
        refresh();
        setRecentIds(getRecentExerciseIds());
        setLastUsed(getExerciseLastUsedDates());
        setStatus("ready");
      } catch {
        setStatus("error");
      }
    }, 0);
  }, [refresh]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const listed = useMemo(
    () => exercises.filter((e) => !modality || e.modality === modality),
    [exercises, modality]
  );
  const excluded = useMemo(() => new Set(excludeExerciseIds ?? []), [excludeExerciseIds]);
  const hasRecents = useMemo(() => {
    const ids = new Set(listed.map((e) => e.id));
    return recentIds.some((id) => ids.has(id));
  }, [listed, recentIds]);
  const chip: PickerChip = chipChoice ?? (hasRecents ? "recent" : "all");

  const groups = useMemo(() => chipGroups(listed), [listed]);
  const equipmentOptions = useMemo(() => equipmentChoices(listed), [listed]);
  const { rows, count } = useMemo(
    () => buildPickerRows(listed, { search, chip, equipment, recentIds, expandedRootIds }),
    [listed, search, chip, equipment, recentIds, expandedRootIds]
  );

  const today = todayISO();
  const term = search.trim();

  const toggle = (exercise: Exercise) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(exercise.id)) next.delete(exercise.id);
      else next.set(exercise.id, exercise);
      return next;
    });
  };

  const toggleExpanded = (rootId: number) => {
    setExpandedRootIds((prev) => {
      const next = new Set(prev);
      if (next.has(rootId)) next.delete(rootId);
      else next.add(rootId);
      return next;
    });
  };

  const changeSearch = (text: string) => {
    setSearch(text);
    // A search looks through the whole library, not only the recent exercises.
    if (text.trim() && chip === "recent") setChipChoice("all");
  };

  const handleConfirm = () => {
    if (selected.size === 0) return;
    onConfirm([...selected.values()]);
    onClose();
  };

  const menuItems = (exercise: Exercise): ActionSheetItem[] => [
    ...(isStrengthCategory(exercise.modality)
      ? [
          {
            key: "muscles",
            label: "Editar grupos musculares",
            icon: "arm-flex-outline" as const,
            onPress: () => setView({ kind: "edit", exercise }),
          },
        ]
      : []),
    {
      key: "edit",
      label: "Editar exercício",
      icon: "pencil-outline",
      onPress: () => {
        // The full editor is the exercise's own screen; leaving the picker for it is the way out.
        onClose();
        router.push(`/exercises/${exercise.id}`);
      },
    },
    {
      key: "archive",
      label: "Arquivar",
      icon: "archive-outline",
      destructive: true,
      onPress: () =>
        confirmAction(
          `Arquivar ${exercise.name}?`,
          "Ele sai das listas, mas o histórico continua. Dá para desarquivar na tela do exercício.",
          "Arquivar",
          () => {
            archive(exercise.id);
            setSelected((prev) => {
              const next = new Map(prev);
              next.delete(exercise.id);
              return next;
            });
          }
        ),
    },
  ];

  const header = (
    <View className="flex-row items-center px-5 pb-2 pt-5" style={{ gap: 12 }}>
      <DialogTitle className="flex-1 font-display text-[22px] leading-7 tracking-tight">
        {view.kind === "edit"
          ? "Editar grupos musculares"
          : view.kind === "create"
            ? "Novo exercício"
            : "Adicionar exercícios"}
      </DialogTitle>
      <Button
        variant="ghost"
        size="sm"
        onPress={view.kind === "list" ? onClose : () => setView({ kind: "list" })}
      >
        <Text>{view.kind === "list" ? "Fechar" : "Voltar"}</Text>
      </Button>
    </View>
  );

  if (view.kind === "create") {
    return (
      <>
        {header}
        <CreateExerciseForm
          initialName={term}
          modality={modality}
          exercises={exercises}
          onCreate={(created) => {
            setSelected((prev) => new Map(prev).set(created.id, created));
            setSearch("");
            setView({ kind: "list" });
          }}
          createCustom={createCustom}
        />
      </>
    );
  }

  if (view.kind === "edit") {
    return (
      <>
        {header}
        <EditMusclesForm
          exercise={view.exercise}
          onSave={(next) => {
            // Only the exercise's default changes here; recorded sessions keep their snapshot.
            updateMuscleGroups(view.exercise.id, next);
            setView({ kind: "list" });
          }}
        />
      </>
    );
  }

  const footerPadding = layout.desktop ? 16 : Math.max(insets.bottom, 12);

  return (
    <>
      {header}

      <View className="px-5 pb-2">
        <View className="justify-center">
          <View className="absolute left-3 z-10" pointerEvents="none">
            <Icon name="magnify" size={20} className="text-muted-foreground" />
          </View>
          <Input
            ref={searchRef}
            value={search}
            onChangeText={changeSearch}
            placeholder="Buscar exercício"
            role="searchbox"
            aria-label="Buscar exercício"
            returnKeyType="search"
            autoCorrect={false}
            className="pl-10"
          />
        </View>
        {selected.size === 0 ? (
          <Text className="mt-2 text-xs text-muted-foreground">
            {layout.desktop ? "Clique" : "Toque"} para escolher — pode selecionar vários
          </Text>
        ) : null}
      </View>

      {status === "ready" ? (
        <>
          <ChipRow
            chip={chip}
            hasRecents={hasRecents}
            groups={groups}
            onChip={(next) => setChipChoice(next || "all")}
            equipment={equipment}
            equipmentOpen={equipmentOpen}
            onToggleEquipment={() => setEquipmentOpen((open) => !open)}
            equipmentOptions={equipmentOptions}
            onEquipment={(next) => setEquipment(next)}
          />
          <Text
            className="px-5 pb-1 text-xs text-muted-foreground"
            aria-live="polite"
            accessibilityLiveRegion="polite"
          >
            {listed.length > 0 ? resultsLabel(count) : " "}
          </Text>
        </>
      ) : null}

      <View className="min-h-0 flex-1">
        {status === "loading" ? (
          <ListSkeleton />
        ) : status === "error" ? (
          <MessageBlock text="Não foi possível carregar os exercícios.">
            <Button variant="outline" onPress={load}>
              <Text>Tentar de novo</Text>
            </Button>
          </MessageBlock>
        ) : listed.length === 0 ? (
          <MessageBlock text="Sua biblioteca está vazia.">
            <Button onPress={() => setView({ kind: "create" })}>
              <Icon name="plus" size={16} className="text-primary-foreground" />
              <Text>Criar exercício</Text>
            </Button>
          </MessageBlock>
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(row) => row.key}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <PickerRowView
                row={item}
                selected={item.kind === "exercise" && selected.has(item.target.id)}
                alreadyInSession={item.kind === "exercise" && excluded.has(item.target.id)}
                todayISO={today}
                lastUsed={lastUsed}
                inkMute={colors["ink-mute"]}
                onToggle={toggle}
                onToggleExpanded={toggleExpanded}
                onMenu={setMenuFor}
              />
            )}
            ListEmptyComponent={
              <Text className="px-5 py-4 text-sm text-muted-foreground">
                {term ? `Nenhum exercício com “${term}”.` : "Nenhum exercício neste filtro."}
              </Text>
            }
            ListFooterComponent={
              showCreateOption(term, count) ? (
                <Button
                  variant="ghost"
                  size="none"
                  className="mx-3 my-2 h-12 justify-start gap-3 rounded-xl px-3"
                  onPress={() => setView({ kind: "create" })}
                >
                  <Icon name="plus" size={20} className="text-primary" />
                  <Text className="text-primary">Criar “{term}”</Text>
                </Button>
              ) : null
            }
          />
        )}
      </View>

      <View
        className="border-t border-border bg-background px-5 pt-3"
        style={{ paddingBottom: footerPadding, gap: 10 }}
      >
        {selected.size > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {[...selected.values()].map((exercise) => (
              <Pressable
                key={exercise.id}
                accessibilityRole="button"
                accessibilityLabel={`Remover ${exercise.name} da seleção`}
                onPress={() => toggle(exercise)}
                hitSlop={{ top: 6, bottom: 6 }}
              >
                <Badge variant="outline" className="h-8 gap-1.5 px-3">
                  <Text className="text-xs">{exercise.name}</Text>
                  <Icon name="close" size={12} className="text-muted-foreground" />
                </Badge>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        <Button size="lg" disabled={selected.size === 0} onPress={handleConfirm}>
          <Text>
            {selected.size === 0
              ? "Escolha exercícios"
              : `Adicionar ${selected.size} ${selected.size === 1 ? "exercício" : "exercícios"}`}
          </Text>
        </Button>
      </View>

      <ActionSheet
        open={menuFor !== null}
        title={menuFor?.name ?? ""}
        items={menuFor ? menuItems(menuFor) : []}
        onClose={() => setMenuFor(null)}
      />
    </>
  );
}

// ─── Chips ──────────────────────────────────────────────────────────────────

const CHIP_SCROLL = { paddingHorizontal: 20, paddingVertical: 4, gap: 8, alignItems: "center" } as const;

function ChipRow({
  chip,
  hasRecents,
  groups,
  onChip,
  equipment,
  equipmentOpen,
  onToggleEquipment,
  equipmentOptions,
  onEquipment,
}: {
  chip: PickerChip;
  hasRecents: boolean;
  groups: MuscleGroup[];
  onChip: (chip: PickerChip | "") => void;
  equipment: Exercise["equipment"] | null;
  equipmentOpen: boolean;
  onToggleEquipment: () => void;
  equipmentOptions: Exercise["equipment"][];
  onEquipment: (equipment: Exercise["equipment"] | null) => void;
}) {
  const chips: { value: PickerChip; label: string }[] = [
    ...(hasRecents ? [{ value: "recent" as const, label: "Recentes" }] : []),
    { value: "all", label: "Todos" },
    ...groups.map((g) => ({ value: g as PickerChip, label: muscleGroupLabel(g) })),
  ];
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={CHIP_SCROLL}>
        <ToggleGroup
          type="single"
          value={chip}
          onValueChange={(value) => onChip((value as PickerChip | undefined) ?? "")}
          aria-label="Filtrar por grupo muscular"
          className="gap-2"
        >
          {chips.map((item) => (
            <FilterChip key={item.value} value={item.value} label={item.label} on={chip === item.value} />
          ))}
        </ToggleGroup>
        {equipmentOptions.length > 0 ? (
          <Button
            variant="outline"
            size="none"
            accessibilityState={{ expanded: equipmentOpen }}
            onPress={onToggleEquipment}
            hitSlop={{ top: 4, bottom: 4 }}
            className={cn("h-9 gap-1 rounded-full px-3 shadow-none", equipment && "border-primary bg-accent")}
          >
            <Text className={cn("text-[13px]", equipment && "font-semibold text-primary")}>
              {equipment ? EQUIPMENT_LABELS[equipment] : "Equipamento"}
            </Text>
            <Icon
              name={equipmentOpen ? "chevron-up" : "chevron-down"}
              size={16}
              className={equipment ? "text-primary" : "text-muted-foreground"}
            />
          </Button>
        ) : null}
      </ScrollView>
      {equipmentOpen ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={CHIP_SCROLL}>
          <ToggleGroup
            type="single"
            value={equipment ?? ""}
            onValueChange={(value) => onEquipment((value as Exercise["equipment"] | undefined) || null)}
            aria-label="Filtrar por equipamento"
            className="gap-2"
          >
            {equipmentOptions.map((option) => (
              <FilterChip key={option} value={option} label={EQUIPMENT_LABELS[option]} on={equipment === option} />
            ))}
          </ToggleGroup>
        </ScrollView>
      ) : null}
    </View>
  );
}

function FilterChip({ value, label, on }: { value: string; label: string; on: boolean }) {
  return (
    <ToggleGroupItem
      value={value}
      // The primitive hardcodes role="button"; a single-choice group is a radio group.
      role="radio"
      aria-label={label}
      hitSlop={{ top: 4, bottom: 4 }}
      // flex-none: a chip is as wide as its label, never a share of the row.
      className={cn(
        "h-9 min-h-9 flex-none shrink-0 rounded-full border border-input px-4 shadow-none",
        on && "border-primary bg-accent"
      )}
    >
      <Text numberOfLines={1} className={cn("text-[13px]", on && "font-semibold text-primary")}>
        {label}
      </Text>
    </ToggleGroupItem>
  );
}

// ─── Rows ───────────────────────────────────────────────────────────────────

function PickerRowView({
  row,
  selected,
  alreadyInSession,
  todayISO: today,
  lastUsed,
  inkMute,
  onToggle,
  onToggleExpanded,
  onMenu,
}: {
  row: PickerRow;
  selected: boolean;
  alreadyInSession: boolean;
  todayISO: string;
  lastUsed: Map<number, string>;
  inkMute: string;
  onToggle: (exercise: Exercise) => void;
  onToggleExpanded: (rootId: number) => void;
  onMenu: (exercise: Exercise) => void;
}) {
  if (row.kind === "header") {
    return (
      <Text className="px-5 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {row.label}
      </Text>
    );
  }
  const { exercise, target } = row;
  const meta = alreadyInSession
    ? "já no treino"
    : exerciseMeta(exercise, {
        variationCount: row.variationCount,
        lastUsedISO: lastUsed.get(target.id) ?? lastUsed.get(exercise.id) ?? null,
        todayISO: today,
      });
  const label = `${exercise.name}, ${primaryGroupLabel(exercise)}${
    isDistanceModality(exercise.modality) ? "" : `, ${EQUIPMENT_LABELS[exercise.equipment]}`
  }`;
  return (
    <View
      className={cn("min-h-14 flex-row items-center border-b border-border py-1.5 pr-2", selected && "bg-accent")}
      style={{ paddingLeft: row.indent ? 36 : 20, gap: 12 }}
    >
      <Checkbox
        checked={selected || alreadyInSession}
        disabled={alreadyInSession}
        onCheckedChange={() => onToggle(target)}
        aria-label={label}
        // The default input border is too faint on the card; ink-mute reads at 3:1 in both themes.
        className={cn("size-6 rounded-md", !(selected || alreadyInSession) && "border-ink-mute")}
        hitSlop={8}
      />
      {/* The name is a second way to hit the same control. Screen readers and the keyboard
          use the checkbox; this keeps the whole row tappable without nesting buttons. */}
      <Pressable
        accessibilityRole="none"
        accessible={false}
        focusable={false}
        disabled={alreadyInSession}
        onPress={() => onToggle(target)}
        onLongPress={() => onMenu(exercise)}
        delayLongPress={500}
        className="min-h-11 flex-1 justify-center"
      >
        <Text className={cn("text-[15px]", selected && "font-semibold", alreadyInSession && "text-muted-foreground")}>
          {exercise.name}
        </Text>
        <Text className="mt-0.5 text-xs text-muted-foreground" numberOfLines={1}>
          {meta}
        </Text>
      </Pressable>
      {row.variationCount > 0 ? (
        <Button
          variant="ghost"
          size="none"
          className="h-11 w-11 rounded-full"
          accessibilityLabel={`${row.expanded ? "Ocultar" : "Mostrar"} variações de ${exercise.name}`}
          accessibilityState={{ expanded: row.expanded }}
          onPress={() => onToggleExpanded(exercise.id)}
        >
          <Icon name={row.expanded ? "chevron-down" : "chevron-right"} size={20} color={inkMute} />
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="none"
        className="h-11 w-11 rounded-full"
        accessibilityLabel={`Mais ações para ${exercise.name}`}
        onPress={() => onMenu(exercise)}
      >
        <Icon name="dots-horizontal" size={20} color={inkMute} />
      </Button>
    </View>
  );
}

function ListSkeleton() {
  return (
    <View accessibilityLabel="Carregando exercícios" className="px-5 pt-2" style={{ gap: 12 }}>
      {Array.from({ length: 6 }, (_, i) => (
        <View key={i} className="h-12 rounded-lg bg-muted web:animate-pulse" />
      ))}
    </View>
  );
}

function MessageBlock({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <View className="items-center px-5 py-10" style={{ gap: 16 }}>
      <Text className="text-center text-sm text-muted-foreground">{text}</Text>
      {children}
    </View>
  );
}

// ─── Create / edit forms (the existing screens, moved inside the dialog) ────

function CreateExerciseForm({
  initialName,
  modality,
  exercises,
  onCreate,
  createCustom,
}: {
  initialName: string;
  modality?: Modality;
  exercises: Exercise[];
  onCreate: (exercise: Exercise) => void;
  createCustom: ReturnType<typeof useExercises>["createCustom"];
}) {
  const [name, setName] = useState(initialName);
  const [muscles, setMuscles] = useState<Set<MuscleGroup>>(new Set());
  const [formModality, setFormModality] = useState<Modality>("musculacao");
  const effModality: Modality = modality ?? formModality;
  const tracksMuscles = isStrengthCategory(effModality);
  const canCreate = name.trim().length > 0 && (!tracksMuscles || muscles.size > 0);

  const toggleMuscle = (mg: MuscleGroup) => {
    setMuscles((prev) => {
      const next = new Set(prev);
      if (next.has(mg)) next.delete(mg);
      else next.add(mg);
      return next;
    });
  };

  const handleCreate = () => {
    const nm = name.trim();
    if (!nm || !canCreate) return;
    // Avoid a UNIQUE-name crash: if it already exists, just select it.
    const existing = exercises.find((e) => e.name.toLowerCase() === nm.toLowerCase());
    if (existing) {
      onCreate(existing);
      return;
    }
    const created = createCustom({
      name: nm,
      muscle_groups: tracksMuscles ? Array.from(muscles) : [],
      equipment: isDistanceModality(effModality) ? "bodyweight" : "other",
      type: "compound",
      is_custom: 0, // createExercise forces is_custom = 1
      modality: effModality,
    });
    onCreate(created);
  };

  return (
    <ScrollView className="min-h-0 flex-1 px-5" keyboardShouldPersistTaps="handled">
      <Input placeholder="Nome do exercício" value={name} onChangeText={setName} autoFocus className="mb-4" />

      {!modality && (
        <>
          <Text className="mb-2 text-xs font-bold text-muted-foreground" style={{ letterSpacing: 1 }}>
            MODALIDADE
          </Text>
          {MODALITY_CATEGORIES.map((cat) => (
            <View key={cat.key} className="mb-3">
              <Text className="mb-1.5 text-[10px] font-bold text-muted-foreground" style={{ letterSpacing: 1 }}>
                {cat.label.toUpperCase()}
              </Text>
              <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                {modalitiesOfCategory(cat.key).map((m) => {
                  const on = formModality === m.key;
                  return (
                    <Button
                      key={m.key}
                      variant="outline"
                      size="none"
                      accessibilityState={{ selected: on }}
                      className={cn("h-10 rounded-xl px-3", on && "border-primary bg-accent")}
                      onPress={() => setFormModality(m.key)}
                    >
                      <Text className={cn("text-[13px]", on && "font-semibold text-primary")}>{m.label}</Text>
                    </Button>
                  );
                })}
              </View>
            </View>
          ))}
        </>
      )}

      {tracksMuscles && (
        <>
          <Text className="mb-2 text-xs font-bold text-muted-foreground" style={{ letterSpacing: 1 }}>
            GRUPO MUSCULAR
          </Text>
          <View className="mb-4 flex-row flex-wrap" style={{ gap: 8 }}>
            {MUSCLE_OPTIONS.map((mg) => {
              const on = muscles.has(mg);
              return (
                <Button
                  key={mg}
                  variant="outline"
                  size="none"
                  accessibilityState={{ selected: on }}
                  className={cn("h-9 rounded-full px-3", on && "border-primary bg-accent")}
                  onPress={() => toggleMuscle(mg)}
                >
                  <Text className={cn("text-xs", on && "font-semibold text-primary")}>{MUSCLE_LABELS[mg]}</Text>
                </Button>
              );
            })}
          </View>
        </>
      )}

      <Text className="mb-4 text-xs text-muted-foreground">Modalidade: {modalityLabel(effModality)}</Text>
      <Button size="lg" disabled={!canCreate} onPress={handleCreate} style={{ marginBottom: 20 }}>
        <Text>Criar e selecionar</Text>
      </Button>
    </ScrollView>
  );
}

function EditMusclesForm({
  exercise,
  onSave,
}: {
  exercise: Exercise;
  onSave: (groups: ReturnType<typeof fromMuscleMap>) => void;
}) {
  const [value, setValue] = useState<Map<MuscleGroup, number>>(() => toMuscleMap(exercise.muscle_groups));
  return (
    <ScrollView className="min-h-0 flex-1 px-5" keyboardShouldPersistTaps="handled">
      <Text className="mb-3 text-sm font-medium">{exercise.name}</Text>
      <MuscleGroupEditor value={value} onChange={setValue} />
      <Button
        size="lg"
        disabled={value.size === 0}
        onPress={() => onSave(fromMuscleMap(value))}
        style={{ marginBottom: 20 }}
      >
        <Text>Salvar</Text>
      </Button>
    </ScrollView>
  );
}
