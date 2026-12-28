import { Redirect } from "expo-router";

/** Ajustes sits in the tab bar but lives outside `(tabs)`; its tab press goes
 *  straight to `/settings`, this route is only the slot. */
export default function SettingsTab() {
  return <Redirect href="/settings" />;
}
