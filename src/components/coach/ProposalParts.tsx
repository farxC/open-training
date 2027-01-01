import { useState } from "react";
import { ScrollView, Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { ActionButton } from "@/components/ui/ActionButton";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { SectionLabel } from "@/components/coach/CoachUi";
import {
  HOW_TO_PREVIEW,
  identityLine,
  MARK_SPOKEN,
  MARK_SYMBOL,
  muscleLine,
  targetChanges,
  formatTarget,
  unitHeading,
  type SplitComparison,
} from "@/coach/proposalView";
import type { NewExerciseSpec, ProposalTarget } from "@/coach/proposalTypes";
import type { CurrentSplitView } from "@/coach/proposalView";
import type { SwapBefore } from "@/coach/proposalData";
import { useTheme } from "@/theme";

/** "NOVO" badge (brand-100 / brand-600). */
export function NewBadge() {
  const { colors } = useTheme();
  return (
    <View
      accessibilityLabel="exercício novo"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        backgroundColor: colors["brand-100"],
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 3,
      }}
    >
      <MaterialCommunityIcons name="star-four-points-outline" size={12} color={colors["brand-600"]} />
      <Text className="font-sans" style={{ fontSize: 11, fontWeight: "700", color: colors["brand-600"] }}>
        NOVO
      </Text>
    </View>
  );
}

function HowTo({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > HOW_TO_PREVIEW;
  const shown = open || !long ? text : `${text.slice(0, HOW_TO_PREVIEW).trimEnd()}…`;
  return (
    <View>
      <Text className="font-sans text-ink-soft" style={{ fontSize: 13, lineHeight: 18 }}>
        {`Como fazer: ${shown}`}
      </Text>
      {long && (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={open ? "Ler menos" : "Ler mais"}
          onPress={() => setOpen((v) => !v)}
          style={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-end" }}
        >
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "600" }}>
            {open ? "Ler menos" : "Ler mais"}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

/** Card of an exercise the proposal creates (S8.1). */
export function NewExerciseCard({
  spec,
  target,
  heading = "DEPOIS",
  showNote = true,
}: {
  spec: NewExerciseSpec;
  /** Already formatted ("3 × 10–12 · ~2 na reserva"). */
  target: string;
  heading?: string;
  showNote?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors["surface-card"],
        borderColor: colors["brand-500"],
        borderWidth: 1.5,
        borderRadius: 16,
        padding: 14,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <SectionLabel>{heading}</SectionLabel>
        <NewBadge />
      </View>
      <Text className="font-sans text-ink font-semibold" style={{ fontSize: 16 }}>
        {spec.name}
      </Text>
      <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>{muscleLine(spec)}</Text>
      <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>{identityLine(spec)}</Text>
      {!!spec.howTo && <HowTo text={spec.howTo} />}
      <Text className="font-data text-ink" style={{ fontSize: 14 }}>{target}</Text>
      {showNote && (
        <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
          Será criado como exercício personalizado no seu catálogo.
        </Text>
      )}
    </View>
  );
}

/** A target line where the parts that changed are bold and read out as changes. */
function ChangedTarget({ text, bold, spoken }: { text: string; bold: boolean; spoken?: string[] }) {
  return (
    <Text
      accessibilityLabel={spoken && spoken.length ? `${text}; ${spoken.join("; ")}` : text}
      className="font-data text-ink"
      style={{ fontSize: 14, fontWeight: bold ? "700" : "400" }}
    >
      {text}
    </Text>
  );
}

/** Before / after of a swap: stacked on mobile (with ↓), side by side on ≥960 (with →). */
export function SwapCards({
  before,
  afterName,
  afterTarget,
  afterNew,
  desktop,
}: {
  before: SwapBefore;
  afterName: string;
  afterTarget: ProposalTarget;
  afterNew: NewExerciseSpec | null;
  desktop: boolean;
}) {
  const { colors } = useTheme();
  const changes = targetChanges(before.row, afterTarget);
  const anyChange = changes.sets || changes.reps || changes.weight;
  const beforeCard = (
    <View
      accessibilityLabel={`Antes: ${before.exerciseName}${before.target ? `, ${before.target}` : ""}`}
      style={{ flex: desktop ? 1 : undefined, backgroundColor: colors["surface-raised"], borderRadius: 16, padding: 14, gap: 6, borderWidth: 1, borderColor: colors["surface-border"] }}
    >
      <SectionLabel>ANTES</SectionLabel>
      <Text className="font-sans text-ink font-semibold" style={{ fontSize: 16 }}>{before.exerciseName}</Text>
      {before.target ? <ChangedTarget text={before.target} bold={false} /> : null}
    </View>
  );
  const afterCard = afterNew ? (
    <View style={{ flex: desktop ? 1 : undefined }}>
      <NewExerciseCard spec={afterNew} target={formatTarget(afterTarget)} />
    </View>
  ) : (
    <View
      style={{ flex: desktop ? 1 : undefined, backgroundColor: colors["surface-card"], borderColor: colors["brand-500"], borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 6 }}
    >
      <SectionLabel>DEPOIS</SectionLabel>
      <Text className="font-sans text-ink font-semibold" style={{ fontSize: 16 }}>{afterName}</Text>
      <ChangedTarget text={formatTarget(afterTarget)} bold={anyChange} spoken={changes.spoken} />
    </View>
  );
  const arrow = (
    <View importantForAccessibility="no" accessibilityElementsHidden style={{ alignItems: "center", justifyContent: "center", paddingVertical: desktop ? 0 : 4, paddingHorizontal: desktop ? 8 : 0 }}>
      <MaterialCommunityIcons name={desktop ? "arrow-right" : "arrow-down"} size={22} color={colors["ink-mute"]} />
    </View>
  );
  return (
    <View style={{ flexDirection: desktop ? "row" : "column", alignItems: desktop ? "stretch" : undefined }}>
      {beforeCard}
      {arrow}
      {afterCard}
    </View>
  );
}

function Chevron() {
  const { colors } = useTheme();
  return <MaterialCommunityIcons name="chevron-right" size={18} color={colors["ink-mute"]} />;
}

function MarkText({ mark }: { mark: "kept" | "added" | "new" }) {
  const { colors } = useTheme();
  const color = mark === "added" ? colors["accent-green"] : colors["ink-soft"];
  return (
    <Text accessibilityLabel={MARK_SPOKEN[mark]} className="font-data" style={{ width: 18, fontSize: 14, fontWeight: "700", color }}>
      {MARK_SYMBOL[mark]}
    </Text>
  );
}

/** The "Depois" column of a split: units with = / + / ★ marks. Tapping a new exercise opens its card. */
export function SplitAfterList({
  comparison,
  mode,
  onOpenNew,
}: {
  comparison: SplitComparison;
  mode: "weekly" | "cyclic";
  onOpenNew: (spec: NewExerciseSpec, target: string, name: string) => void;
}) {
  return (
    <View style={{ gap: 14 }}>
      {comparison.units.map((u) => (
        <View key={u.ordinal} style={{ gap: 4 }}>
          <SectionLabel>{unitHeading(mode, u)}</SectionLabel>
          {u.exercises.map((e, i) => {
            const row = (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 }}>
                <MarkText mark={e.mark} />
                <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <Text className="font-sans text-ink" style={{ fontSize: 14 }}>{e.name}</Text>
                  {e.isNew && <NewBadge />}
                </View>
                <Text className="font-data text-ink-soft" style={{ fontSize: 13 }}>{e.target}</Text>
                {e.isNew && <Chevron />}
              </View>
            );
            if (!e.isNew || !e.spec) return <View key={i}>{row}</View>;
            return (
              <TouchableOpacity
                key={i}
                accessibilityRole="button"
                accessibilityLabel={`${e.name}, novo, ${e.target}. Ver exercício novo`}
                onPress={() => onOpenNew(e.spec!, e.target, e.name)}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                {row}
              </TouchableOpacity>
            );
          })}
        </View>
      ))}
      {comparison.leaving.length > 0 && (
        <View style={{ gap: 4 }}>
          <SectionLabel>SAEM DA ROTINA</SectionLabel>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 14, lineHeight: 20 }}>
            {comparison.leaving.map((n) => `− ${n}`).join(" · ")}
          </Text>
        </View>
      )}
    </View>
  );
}

