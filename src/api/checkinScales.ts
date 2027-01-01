import type { SessionCheckin } from "../db/queries";

// Scales of the post-session check-in (SPEC S3). The number is data, not a
// grade: nothing here maps a value to "good" or "bad" colours.

export interface ScaleItem {
  field: "sleep" | "readiness" | "soreness" | "stress";
  label: string;
  context: string;
  anchors: [string, string, string, string, string];
}

export const WELLNESS_ITEMS: ScaleItem[] = [
  { field: "sleep", label: "Sono", context: "última noite", anchors: ["Muito ruim", "Ruim", "Normal", "Bom", "Ótimo"] },
  { field: "readiness", label: "Disposição", context: "ao chegar", anchors: ["Exausto", "Cansado", "Normal", "Disposto", "Muito disposto"] },
  { field: "soreness", label: "Dor muscular", context: "antes do treino", anchors: ["Muito dolorido", "Dolorido", "Normal", "Pouca dor", "Sem dor"] },
  { field: "stress", label: "Estresse do dia", context: "fora do treino", anchors: ["Muito estressado", "Estressado", "Normal", "Tranquilo", "Muito tranquilo"] },
];

/** "7 · Difícil" anchor of the session effort (1–10). */
export function rpeAnchor(n: number): string {
  if (n <= 2) return "Muito leve";
  if (n <= 4) return "Leve";
  if (n <= 6) return "Moderado";
  if (n <= 8) return "Difícil";
  if (n === 9) return "Quase máximo";
  return "Máximo";
}

export const PAIN_TEXT_MAX = 280;
export const NOTES_MAX = 500;
/** Free-form region for pain that is not a muscle group. */
export const PAIN_OTHER = "outra";

/** Clamps free text to the server's limits (the field also enforces them). */
export function clampCheckinText(c: SessionCheckin): SessionCheckin {
  return {
    ...c,
    pain_text: c.pain_region ? (c.pain_text ?? "").slice(0, PAIN_TEXT_MAX) || null : null,
    notes: (c.notes ?? "").slice(0, NOTES_MAX) || null,
  };
}

/** One line of the answers, for the session card: "esforço 8 · sono 2 · …". */
export function checkinSummary(c: SessionCheckin | null): string {
  if (!c) return "";
  const parts: string[] = [];
  if (c.session_rpe != null) parts.push(`esforço ${c.session_rpe}`);
  if (c.sleep != null) parts.push(`sono ${c.sleep}`);
  if (c.readiness != null) parts.push(`disposição ${c.readiness}`);
  if (c.soreness != null) parts.push(`dor muscular ${c.soreness}`);
  if (c.stress != null) parts.push(`estresse ${c.stress}`);
  if (c.pain_region) parts.push("dor ou lesão");
  return parts.join(" · ");
}
