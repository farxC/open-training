import { EQUIPMENT_LABELS, EQUIPMENT_OPTIONS } from "@/data/exerciseMeta";
import { isDistanceModality, modalityLabel } from "@/data/modalities";
import { MUSCLE_OPTIONS, muscleGroupLabel } from "@/data/muscleGroups";
import { daysBetween } from "@/utils/cycle";
import { formatAgo } from "@/utils/recordsGamification";
import { pluralize } from "@/utils/plural";
import type { Equipment, Exercise, MuscleGroup } from "@/types";

/** What the picker's chip row filters by. "recent" and "all" are not groups. */
export type PickerChip = "recent" | "all" | MuscleGroup;

/** Lower case without accents, so "agach" finds "Agachamento" and "peito" finds "Peito". */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * The group an exercise is filed under: the one it emphasises most, the first
 * of those on a tie. This is the same rule `getStrengthRecords` uses, so a
 * bench press tagged chest 1x / triceps 0.5x is a chest exercise, and an
 * exercise seeded with every group at 1x lists under the first one.
 */
export function primaryMuscleGroup(exercise: Exercise): MuscleGroup | null {
  let best: { group: MuscleGroup; factor: number } | null = null;
  for (const g of exercise.muscle_groups) {
    if (!best || g.counting_factor > best.factor) {
      best = { group: g.muscle_group, factor: g.counting_factor };
    }
  }
  return best?.group ?? null;
}

/** The header an exercise lists under: its primary group, or its modality for
 *  endurance exercises, which carry no muscle groups. */
export function primaryGroupLabel(exercise: Exercise): string {
  const group = primaryMuscleGroup(exercise);
  return group ? muscleGroupLabel(group) : modalityLabel(exercise.modality);
}

/** Muscle groups worth a chip: those some listed exercise files under, in app order. */
export function chipGroups(exercises: Exercise[]): MuscleGroup[] {
  const present = new Set<MuscleGroup>();
  for (const e of exercises) {
    const group = primaryMuscleGroup(e);
    if (group) present.add(group);
  }
  const known = MUSCLE_OPTIONS.filter((g) => present.has(g));
  const extra = [...present].filter((g) => !MUSCLE_OPTIONS.includes(g));
  return [...known, ...extra];
}

/** Equipment worth offering, in the app's order, among the listed exercises. */
export function equipmentChoices(exercises: Exercise[]): Equipment[] {
  const present = new Set(exercises.map((e) => e.equipment));
  return EQUIPMENT_OPTIONS.filter((eq) => present.has(eq));
}

/** The exercise a root row toggles: its default variation when it has any. */
export function selectionTarget(root: Exercise, variations: Exercise[]): Exercise {
  if (variations.length === 0) return root;
  return variations.find((v) => v.is_default_variation === 1) ?? variations[0];
}

export interface PickerFilters {
  search: string;
  chip: PickerChip;
  equipment: Equipment | null;
  /** Exercise ids in "most recent first" order. */
  recentIds: number[];
  expandedRootIds: ReadonlySet<number>;
}

export type PickerRow =
  | { kind: "header"; key: string; label: string }
  | {
      kind: "exercise";
      key: string;
      /** The exercise whose name the row shows. */
      exercise: Exercise;
      /** The exercise the checkbox adds (a root with variations adds its default one). */
      target: Exercise;
      variationCount: number;
      expanded: boolean;
      indent: boolean;
    };

/**
 * The rows the picker lists. Each exercise appears once.
 *
 * - With a search term the list is flat and includes variations as rows of
 *   their own, so a variation is findable even when its parent is not.
 * - "Recentes" is flat too, in most-recent-first order.
 * - Otherwise roots are listed, grouped under their primary group when no group
 *   chip narrows the list, and a root with variations offers them expanded
 *   right below it.
 *
 * A group chip and an equipment chip combine with AND, and the search narrows both.
 */
