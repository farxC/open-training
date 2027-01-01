import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { useDialogLayout } from "@/components/ui/dialogLayout";
import { Input } from "@/components/ui/input";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { FilterChip } from "@/components/ui/ActionButton";
import {
  clampCheckinText,
  NOTES_MAX,
  PAIN_OTHER,
  PAIN_TEXT_MAX,
  rpeAnchor,
  WELLNESS_ITEMS,
} from "@/api/checkinScales";
import { EMPTY_CHECKIN, isCheckinEmpty, type SessionCheckin } from "@/db/queries";
import { MUSCLE_LABELS, MUSCLE_OPTIONS } from "@/data/muscleGroups";
import { useReduceMotion } from "@/hooks/useReduceMotion";
import { useTheme } from "@/theme";

interface Props {
  visible: boolean;
  /** Answers already saved (editing later); null starts empty: no pre-fill from past sessions. */
  initial: SessionCheckin | null;
  /** Called once per opening, for Save, Skip, Back, Escape and the scrim alike. */
  onDone: (answers: SessionCheckin | null) => void;
}

const HINT_SKIP = "Pular e Concluir sem check-in fazem a mesma coisa";

/** Web-only keyboard handling: the props only exist on react-native-web. */
function webProps(props: object): object {
  return Platform.OS === "web" ? props : {};
}

function Chip({
  value,
  selected,
  label,
  onPress,
  tabStop,
  scale,
}: {
  value: number;
  selected: boolean;
  label: string;
  onPress: () => void;
  tabStop: boolean;
  scale: boolean;
}) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      onPress={onPress}
      activeOpacity={0.8}
      {...webProps({ tabIndex: tabStop ? 0 : -1, "data-chip": String(value) })}
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: selected ? colors["brand-500"] : colors["ink-mute"],
        backgroundColor: selected ? colors["brand-500"] : colors["surface-card"],
        transform: [{ scale: selected && scale ? 1.06 : 1 }],
      }}
    >
      <Text className="font-data" style={{ fontSize: 15, color: selected ? colors["brand-ink"] : colors["ink"] }}>
        {value}
      </Text>
    </TouchableOpacity>
  );
}

function ScaleRow({
  label,
  context,
  min,
  max,
  value,
  anchorOf,
  onChange,
  wrapEvery,
  compactAnchor,
}: {
  label: string;
  context: string;
  min: number;
  max: number;
  value: number | null;
  anchorOf: (n: number) => string;
  onChange: (n: number | null) => void;
  wrapEvery?: number;
  compactAnchor?: boolean;
}) {
  const reduce = useReduceMotion();
  const values = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  const set = (n: number) => onChange(n === value ? null : n);
  const move = (dir: number) => {
    const next = value == null ? (dir > 0 ? min : max) : Math.min(max, Math.max(min, value + dir));
    onChange(next);
  };
  const rows: number[][] = [];
  const size = wrapEvery ?? values.length;
  for (let i = 0; i < values.length; i += size) rows.push(values.slice(i, i + size));

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={`${label}, ${context}`}
      {...webProps({
        role: "radiogroup",
        onKeyDown: (e: { key: string; preventDefault: () => void }) => {
          if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            e.preventDefault();
            move(-1);
          }
        },
      })}
      style={{ gap: 6 }}
    >
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
        <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14 }}>
          {label}
        </Text>
        <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
          {context}
        </Text>
      </View>
      <View style={{ flexDirection: compactAnchor ? "column" : "row", alignItems: compactAnchor ? "flex-start" : "center", gap: 8, flexWrap: "wrap" }}>
        <View style={{ gap: 6 }}>
          {rows.map((row) => (
            <View key={row[0]} style={{ flexDirection: "row", gap: 6 }}>
              {row.map((n) => (
                <Chip
                  key={n}
                  value={n}
                  selected={value === n}
                  label={`${n}, ${anchorOf(n)}`}
                  onPress={() => set(n)}
                  tabStop={value === n || (value == null && n === min)}
                  scale={!reduce}
                />
              ))}
            </View>
          ))}
        </View>
        <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }} accessibilityLiveRegion="polite">
          {value == null ? "—" : compactAnchor ? anchorOf(value) : `${value} · ${anchorOf(value)}`}
        </Text>
      </View>
    </View>
  );
}

