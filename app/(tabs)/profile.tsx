import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { AnalyticsFilters } from "@/components/AnalyticsFilters";
import { AnalyticsMuscleBreakdown } from "@/components/AnalyticsMuscleBreakdown";
import { AnalyticsRecords } from "@/components/AnalyticsRecords";
import { AnalyticsSummary } from "@/components/AnalyticsSummary";
import { AnalyticsTrend } from "@/components/AnalyticsTrend";
import { IconButton } from "@/components/ui/ActionButton";
import { ProfileHeader } from "@/components/ProfileHeader";
import { StreakBadge } from "@/components/StreakBadge";
import { isStrengthCategory, targetKindOf } from "@/data/modalities";
import { useAnalytics } from "@/hooks/useAnalytics";
import { useUserProfile } from "@/hooks/useUserProfile";
import { todayISO } from "@/utils/cycle";
import { ScreenContainer } from "@/components/ui/ScreenContainer";
import { CoachTab, filterFromParam, paramFromFilter } from "@/components/coach/CoachTab";
import { FilterChip } from "@/components/ui/ActionButton";
import type { CoachFilter } from "@/api/coachView";
import { getMeta, setMeta } from "@/db/queries";

export default function ProfileScreen() {
  const [showProfile, setShowProfile] = useState(false);
  const params = useLocalSearchParams<{ tab?: string; filtro?: string }>();
  // "Números | Coach": the choice is remembered; a link to /coach opens the Coach side.
  const [savedTab, setSavedTab] = useState<"numeros" | "coach">(() =>
    getMeta("ui.evolucao_tab") === "coach" ? "coach" : "numeros",
  );
  const tab = params.tab === "coach" ? "coach" : params.tab === "numeros" ? "numeros" : savedTab;
  const pickTab = (next: "numeros" | "coach") => {
    setSavedTab(next);
    setMeta("ui.evolucao_tab", next);
    router.setParams({ tab: next, filtro: undefined });
  };
  const coachFilter = filterFromParam(params.filtro);
  const pickFilter = (f: CoachFilter) => router.setParams({ tab: "coach", filtro: paramFromFilter(f) });
  const { width } = useWindowDimensions();
  const desktop = width >= 960;
  const {
    modality,
    granularity,
    setModality,
    setGranularity,
    strengthCurrent,
    strengthPrevious,
    distanceCurrent,
    distancePrevious,
    trend,
    dayBars,
    dayBreakdown,
    recordsByGroup,
    hotExercises,
    distanceRecords,
    muscleFreq,
    muscleSeries,
    muscleBreakdown,
    streak,
    streakDates,
    analysisWindow,
    refresh,
  } = useAnalytics();
  const {
    profile,
    refresh: refreshProfile,
    update: updateProfile,
  } = useUserProfile();

  useFocusEffect(
    useCallback(() => {
      refresh();
      refreshProfile();
    }, [refresh, refreshProfile]),
  );

  // Two different questions: which summary/records shape to render (metric),
  // and whether muscle-group breakdowns mean anything here (training type).
  const isStrengthMetric = targetKindOf(modality) === "strength";
  const tracksMuscles = isStrengthCategory(modality);

  return (
    <SafeAreaView className="flex-1 bg-surface" edges={["top"]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 48 }}
        showsVerticalScrollIndicator={false}
      >
        <ScreenContainer
          title="Evolução"
          actions={
            <IconButton
              label={showProfile ? "Ocultar perfil" : "Editar perfil"}
              icon="account-circle-outline"
              onPress={() => setShowProfile((value) => !value)}
            />
          }
        />
        {showProfile && (
          <ProfileHeader profile={profile} onUpdate={updateProfile} />
        )}
        <ScreenContainer>
          <View
            accessibilityRole="tablist"
            style={{ flexDirection: "row", gap: 8, marginBottom: 16 }}
          >
            <FilterChip label="Números" active={tab === "numeros"} onPress={() => pickTab("numeros")} />
            <FilterChip label="Coach" active={tab === "coach"} onPress={() => pickTab("coach")} />
          </View>
          {tab === "coach" ? (
            <CoachTab filter={coachFilter} onFilter={pickFilter} />
          ) : (
            <>
          <AnalyticsFilters
            modality={modality}
            granularity={granularity}
            onModalityChange={setModality}
            onGranularityChange={setGranularity}
          />

          {isStrengthMetric ? (
            <AnalyticsSummary
              kind="strength"
              modality={modality}
              current={strengthCurrent}
              previous={strengthPrevious}
              comparisonLabel={analysisWindow.comparisonLabel}
            />
          ) : (
            <AnalyticsSummary
              kind="distance"
              modality={modality}
              current={distanceCurrent}
              previous={distancePrevious}
              comparisonLabel={analysisWindow.comparisonLabel}
            />
          )}

          <View style={{ marginTop: 20 }}>
            <StreakBadge days={streak} recentDates={streakDates} />
          </View>
          <View
            style={{
              flexDirection: desktop ? "row" : "column",
              gap: 24,
              marginTop: 26,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <View>
                <AnalyticsTrend
                  modality={modality}
                  granularity={granularity}
                  trend={trend}
                  dayBars={dayBars}
                  dayBreakdown={dayBreakdown}
                  todayISO={todayISO()}
                />
              </View>

              {tracksMuscles && (
                <View style={{ marginTop: 28 }}>
                  <AnalyticsMuscleBreakdown
                    series={muscleSeries}
                    frequency={muscleFreq}
                    caption={analysisWindow.label}
                    breakdown={muscleBreakdown}
                  />
                </View>
              )}
            </View>
            <View style={desktop ? { width: 340 } : {}}>
              <AnalyticsRecords
                modality={modality}
                recordsByGroup={recordsByGroup}
                hotExercises={hotExercises}
                distanceRecords={distanceRecords}
                currentRange={analysisWindow.range}
              />
            </View>
          </View>
            </>
          )}
        </ScreenContainer>
      </ScrollView>
    </SafeAreaView>
  );
}
