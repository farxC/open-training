import { useEffect, useState } from "react";
import { Modal, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatClock, parseClock } from "@/data/modalities";
import { useTheme } from "@/theme";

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
  const [durationText, setDurationText] = useState(formatClock(initialDurationSec));

  useEffect(() => {
    if (visible) setDurationText(formatClock(initialDurationSec));
  }, [visible, initialDurationSec]);

  const handleConfirm = () => {
    const parsed = parseClock(durationText);
    onConfirm(parsed ?? 0);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onCancel}
    >
      <SafeAreaView className="flex-1 bg-surface">
        <View className="flex-row items-center px-4 py-3">
          <Text
            className="text-ink font-display font-semibold text-2xl flex-1"
            style={{ letterSpacing: -0.4 }}
          >
            Finalizar sessão
          </Text>
          <TouchableOpacity accessibilityRole="button" onPress={onCancel}>
            <Text className="font-sans text-ink-soft text-base">Cancelar</Text>
          </TouchableOpacity>
        </View>

        <View className="px-4">
          <Text
            className="font-sans text-ink-mute text-xs mb-2"
            style={{ fontWeight: "700", letterSpacing: 1 }}
          >
            DURAÇÃO (m:ss)
          </Text>
          <TextInput
            value={durationText}
            onChangeText={setDurationText}
            placeholder="0:00"
            placeholderTextColor={colors["ink-faint"]}
            keyboardType="numbers-and-punctuation"
            className="font-sans bg-surface-elevated text-ink rounded-xl px-4 py-3 mb-2"
            style={{ borderWidth: 1, borderColor: colors["surface-border"], fontSize: 18, textAlign: "center" }}
          />
          <Text className="font-sans text-ink-faint text-xs mb-6" style={{ textAlign: "center" }}>
            Revise ou ajuste o tempo antes de salvar.
          </Text>

          <TouchableOpacity accessibilityRole="button"
            className="py-3 rounded-xl items-center bg-brand-500"
            onPress={handleConfirm}
            activeOpacity={0.85}
          >
            <Text className="font-sans text-brand-ink text-sm font-semibold">Salvar e finalizar</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