/**
 * S3 · "Como foi?": the optional check-in after a strength session. The session
 * is already saved when this opens, so every way out is "Pular": it saves only
 * what was answered. Every item is optional and nothing is pre-filled.
 */
export function CheckinSheet({ visible, initial, onDone }: Props) {
  const { colors } = useTheme();
  const layout = useDialogLayout();
  const insets = useSafeAreaInsets();
  const width = useWindowDimensions().width;
  const [answers, setAnswers] = useState<SessionCheckin>(initial ?? EMPTY_CHECKIN);
  const [pain, setPain] = useState<boolean | null>(initial?.pain_region ? true : null);
  const [notesOpen, setNotesOpen] = useState(!!initial?.notes);
  const doneRef = useRef(false);
  const effortRef = useRef<View>(null);

  // Web: the dialog would land on "Pular", the first tab stop. Start on the first
  // scale instead (its roving chip), so a keyboard can answer straight away.
  const handleOpenAutoFocus = useCallback((event: Event) => {
    const root = effortRef.current as unknown as HTMLElement | null;
    const chip = root?.querySelector?.<HTMLElement>('[data-chip][tabindex="0"]');
    if (!chip) return;
    event.preventDefault();
    chip.focus();
  }, []);

  useEffect(() => {
    if (visible) {
      doneRef.current = false;
      setAnswers(initial ?? EMPTY_CHECKIN);
      setPain(initial?.pain_region ? true : null);
      setNotesOpen(!!initial?.notes);
    }
  }, [visible, initial]);

  const cleaned = clampCheckinText({
    ...answers,
    pain_region: pain ? answers.pain_region : null,
    pain_text: pain ? answers.pain_text : null,
  });

  // Skip, Back, Escape, the scrim and Save all end here; only answered items are kept.
  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(isCheckinEmpty(cleaned) ? null : cleaned);
  };

  const answered = !isCheckinEmpty(cleaned);
  const set = (patch: Partial<SessionCheckin>) => setAnswers((a) => ({ ...a, ...patch }));
  const narrow = width < 480;

  return (
    <Dialog open={visible} onOpenChange={(open) => !open && finish()}>
      <SheetDialogContent
        desktopMaxWidth={520}
        aria-describedby={undefined}
        {...(Platform.OS === "web" ? { onOpenAutoFocus: handleOpenAutoFocus } : {})}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", paddingHorizontal: 24, paddingTop: 20, gap: 8 }}>
          <View style={{ flex: 1 }}>
            <DialogTitle className="font-display text-[22px] leading-7 tracking-tight">Como foi?</DialogTitle>
            <Text className="font-sans text-ink-mute" style={{ fontSize: 13, marginTop: 2 }}>
              Check-in, opcional. Leva uns 10 segundos e ajuda o Coach a ler a sessão.
            </Text>
          </View>
          <Button variant="ghost" size="none" className="min-h-11 px-3" accessibilityHint={HINT_SKIP} onPress={() => finish()}>
            <Text>Pular</Text>
          </Button>
        </View>

        <ScrollView
          style={{ flexGrow: 0 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 16, gap: 18 }}
        >
          <View ref={effortRef}>
            <Text className="font-sans text-ink-mute" style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2, marginBottom: 6 }}>
              ESFORÇO DO TREINO
            </Text>
            <ScaleRow
              label="Esforço do treino"
              context="pensando no treino inteiro, não só na última série"
              min={1}
              max={10}
              value={answers.session_rpe}
              anchorOf={rpeAnchor}
              onChange={(n) => set({ session_rpe: n })}
              wrapEvery={narrow ? 5 : 10}
              compactAnchor={narrow}
            />
          </View>

          <View style={{ gap: 12 }}>
            <View>
              <Text className="font-sans text-ink-mute" style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2 }}>
                COMO VOCÊ CHEGOU PARA ESTE TREINO?
              </Text>
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 2 }}>
                1 = pior · 5 = melhor
              </Text>
            </View>
            {WELLNESS_ITEMS.map((item) => (
              <ScaleRow
                key={item.field}
                label={item.label}
                context={item.context}
                min={1}
                max={5}
                value={answers[item.field]}
                anchorOf={(n) => item.anchors[n - 1]}
                onChange={(n) => set({ [item.field]: n } as Partial<SessionCheckin>)}
                compactAnchor={narrow}
              />
            ))}
          </View>

          <View style={{ gap: 8 }}>
            <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14 }}>
              Dor ou lesão?
            </Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Dor ou lesão" style={{ flexDirection: "row", gap: 8 }}>
              <FilterChip radio label="Não" active={pain === false} onPress={() => setPain(pain === false ? null : false)} />
              <FilterChip radio label="Sim" active={pain === true} onPress={() => setPain(pain === true ? null : true)} />
            </View>
            {pain === true && (
              <View style={{ gap: 8 }}>
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                  Onde
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {MUSCLE_OPTIONS.map((mg) => (
                    <FilterChip
                      key={mg}
                      label={MUSCLE_LABELS[mg]}
                      active={answers.pain_region === mg}
                      onPress={() => set({ pain_region: answers.pain_region === mg ? null : mg })}
                    />
                  ))}
                  <FilterChip
                    label="Articulação/outra"
                    active={answers.pain_region === PAIN_OTHER}
                    onPress={() => set({ pain_region: answers.pain_region === PAIN_OTHER ? null : PAIN_OTHER })}
                  />
                </View>
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                  Conte em poucas palavras
                </Text>
                <Input
                  value={answers.pain_text ?? ""}
                  onChangeText={(t) => set({ pain_text: t.slice(0, PAIN_TEXT_MAX) })}
                  maxLength={PAIN_TEXT_MAX}
                  multiline
                  accessibilityLabel="Conte em poucas palavras"
                />
                <Text className="font-sans text-ink-mute" style={{ fontSize: 12, textAlign: "right" }}>
                  {(answers.pain_text ?? "").length}/{PAIN_TEXT_MAX}
                </Text>
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                  O Coach não vai sugerir carga para essa região. Se a dor continuar, procure um profissional.
                </Text>
              </View>
            )}
          </View>

          {notesOpen ? (
            <View style={{ gap: 6 }}>
              <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
                Observação
              </Text>
              <Input
                value={answers.notes ?? ""}
                onChangeText={(t) => set({ notes: t.slice(0, NOTES_MAX) })}
                maxLength={NOTES_MAX}
                multiline
                accessibilityLabel="Observação"
              />
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12, textAlign: "right" }}>
                {(answers.notes ?? "").length}/{NOTES_MAX}
              </Text>
            </View>
          ) : (
            <TouchableOpacity accessibilityRole="button" onPress={() => setNotesOpen(true)} style={{ minHeight: 44, justifyContent: "center" }}>
              <Text className="font-sans" style={{ color: colors["brand-500"], fontSize: 14, fontWeight: "600" }}>
                + Adicionar observação
              </Text>
            </TouchableOpacity>
          )}
        </ScrollView>

        <View style={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 16 + (layout.desktop ? 0 : insets.bottom) }}>
          <Button
            accessibilityHint={answered ? undefined : HINT_SKIP}
            onPress={() => finish()}
            className="h-12 w-full"
          >
            <Text>{answered ? "Salvar check-in" : "Concluir sem check-in"}</Text>
          </Button>
        </View>
      </SheetDialogContent>
    </Dialog>
  );
}
