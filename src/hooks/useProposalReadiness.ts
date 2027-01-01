import { coach } from "@/api/coach";
import { formatUsd } from "@/api/coachFormat";
import type { CoachModel, CoachSettings } from "@/api/types";
import { estimateProposalCostUsd } from "@/coach/proposalView";
import { useApiResource } from "@/hooks/useApiResource";

export type ProposalBlock = "not_connected" | "offline" | "needs_key" | "needs_model" | null;

export interface ProposalReadiness {
  loading: boolean;
  block: ProposalBlock;
  settings: CoachSettings | null;
  model: CoachModel | null;
  /** "≈ US$ 0,002 com Claude Haiku", or null when the model is unknown. */
  costLine: (kind: "swap" | "split") => string | null;
  reload: () => void;
}

/** Whether a proposal can be asked for now (connection, key, model) and what it will cost. */
export function useProposalReadiness(connected: boolean): ProposalReadiness {
  const key = useApiResource(() => coach.getKey(), connected);
  const settings = useApiResource(() => coach.getSettings(), connected);
  const models = useApiResource(() => coach.models(), connected);
  const loading = connected && (key.loading || settings.loading || models.loading);
  const model = models.data?.find((m) => m.id === settings.data?.model) ?? null;

  let block: ProposalBlock = null;
  if (!connected) block = "not_connected";
  else if (!loading) {
    if (key.error || settings.error) block = "offline";
    else if (key.data && !key.data.configured) block = "needs_key";
    else if (!settings.data?.model) block = "needs_model";
  }

  return {
    loading,
    block,
    settings: settings.data,
    model,
    costLine: (kind) => (model ? `≈ ${formatUsd(estimateProposalCostUsd(model, kind))} com ${model.name}` : null),
    reload: () => {
      key.reload();
      settings.reload();
      models.reload();
    },
  };
}
