import { useEffect, useRef, useState, type ComponentProps } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  View,
} from "react-native";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipText } from "./tooltip";
import { SIDEBAR_EXPANDED_WIDTH, SIDEBAR_RAIL_WIDTH } from "./dialogLayout";
import { useTheme } from "@/theme";

type Item = {
  page: string;
  icon: ComponentProps<typeof MaterialCommunityIcons>["name"];
};

type Props = {
  items: Item[];
  current: string | null;
  /** Whether the settings item is the current section. */
  settingsActive?: boolean;
  onSelect: (page: string) => void;
  onCreate: () => void;
  onSettings?: () => void;
  /** Controlled by AppShell, which shares the width with the dialogs. */
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
};

export function DesktopNavigation({
  items,
  current,
  settingsActive = false,
  onSelect,
  onCreate,
  onSettings,
  expanded,
  onExpandedChange,
}: Props) {
  const { colors } = useTheme();
  const [reduceMotion, setReduceMotion] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReduceMotion(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: expanded ? 1 : 0,
      duration: reduceMotion ? 0 : 260,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [expanded, progress, reduceMotion]);

  const labelMotion = {
    opacity: progress.interpolate({
      inputRange: [0, 0.4, 1],
      outputRange: [0, 0, 1],
    }),
    transform: [
      {
        translateX: progress.interpolate({
          inputRange: [0, 1],
          outputRange: [-5, 0],
        }),
      },
    ],
  };

  return (
    <Animated.View
      style={[
        styles.gutter,
        {
          width: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [SIDEBAR_RAIL_WIDTH, SIDEBAR_EXPANDED_WIDTH],
          }),
        },
      ]}
    >
      <View style={[styles.rail, { backgroundColor: colors["surface-card"], shadowColor: colors.shadow }]}>
        <View style={styles.identity}>
          <View style={[styles.logo, { backgroundColor: colors["brand-500"] }]}>
            <MaterialCommunityIcons
              name="weight-lifter"
              size={22}
              color={colors["brand-ink"]}
            />
          </View>
          <Animated.Text
            numberOfLines={1}
            aria-hidden={!expanded}
            style={[styles.brand, { color: colors["ink"] }, labelMotion]}
          >
            Open Training
          </Animated.Text>
        </View>

        <View style={{ height: 30 }} />

        <Tooltip
          placement="right"
          isDisabled={expanded}
          openDelay={220}
          trigger={(props) => (
            <Button
              {...props}
              accessibilityLabel="Registrar treino"
              onPress={(event) => {
                props.onPress?.(event);
                onCreate();
              }}
              className="justify-start"
              style={[
                styles.navButton,
                { backgroundColor: colors["brand-500"], marginBottom: 24 },
              ]}
            >
              <View style={styles.iconSlot}>
                <MaterialCommunityIcons name="plus" size={23} color={colors["brand-ink"]} />
              </View>
              <Animated.Text
                className="font-sans"
                aria-hidden
                numberOfLines={1}
                style={[styles.label, { color: colors["brand-ink"] }, labelMotion]}
              >
                Registrar treino
              </Animated.Text>
            </Button>
          )}
        >
          <TooltipContent style={[styles.tooltip, { backgroundColor: colors["ink"] }]}>
            <TooltipText
              className="font-sans"
              style={[styles.tooltipText, { color: colors["surface-card"] }]}
            >
              Registrar treino
            </TooltipText>
          </TooltipContent>
        </Tooltip>

        <View
          role="navigation"
          accessibilityLabel="Navegação principal"
          style={styles.items}
        >
          {items.map((item) => {
            const active = item.page === current;
            return (
              <Tooltip
                key={item.page}
                placement="right"
                isDisabled={expanded}
                openDelay={220}
                trigger={(props) => (
                  <Button
                    {...props}
                    accessibilityLabel={item.page}
                    accessibilityState={{ selected: active }}
                    onPress={(event) => {
                      props.onPress?.(event);
                      onSelect(item.page);
                    }}
                    className="justify-start"
                    style={[
                      styles.navButton,
                      active && { backgroundColor: colors["brand-100"] },
                    ]}
                  >
                    <View style={styles.iconSlot}>
                      <MaterialCommunityIcons
                        name={item.icon}
                        size={22}
                        color={active ? colors["brand-500"] : colors["ink-soft"]}
                      />
                    </View>
                    <Animated.Text
                      className="font-sans"
                      aria-hidden
                      numberOfLines={1}
                      style={[
                        styles.label,
                        { color: active ? colors["brand-500"] : colors["ink-soft"] },
                        labelMotion,
                      ]}
                    >
                      {item.page}
                    </Animated.Text>
                  </Button>
                )}
              >
                <TooltipContent
                  style={[styles.tooltip, { backgroundColor: colors["ink"] }]}
                >
                  <TooltipText
                    className="font-sans"
                    style={[styles.tooltipText, { color: colors["surface-card"] }]}
                  >
                    {item.page}
                  </TooltipText>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </View>

        <View style={{ flex: 1 }} />
        {onSettings && (
          <Tooltip
            placement="right"
            isDisabled={expanded}
            openDelay={220}
            trigger={(props) => (
              <Button
                {...props}
                accessibilityLabel="Ajustes"
                accessibilityState={{ selected: settingsActive }}
                onPress={(event) => {
                  props.onPress?.(event);
                  onSettings();
                }}
                className="justify-start"
                style={[
                  styles.navButton,
                  settingsActive && { backgroundColor: colors["brand-100"] },
                ]}
              >
                <View style={styles.iconSlot}>
                  <MaterialCommunityIcons
                    name="cog-outline"
                    size={21}
                    color={settingsActive ? colors["brand-500"] : colors["ink-soft"]}
                  />
                </View>
                <Animated.Text
                  className="font-sans"
                  aria-hidden
                  numberOfLines={1}
                  style={[
                    styles.label,
                    { color: settingsActive ? colors["brand-500"] : colors["ink-soft"] },
                    labelMotion,
                  ]}
                >
                  Ajustes
                </Animated.Text>
              </Button>
            )}
          >
            <TooltipContent
              style={[styles.tooltip, { backgroundColor: colors["ink"] }]}
            >
              <TooltipText
                className="font-sans"
                style={[styles.tooltipText, { color: colors["surface-card"] }]}
              >
                Ajustes
              </TooltipText>
            </TooltipContent>
          </Tooltip>
        )}
        <Tooltip
          placement="right"
          isDisabled={expanded}
          openDelay={220}
          trigger={(props) => (
            <Button
              {...props}
              accessibilityLabel={
                expanded ? "Recolher navegação" : "Expandir navegação"
              }
              accessibilityState={{ expanded }}
              onPress={(event) => {
                props.onPress?.(event);
                onExpandedChange(!expanded);
              }}
              className="justify-start data-[hover=true]:opacity-100 web:focus-visible:opacity-100"
              style={styles.toggle}
            >
              <Animated.View
                style={[
                  styles.toggleIcon,
                  {
                    transform: [
                      {
                        rotate: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: ["0deg", "180deg"],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <MaterialCommunityIcons
                  name="chevron-right"
                  size={19}
                  color={colors["ink-soft"]}
                />
              </Animated.View>
              <Animated.Text
                className="font-sans"
                aria-hidden
                numberOfLines={1}
                style={[
                  styles.label,
                  { color: colors["ink-soft"], fontWeight: "400" },
                  labelMotion,
                ]}
              >
                Recolher
              </Animated.Text>
            </Button>
          )}
        >
          <TooltipContent style={[styles.tooltip, { backgroundColor: colors["ink"] }]}>
            <TooltipText
              className="font-sans"
              style={[styles.tooltipText, { color: colors["surface-card"] }]}
            >
              Expandir navegação
            </TooltipText>
          </TooltipContent>
        </Tooltip>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  gutter: { padding: 16, paddingRight: 0 },
  rail: {
    flex: 1,
    borderRadius: 32,
    padding: 10,
    paddingVertical: 18,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.035,
    shadowRadius: 22,
    overflow: "hidden",
  },
  identity: { height: 40, justifyContent: "center", paddingLeft: 11 },
  logo: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  brand: {
    position: "absolute",
    left: 60,
    width: 142,
    fontFamily: "Fraunces",
    fontSize: 18,
    letterSpacing: -0.6,
  },
  items: { gap: 12 },
  navButton: {
    height: 44,
    minWidth: 44,
    paddingHorizontal: 0,
    borderRadius: 24,
    overflow: "hidden",
  },
  iconSlot: {
    width: 58,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    position: "absolute",
    left: 60,
    width: 132,
    fontSize: 13,
    fontWeight: "600",
  },
  toggle: {
    height: 44,
    borderRadius: 24,
    opacity: 0.5,
    overflow: "hidden",
    marginTop: 24,
  },
  toggleIcon: {
    width: 58,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  tooltip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  tooltipText: { fontSize: 12, fontWeight: "500" },
});