export function buildPickerRows(
  exercises: Exercise[],
  filters: PickerFilters
): { rows: PickerRow[]; count: number } {
  const term = normalizeSearch(filters.search);
  const variationsByParent = new Map<number, Exercise[]>();
  for (const e of exercises) {
    if (e.parent_exercise_id === null) continue;
    const list = variationsByParent.get(e.parent_exercise_id) ?? [];
    list.push(e);
    variationsByParent.set(e.parent_exercise_id, list);
  }

  const passes = (e: Exercise, ignoreChip = false): boolean => {
    if (filters.equipment && e.equipment !== filters.equipment) return false;
    if (!ignoreChip && filters.chip !== "all" && filters.chip !== "recent") {
      if (primaryMuscleGroup(e) !== filters.chip) return false;
    }
    if (term && !normalizeSearch(e.name).includes(term)) return false;
    return true;
  };

  const flat = (list: Exercise[]): PickerRow[] =>
    list.map((e) => ({
      kind: "exercise" as const,
      key: `e-${e.id}`,
      exercise: e,
      target: e,
      variationCount: (variationsByParent.get(e.id) ?? []).length,
      expanded: false,
      indent: false,
    }));

  if (filters.chip === "recent") {
    const byId = new Map(exercises.map((e) => [e.id, e]));
    const list = filters.recentIds
      .map((id) => byId.get(id))
      .filter((e): e is Exercise => !!e && passes(e));
    const rows = flat(list).map((r) => ({ ...r, variationCount: 0 }));
    return { rows, count: rows.length };
  }

  if (term) {
    const list = exercises.filter((e) => passes(e));
    const rows = flat(list).map((r) => ({ ...r, variationCount: 0 }));
    return { rows, count: rows.length };
  }

  const roots = exercises.filter((e) => e.parent_exercise_id === null && passes(e));
  const rows: PickerRow[] = [];
  let lastHeader: string | null = null;
  const sorted =
    filters.chip === "all"
      ? [...roots].sort(
          (a, b) =>
            primaryGroupOrder(a) - primaryGroupOrder(b) || a.name.localeCompare(b.name, "pt-BR")
        )
      : roots;
  for (const root of sorted) {
    if (filters.chip === "all") {
      const label = primaryGroupLabel(root);
      if (label !== lastHeader) {
        rows.push({ kind: "header", key: `h-${label}`, label });
        lastHeader = label;
      }
    }
    const variations = variationsByParent.get(root.id) ?? [];
    const expanded = variations.length > 0 && filters.expandedRootIds.has(root.id);
    rows.push({
      kind: "exercise",
      key: `e-${root.id}`,
      exercise: root,
      target: selectionTarget(root, variations),
      variationCount: variations.length,
      expanded,
      indent: false,
    });
    if (expanded) {
      for (const member of [root, ...variations]) {
        rows.push({
          kind: "exercise",
          key: `v-${root.id}-${member.id}`,
          exercise: member,
          target: member,
          variationCount: 0,
          expanded: false,
          indent: true,
        });
      }
    }
  }
  return { rows, count: roots.length };
}

/** App order of the primary group; endurance exercises (no group) go last. */
function primaryGroupOrder(e: Exercise): number {
  const group = primaryMuscleGroup(e);
  if (!group) return 1000;
  const index = MUSCLE_OPTIONS.indexOf(group);
  return index === -1 ? 999 : index;
}

/** "Peito · Barra · 2 variações · há 5 dias". Last use only exists once it was used. */
export function exerciseMeta(
  exercise: Exercise,
  options: { variationCount?: number; lastUsedISO?: string | null; todayISO: string }
): string {
  const parts: string[] = [primaryGroupLabel(exercise)];
  if (!isDistanceModality(exercise.modality)) parts.push(EQUIPMENT_LABELS[exercise.equipment]);
  if (options.variationCount) parts.push(pluralize(options.variationCount, "variação", "variações"));
  if (options.lastUsedISO) {
    parts.push(formatAgo(Math.max(0, daysBetween(options.lastUsedISO, options.todayISO))));
  }
  return parts.join(" · ");
}

/** "Criar “termo”" is offered only for a search that found nothing: with results, the exercise exists. */
export function showCreateOption(term: string, resultCount: number): boolean {
  return term.trim().length > 0 && resultCount === 0;
}

/** "1 resultado" / "2 resultados". */
export function resultsLabel(count: number): string {
  return pluralize(count, "resultado", "resultados");
}
