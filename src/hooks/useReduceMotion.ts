import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * True when the system asks for less motion. React Native Web maps this to
 * `prefers-reduced-motion`, so one hook covers the native apps and the web.
 */
export function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReduceMotion(value);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}
