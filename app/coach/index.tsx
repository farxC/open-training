import { Redirect, useLocalSearchParams } from "expo-router";

/** `/coach` is the Coach side of Evolução: same screen, opened on its tab (filter kept). */
export default function CoachIndexRedirect() {
  const { filtro } = useLocalSearchParams<{ filtro?: string }>();
  return <Redirect href={{ pathname: "/profile", params: { tab: "coach", ...(filtro ? { filtro } : {}) } }} />;
}
