import { router } from "expo-router";
import { CoachStatusNotice } from "@/components/coach/CoachUi";
import type { ProposalBlock } from "@/hooks/useProposalReadiness";

/** The §3 notice of a blocked request (no connection, key or model), with the action that fixes it. */
export function ProposalBlockNotice({ block, onRetry, onNavigate }: { block: ProposalBlock; onRetry: () => void; onNavigate?: () => void }) {
  if (!block) return null;
  const go = (href: "/coach/settings" | "/coach/connect") => {
    onNavigate?.();
    router.push(href);
  };
  if (block === "not_connected")
    return <CoachStatusNotice icon="lan-disconnect" title="Coach desconectado" text="Conecte este aparelho a uma API para pedir propostas." action={{ label: "Conectar à API", onPress: () => go("/coach/connect") }} live />;
  if (block === "needs_key")
    return <CoachStatusNotice tone="amber" icon="key-outline" title="Falta a chave do OpenRouter" text="Sem a chave o Coach não consegue montar propostas." action={{ label: "Adicionar chave", onPress: () => go("/coach/settings") }} live />;
  if (block === "needs_model")
    return <CoachStatusNotice tone="amber" icon="robot-outline" title="Escolha um modelo" text="A chave está salva. Falta só escolher qual modelo vai montar a proposta." action={{ label: "Escolher modelo", onPress: () => go("/coach/settings") }} live />;
  return <CoachStatusNotice icon="lan-disconnect" title="Sem conexão com a API" text="Volte a ficar online para pedir a proposta." action={{ label: "Tentar de novo", onPress: onRetry }} live />;
}
