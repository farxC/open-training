import { useRef } from "react";
import { Image, Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { useTheme } from "@/theme";

interface Photo {
  id: number;
  uri: string;
}

interface Props {
  photos: Photo[];
  onAdd: (uri: string) => void;
  onRemove: (id: number) => void;
  onMove?: (id: number, direction: "up" | "down") => void;
}

const TILE_SIZE = 92;

export function PhotoAttachment({ photos, onAdd, onRemove, onMove }: Props) {
  const { colors } = useTheme();
  const inputRef = useRef<HTMLInputElement>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    onAdd(objectUrl);
    e.target.value = "";
  };

  return (
    <View>
      <Text
        className="font-sans text-ink-mute text-center"
        style={{ fontSize: 10, fontWeight: "700", letterSpacing: 1.2, marginBottom: 10 }}
      >
        FOTOS{photos.length > 0 ? ` · ${photos.length}` : ""}
      </Text>
      <View className="flex-row flex-wrap justify-center" style={{ gap: 10 }}>
        {photos.map((photo, index) => (
          <View
            key={photo.id}
            className="relative overflow-hidden"
            style={{ width: TILE_SIZE, height: TILE_SIZE, borderRadius: 18, borderWidth: 1, borderColor: colors["surface-border"] }}
          >
            <Image
              source={{ uri: photo.uri }}
              style={{ width: "100%", height: "100%" }}
              resizeMode="cover"
            />
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Remover foto"
              className="absolute items-center justify-center"
              style={{
                top: 6,
                right: 6,
                width: 24,
                height: 24,
                borderRadius: 12,
                backgroundColor: colors["media-scrim"],
              }}
              onPress={() => onRemove(photo.id)}
              hitSlop={6}
            >
              <MaterialCommunityIcons name="close" size={13} color={colors["surface-card"]} />
            </TouchableOpacity>
            {onMove && (
              <View
                className="absolute flex-row items-center justify-center"
                style={{ bottom: 6, left: 6, right: 6, gap: 6 }}
              >
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover foto para a esquerda"
                  className="items-center justify-center"
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    backgroundColor: colors["media-scrim"],
                    opacity: index === 0 ? 0.4 : 1,
                  }}
                  onPress={() => onMove(photo.id, "up")}
                  disabled={index === 0}
                  hitSlop={6}
                >
                  <MaterialCommunityIcons name="chevron-left" size={16} color={colors["surface-card"]} />
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mover foto para a direita"
                  className="items-center justify-center"
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    backgroundColor: colors["media-scrim"],
                    opacity: index === photos.length - 1 ? 0.4 : 1,
                  }}
                  onPress={() => onMove(photo.id, "down")}
                  disabled={index === photos.length - 1}
                  hitSlop={6}
                >
                  <MaterialCommunityIcons name="chevron-right" size={16} color={colors["surface-card"]} />
                </TouchableOpacity>
              </View>
            )}
          </View>
        ))}

        <TouchableOpacity accessibilityRole="button"
          className="items-center justify-center"
          style={{
            width: TILE_SIZE,
            height: TILE_SIZE,
            borderRadius: 18,
            borderWidth: 1.5,
            borderColor: colors["surface-border"],
            borderStyle: "dashed",
            backgroundColor: colors["surface"],
          }}
          onPress={() => inputRef.current?.click()}
          activeOpacity={0.7}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: colors["surface-elevated"],
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 6,
            }}
          >
            <MaterialCommunityIcons name="camera-plus-outline" size={17} color={colors["ink-soft"]} />
          </View>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 11, fontWeight: "600" }}>
            Adicionar
          </Text>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={handleChange}
          />
        </TouchableOpacity>
      </View>
    </View>
  );
}
