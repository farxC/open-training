import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatClock, parseClock } from "@/data/modalities";
import { useDialogLayout } from "@/components/ui/dialogLayout";
import { useTheme } from "@/theme";
import { readFinishDuration } from "@/utils/sessionDuration";

interface SessionFinishModalProps {
  visible: boolean;
  initialDurationSec: number;
  onCancel: () => void;
  onConfirm: (durationSeconds: number) => void;
}

export function SessionFinishModal({
  visible,
  initialDurationSec,
  onCancel,
  onConfirm,
}: SessionFinishModalProps) {
  const { colors } = useTheme();
  const layout = useDialogLayout();
  const [durationText, setDurationText] = useState(formatClock(initialDurationSec));
  // A save with no duration needs a second tap, after the warning is on screen.
  const [warned, setWarned] = useState(false);

  useEffect(() => {
    if (visible) {
      setDurationText(formatClock(initialDurationSec));
      setWarned(false);
    }
  }, [visible, initialDurationSec]);

  const { seconds, empty } = readFinishDuration(durationText, parseClock);

  const handleConfirm = () => {
    if (empty && !warned) {
      setWarned(true);
      return;
    }
    onConfirm(seconds);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[layout.overlay, { backgroundColor: layout.desktop ? undefined : colors.scrim }]}
      >
        {layout.desktop && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar"
            onPress={onCancel}
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              right: 0,
              left: layout.leftInset,
              backgroundColor: colors.scrim,
            }}
          />
        )}
        {!layout.desktop && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar"
            onPress={onCancel}
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
          />
        )}

        <View
          accessibilityViewIsModal
          style={[
            { backgroundColor: colors["surface"] },
            layout.panel,
            layout.desktop && { maxWidth: 480 },
          ]}
        >
          <SafeAreaView edges={["bottom"]}>
            <View className="flex-row items-center px-4 pt-4 pb-3">
              <Text
                accessibilityRole="header"
                className="text-ink font-display font-semibold text-2xl flex-1"
                style={{ letterSpacing: -0.4 }}
              >
                Finalizar sessão
              </Text>
              <TouchableOpacity accessibilityRole="button" onPress={onCancel}>
                <Text className="font-sans text-ink-soft text-base">Cancelar</Text>
              </TouchableOpacity>
            </View>

            <View className="px-4 pb-4">
              <Text
                className="font-sans text-ink-mute text-xs mb-2"
                style={{ fontWeight: "700", letterSpacing: 1 }}
              >
                DURAÇÃO (m:ss)
              </Text>
              <TextInput
                value={durationText}
                onChangeText={(text) => {
                  setDurationText(text);
                  setWarned(false);
                }}
                accessibilityLabel="Duração da sessão em minutos e segundos"
                placeholder="0:00"
                placeholderTextColor={colors["ink-faint"]}
                keyboardType="numbers-and-punctuation"
                className="font-sans bg-surface-elevated text-ink rounded-xl px-4 py-3 mb-2"
                style={{
                  borderWidth: 1,
                  borderColor: empty && warned ? colors["accent-red"] : colors["surface-border"],
                  fontSize: 18,
                  textAlign: "center",
                }}
              />
              {empty ? (
                <Text
                  accessibilityRole="alert"
                  className="font-sans text-xs mb-6"
                  style={{ textAlign: "center", color: warned ? colors["accent-red"] : colors["ink-mute"] }}
                >
                  {warned
                    ? "Sem duração, a sessão fica salva com 0:00. Toque de novo para salvar assim ou preencha o tempo."
                    : "Preencha o tempo da sessão (por exemplo 45:00)."}
                </Text>
              ) : (
                <Text className="font-sans text-ink-faint text-xs mb-6" style={{ textAlign: "center" }}>
                  Revise ou ajuste o tempo antes de salvar.
                </Text>
              )}

              <TouchableOpacity
                accessibilityRole="button"
                className="py-3 rounded-xl items-center bg-brand-500"
                onPress={handleConfirm}
                activeOpacity={0.85}
              >
                <Text className="font-sans text-brand-ink text-sm font-semibold">
                  {empty && warned ? "Salvar sem duração" : "Salvar e finalizar"}
                </Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
