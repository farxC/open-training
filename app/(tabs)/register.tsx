import { Redirect } from "expo-router";

/** The "+" of the tab bar never opens this screen (its press opens the
 *  "Registrar treino" sheet); the route only gives the bar its fifth slot. */
export default function RegisterTab() {
  return <Redirect href="/session/new" />;
}
