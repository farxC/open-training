import { Stack, router } from "expo-router";
import { Text, View } from "react-native";
import { ActionButton } from "@/components/ui/ActionButton";

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: "Página não encontrada" }} />
      <View className="flex-1 bg-surface items-center justify-center p-6">
        <Text accessibilityRole="header" className="font-sans text-ink text-xl font-bold mb-2">
          Página não encontrada
        </Text>
        <Text className="font-sans text-ink-soft text-sm mb-6 text-center">
          O endereço não existe ou foi movido.
        </Text>
        <ActionButton label="Voltar ao Histórico" onPress={() => router.replace("/")} />
      </View>
    </>
  );
}