/** The "Antes" column: the split as it was (or is, until the proposal is applied). */
export function SplitBeforeList({ current, mode }: { current: CurrentSplitView; mode: "weekly" | "cyclic" }) {
  return (
    <View style={{ gap: 14 }}>
      {current.units.map((u) => (
        <View key={u.ordinal} style={{ gap: 4 }}>
          <SectionLabel>{unitHeading(mode, u)}</SectionLabel>
          {u.exercises.map((e, i) => (
            <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 }}>
              <Text className="font-sans text-ink flex-1" style={{ fontSize: 14 }}>{e.name}</Text>
              <Text className="font-data text-ink-soft" style={{ fontSize: 13 }}>{e.target}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** "Depois | Antes" switch of the mobile split comparison. */
export function BeforeAfterSwitch({ value, onChange }: { value: "after" | "before"; onChange: (v: "after" | "before") => void }) {
  const { colors } = useTheme();
  const opt = (v: "after" | "before", label: string) => (
    <TouchableOpacity
      accessibilityRole="radio"
      accessibilityState={{ checked: value === v }}
      accessibilityLabel={label}
      onPress={() => onChange(v)}
      style={{
        flex: 1,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 10,
        backgroundColor: value === v ? colors["brand-500"] : "transparent",
      }}
    >
      <Text className="font-sans" style={{ fontSize: 13, fontWeight: "700", color: value === v ? colors["brand-ink"] : colors["ink-soft"] }}>
        {label}
      </Text>
    </TouchableOpacity>
  );
  return (
    <View
      accessibilityRole="radiogroup"
      style={{ flexDirection: "row", backgroundColor: colors["surface-tint"], borderRadius: 12, padding: 3 }}
    >
      {opt("after", "Depois")}
      {opt("before", "Antes")}
    </View>
  );
}

/** Sheet with the card of a new exercise (from the split list). */
export function NewExerciseSheet({
  item,
  onClose,
}: {
  item: { spec: NewExerciseSpec; target: string } | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <SheetDialogContent desktopMaxWidth={480} aria-describedby={undefined}>
        <View style={{ paddingHorizontal: 24, paddingTop: 20 }}>
          <DialogTitle className="font-display text-[22px] leading-7 tracking-tight">Exercício novo</DialogTitle>
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ padding: 24, gap: 14 }}>
          {item && <NewExerciseCard spec={item.spec} target={item.target} heading="EXERCÍCIO" />}
          <ActionButton variant="secondary" label="Fechar" onPress={onClose} />
        </ScrollView>
      </SheetDialogContent>
    </Dialog>
  );
}
