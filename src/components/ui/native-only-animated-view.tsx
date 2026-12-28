import type { ComponentProps, ReactNode } from "react";
import { Platform, Pressable } from "react-native";
import Animated from "react-native-reanimated";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type ViewProps = Omit<ComponentProps<typeof Animated.View>, "key" | "ref"> & {
  as?: "View";
};
type PressableProps = Omit<ComponentProps<typeof AnimatedPressable>, "key" | "ref"> & {
  as: "Pressable";
};

/**
 * Wraps animated views that should only be animated on native. On web it renders the children.
 *
 * @example
 * <NativeOnlyAnimatedView entering={FadeIn} exiting={FadeOut}>
 *   <Text>I am only animated on native</Text>
 * </NativeOnlyAnimatedView>
 */
function NativeOnlyAnimatedView(props: ViewProps | PressableProps) {
  if (Platform.OS === "web") {
    return <>{props.children as ReactNode}</>;
  }
  if (props.as === "Pressable") {
    return <AnimatedPressable {...props} />;
  }
  return <Animated.View {...props} />;
}

export { NativeOnlyAnimatedView };
