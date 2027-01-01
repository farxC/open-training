import { isDistanceModality, modalityLabel } from "@/data/modalities";
import { groupsTitle } from "@/utils/newSession";
import type { Modality } from "@/types";

export interface SessionNameInput {
  /** The name the user gave in "Nome e fotos", if any. */
  name: string | null | undefined;
  modality: Modality;
  /** Label of the split day (`unit.label`) when the session belongs to one. */
  unitLabel: string | null | undefined;
  /** Primary muscle group labels of the session's exercises, in the order they entered. */
  groupLabels: string[];
}

const clean = (value: string | null | undefined): string => (value ?? "").trim();

/**
 * The one name every screen shows for a session (Registro, folha, Concluir,
 * Histórico, detalhe, Hoje): the name the user gave, else the split day, else
 * for a free strength workout its muscle groups ("Peito & Tríceps"), else the
 * modality ("Corrida"). No screen builds a name on its own.
 */
export function sessionDisplayName({ name, modality, unitLabel, groupLabels }: SessionNameInput): string {
  const given = clean(name);
  if (given) return given;
  const unit = clean(unitLabel);
  if (unit) return unit;
  if (!isDistanceModality(modality)) {
    const groups = groupsTitle(groupLabels);
    if (groups) return groups;
  }
  return modalityLabel(modality);
}

export interface SessionContextInput extends SessionNameInput {
  /** Name of the split (`split.name`) when the session belongs to one. */
  splitName: string | null | undefined;
}

/**
 * The line under the title: the modality (left out when the title already is
 * it), then the split, or "treino livre". It never repeats the title.
 * "Musculação · ABC", "Musculação · treino livre", "Treino livre".
 */
export function sessionContextLine(input: SessionContextInput): string {
  const title = sessionDisplayName(input);
  const modality = modalityLabel(input.modality);
  const split = clean(input.splitName);
  const parts = [modality === title ? null : modality, split || "treino livre"].filter(
    (part): part is string => part != null,
  );
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}
