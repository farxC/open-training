import { useMemo, useState } from "react";
import { ScrollView, Text, TouchableOpacity, View } from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { ActionButton, FilterChip } from "@/components/ui/ActionButton";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { SheetDialogContent } from "@/components/ui/sheet-dialog";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import {
  estimateAnalysisCostUsd,
  filterModels,
  formatUsd,
  isFreeModel,
  priceLine,
  type ModelFilter,
  type ModelSort,
} from "@/api/coachFormat";
import type { CoachModel } from "@/api/types";
import { useApiResource } from "@/hooks/useApiResource";
import { useTheme } from "@/theme";
import { CARD, CoachStatusNotice, FieldLabel, Spinner } from "./CoachUi";

/** S2.3 · Model: the chosen one with its price, and a searchable sheet to change it. */
export function ModelSection({ model, onSaved }: { model: string | null; onSaved: (id: string) => void }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ModelFilter>("all");
  const [sort, setSort] = useState<ModelSort>("price");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  // The list only loads when the user needs it (sheet open, or a saved model to check).
  const list = useApiResource<CoachModel[]>(() => coach.models(), true);

  const current = list.data?.find((m) => m.id === model) ?? null;
  // Under data_collection: deny a model can leave the list; the saved id then no longer works.
  const vanished = !!model && !!list.data && !current;
  const rows = useMemo(() => filterModels(list.data ?? [], { query, filter, sort }), [list.data, query, filter, sort]);

  const choose = async (m: CoachModel) => {
    setSaving(true);
    setError(null);
    try {
      await coach.putSettings({ model: m.id });
      onSaved(m.id);
      setOpen(false);
      setSavedNote(true);
    } catch (e) {
      setError(e instanceof ApiError && e.code === "network" ? "Sem conexão com a API. Tente de novo." : "Não foi possível salvar o modelo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ marginBottom: 24 }}>
      <FieldLabel>MODELO</FieldLabel>
      <View className={CARD} style={{ gap: 10 }}>
        {vanished && (
          <CoachStatusNotice
            tone="amber"
            icon="alert-outline"
            title="Esse modelo saiu da lista"
            text="Ele não atende mais à política de não reter dados. Escolha outro para continuar recebendo análises."
            live
          />
        )}
        {!model ? (
          <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>
            Nenhum modelo escolhido. Sem modelo o Coach mostra só os números.
          </Text>
        ) : (
          <View>
            <Text className="font-sans text-ink font-semibold" style={{ fontSize: 15 }}>
              {current?.name ?? model}
            </Text>
            {current && (
              <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginTop: 2 }}>
                {priceLine(current)} · ≈ {isFreeModel(current) ? "grátis" : formatUsd(estimateAnalysisCostUsd(current))} por análise
              </Text>
            )}
          </View>
        )}
        {savedNote && (
          <Text accessibilityLiveRegion="polite" className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
            Modelo salvo
          </Text>
        )}
        <View style={{ flexDirection: "row" }}>
          <ActionButton variant="secondary" label={model ? "Trocar modelo" : "Escolher modelo"} onPress={() => setOpen(true)} />
        </View>
      </View>

      <Dialog open={open} onOpenChange={setOpen}>
        <SheetDialogContent desktopMaxWidth={560} layoutOptions={{ sheetMaxHeight: "90%" }} aria-describedby={undefined}>
          <View className="px-5 pb-2 pt-5">
            <DialogTitle className="font-display text-lg leading-6">Escolher modelo</DialogTitle>
          </View>
          <View className="px-5" style={{ gap: 10 }}>
            <Input
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar modelo"
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Buscar modelo"
            />
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <FilterChip label="Todos" active={filter === "all"} onPress={() => setFilter("all")} />
              <FilterChip label="Grátis" active={filter === "free"} onPress={() => setFilter("free")} />
              <FilterChip label="Até US$ 1 / 1M" active={filter === "cheap"} onPress={() => setFilter("cheap")} />
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <FilterChip label="Mais baratos" active={sort === "price"} onPress={() => setSort("price")} />
              <FilterChip label="A–Z" active={sort === "name"} onPress={() => setSort("name")} />
            </View>
            {error && (
              <Text role="alert" className="font-sans" style={{ color: colors["accent-red"], fontSize: 13 }}>
                {error}
              </Text>
            )}
          </View>
          <ScrollView style={{ maxHeight: 360, marginTop: 8 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8 }}>
            {list.loading && !list.data ? (
              <View style={{ padding: 16 }}>
                <Spinner label="Carregando modelos…" />
              </View>
            ) : list.error && !list.data ? (
              <View style={{ padding: 8 }}>
                <CoachStatusNotice
                  icon="lan-disconnect"
                  title="Sem conexão com a API"
                  text="Não foi possível carregar os modelos."
                  action={{ label: "Tentar de novo", onPress: list.reload }}
                />
              </View>
            ) : rows.length === 0 ? (
              <Text className="font-sans text-ink-mute" style={{ padding: 16, fontSize: 13 }}>
                Nenhum modelo com esse filtro.
              </Text>
            ) : (
              rows.map((m) => {
                const selected = m.id === model;
                return (
                  <TouchableOpacity
                    key={m.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, disabled: saving }}
                    accessibilityLabel={`${m.name}, ${priceLine(m)}`}
                    disabled={saving}
                    onPress={() => void choose(m)}
                    style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: 8 }}
                  >
                    <MaterialCommunityIcons
                      name={selected ? "radiobox-marked" : "radiobox-blank"}
                      size={22}
                      color={selected ? colors["brand-500"] : colors["ink-mute"]}
                    />
                    <View style={{ flex: 1 }}>
                      <Text className="font-sans text-ink font-semibold" style={{ fontSize: 14 }}>
                        {m.name}
                      </Text>
                      <Text className="font-sans text-ink-mute" style={{ fontSize: 12 }}>
                        {priceLine(m)}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
          <Text className="font-sans text-ink-mute px-5" style={{ fontSize: 11, marginTop: 4 }}>
            Estimativa por análise com ~12 mil tokens de entrada e ~1,5 mil de saída. O custo real depende do treino.
          </Text>
          <View className="px-5 pb-5 pt-3" style={{ flexDirection: "row" }}>
            <ActionButton variant="secondary" label="Fechar" onPress={() => setOpen(false)} />
          </View>
        </SheetDialogContent>
      </Dialog>
    </View>
  );
}
