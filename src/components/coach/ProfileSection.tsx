import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { ActionButton, FilterChip } from "@/components/ui/ActionButton";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import type { CoachSettings } from "@/api/types";
import { useTheme } from "@/theme";
import { CARD, FieldLabel } from "./CoachUi";

const GOALS: { value: NonNullable<CoachSettings["goal"]>; label: string }[] = [
  { value: "hipertrofia", label: "Hipertrofia" },
  { value: "forca", label: "Força" },
  { value: "manutencao", label: "Manutenção" },
];

interface Draft {
  goal: CoachSettings["goal"];
  days: string;
  minutes: string;
  limitations: string;
  birthYear: string;
  start: string;
}

function toDraft(s: CoachSettings): Draft {
  return {
    goal: s.goal,
    days: s.daysPerWeek?.toString() ?? "",
    minutes: s.sessionMinutes?.toString() ?? "",
    limitations: s.limitations ?? "",
    birthYear: s.birthYear?.toString() ?? "",
    start: s.trainingStartDate ?? "",
  };
}

function intOrNull(raw: string): number | null {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

/** Returns the field → message map; an empty map means the draft is valid. */
export function validateDraft(d: Draft, year = new Date().getFullYear()): Record<string, string> {
  const errors: Record<string, string> = {};
  const days = d.days.trim() ? intOrNull(d.days) : null;
  if (d.days.trim() && (days === null || days < 1 || days > 7)) errors.days = "Use de 1 a 7 dias.";
  const minutes = d.minutes.trim() ? intOrNull(d.minutes) : null;
  if (d.minutes.trim() && (minutes === null || minutes < 15 || minutes > 240)) errors.minutes = "Use de 15 a 240 minutos.";
  const by = d.birthYear.trim() ? intOrNull(d.birthYear) : null;
  if (d.birthYear.trim() && (by === null || by < 1930 || by > year - 12)) errors.birthYear = `Use um ano entre 1930 e ${year - 12}.`;
  if (d.limitations.length > 500) errors.limitations = "No máximo 500 caracteres.";
  if (d.start.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(d.start.trim())) errors.start = "Use o formato AAAA-MM-DD.";
  return errors;
}

/** S2.4 · "Você e objetivo": optional data the Coach uses for context. Save bar only when dirty. */
export function ProfileSection({ settings, onSaved }: { settings: CoachSettings; onSaved: (s: CoachSettings) => void }) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);

  useEffect(() => setDraft(toDraft(settings)), [settings]);

  const base = toDraft(settings);
  const dirty = (Object.keys(base) as (keyof Draft)[]).some((k) => base[k] !== draft[k]);
  const errors = validateDraft(draft);
  const invalid = Object.keys(errors).length > 0;
  const set = (patch: Partial<Draft>) => {
    setSavedNote(false);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const save = async () => {
    if (invalid) return;
    setSaving(true);
    setError(null);
    try {
      const next = await coach.putSettings({
        goal: draft.goal,
        daysPerWeek: draft.days.trim() ? intOrNull(draft.days) : null,
        sessionMinutes: draft.minutes.trim() ? intOrNull(draft.minutes) : null,
        limitations: draft.limitations.trim() || null,
        birthYear: draft.birthYear.trim() ? intOrNull(draft.birthYear) : null,
        trainingStartDate: draft.start.trim() || null,
      });
      onSaved(next);
      setSavedNote(true);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "network" ? "Sem conexão com a API. Tente de novo." : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  };

  const fieldError = (k: string) =>
    errors[k] ? (
      <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 12, marginTop: 4 }}>
        {errors[k]}
      </Text>
    ) : null;

  return (
    <View style={{ marginBottom: 24 }}>
      <FieldLabel>VOCÊ E OBJETIVO</FieldLabel>
      <View className={CARD} style={{ gap: 12 }}>
        <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
          Tudo opcional. O Coach usa isso só para dar contexto às análises.
        </Text>
        <View>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 6 }}>Objetivo</Text>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            {GOALS.map((g) => (
              <FilterChip key={g.value} label={g.label} active={draft.goal === g.value} onPress={() => set({ goal: draft.goal === g.value ? null : g.value })} />
            ))}
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 6 }}>Dias por semana</Text>
            <Input value={draft.days} onChangeText={(v) => set({ days: v.replace(/\D/g, "").slice(0, 1) })} keyboardType="number-pad" accessibilityLabel="Dias por semana" />
            {fieldError("days")}
          </View>
          <View style={{ flex: 1 }}>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 6 }}>Minutos por treino</Text>
            <Input value={draft.minutes} onChangeText={(v) => set({ minutes: v.replace(/\D/g, "").slice(0, 3) })} keyboardType="number-pad" accessibilityLabel="Minutos por treino" />
            {fieldError("minutes")}
          </View>
        </View>
        <View>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 6 }}>Limitações ou lesões</Text>
          <Input value={draft.limitations} onChangeText={(v) => set({ limitations: v })} multiline maxLength={600} accessibilityLabel="Limitações ou lesões" />
          {fieldError("limitations")}
        </View>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 6 }}>Ano de nascimento</Text>
            <Input value={draft.birthYear} onChangeText={(v) => set({ birthYear: v.replace(/\D/g, "").slice(0, 4) })} keyboardType="number-pad" accessibilityLabel="Ano de nascimento" />
            {fieldError("birthYear")}
          </View>
          <View style={{ flex: 1 }}>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13, marginBottom: 6 }}>Treina desde</Text>
            <Input value={draft.start} onChangeText={(v) => set({ start: v })} placeholder="AAAA-MM-DD" autoCapitalize="none" accessibilityLabel="Treina desde" />
            {fieldError("start")}
          </View>
        </View>
        {error && (
          <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 13 }}>
            {error}
          </Text>
        )}
        {savedNote && !dirty && (
          <Text accessibilityLiveRegion="polite" className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
            Salvo
          </Text>
        )}
        {dirty && (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <ActionButton label={saving ? "Salvando…" : "Salvar"} onPress={() => void save()} disabled={saving || invalid} />
            <ActionButton variant="secondary" label="Descartar" onPress={() => setDraft(toDraft(settings))} disabled={saving} />
          </View>
        )}
      </View>
    </View>
  );
}
