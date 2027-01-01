import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { ScreenHeader } from "@/components/ScreenHeader";
import { ActionButton } from "@/components/ui/ActionButton";
import { confirmAction, notify } from "@/components/AppModal";
import { CARD, CoachStatusNotice, SectionLabel, Spinner } from "@/components/coach/CoachUi";
import {
  BeforeAfterSwitch,
  NewExerciseSheet,
  SplitAfterList,
  SplitBeforeList,
  SwapCards,
} from "@/components/coach/ProposalParts";
import { TimedBanner, type BannerSpec } from "@/components/coach/TimedBanner";
import { ApiError } from "@/api/client";
import { coach } from "@/api/coach";
import { analysisNotice, dayLabel, type NoticeAction } from "@/api/coachView";
import { flushOutbox } from "@/api/outbox";
import { OPENROUTER_CREDITS_URL } from "@/api/coachView";
import type { CoachSettings } from "@/api/types";
import { applyProposal, rejectProposal, undoBlockedReason, undoProposal } from "@/coach/applyProposal";
import { catalogNames, describeUndo, loadSplitView, loadSwapBefore, parseUndo, recallKeep, rememberKeep } from "@/coach/proposalData";
import type { CoachProposal, SplitProposal, SwapProposal, SwapUndo } from "@/coach/proposalTypes";
import {
  compareSplit,
  exerciseRefName,
  proposalScreenState,
  requestFailure,
  splitHeadline,
  type ProposalScreenState,
} from "@/coach/proposalView";
import { validateSplit, validateSwap } from "@/coach/validateProposal";
import { getAppliedProposal, getOutboxItem, getSplitByUuid } from "@/db/queries";
import { useApiResource } from "@/hooks/useApiResource";
import { useCoachState } from "@/hooks/useCoachState";
import { useProposalAnalysis } from "@/hooks/useProposalAnalysis";
import { isNewRef } from "@/coach/proposalTypes";
import { Linking } from "react-native";
import { useTheme } from "@/theme";

type IconName = React.ComponentProps<typeof CoachStatusNotice>["icon"];

function clock(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} às ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function shortDay(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

/** S8 · Proposta do Coach: antes e depois, exercício novo, aplicar, recusar e desfazer. */
export default function ProposalScreen() {
  const { analysisId } = useLocalSearchParams<{ analysisId: string }>();
  const id = String(analysisId ?? "");
  const { colors } = useTheme();
  const desktop = useWindowDimensions().width >= 960;
  const state = useCoachState();
  const pa = useProposalAnalysis(id);
  const settings = useApiResource<CoachSettings>(() => coach.getSettings(), !!state.connection);
  const [tick, setTick] = useState(0);
  const [banner, setBanner] = useState<BannerSpec | null>(null);
  const [applyError, setApplyError] = useState(false);
  const [asking, setAsking] = useState(false);
  const [side, setSide] = useState<"after" | "before">("after");
  const [why, setWhy] = useState(false);
  const [sheet, setSheet] = useState<{ spec: import("@/coach/proposalTypes").NewExerciseSpec; target: string } | null>(null);
  const bump = () => setTick((t) => t + 1);
  const dismiss = useCallback(() => setBanner(null), []);

  const proposal: CoachProposal | null = pa.analysis?.proposals?.[0] ?? null;
  const column = desktop ? { width: 720, alignSelf: "center" as const } : undefined;

  void tick;
  const applied = proposal ? getAppliedProposal(proposal.id) : null;
  const rejectedLocal = proposal ? !!getOutboxItem("decision", `${proposal.id}:rejected`) : false;
  const isSwap = proposal?.kind === "swap";
  const payload = proposal?.payload ?? null;
  const daysPerWeek = settings.data?.daysPerWeek ?? null;

  const status = proposal && rejectedLocal && proposal.status === "pending" ? "rejected" : (proposal?.status ?? null);
  const base = proposalScreenState({
    analysisWorking: pa.working,
    analysisFailed: pa.analysis?.status === "failed" || (!!pa.analysis && pa.analysis.status !== "done" && !pa.working),
    status,
    appliedHere: !!applied && !applied.reverted_at,
    revertedHere: !!applied?.reverted_at,
  });

  // A pending proposal is checked against the local routine before "Aplicar" is enabled.
  const check = useMemo(() => {
    if (!proposal || base !== "pending") return null;
    return isSwap
      ? validateSwap(proposal.payload as SwapProposal)
      : validateSplit(proposal.payload as SplitProposal, { daysPerWeek });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposal, base, isSwap, daysPerWeek, tick]);

  const invalid = !!check && !check.ok;
  const routineChanged = !!check && !check.ok && check.reason === "routine_changed";
  const screen: ProposalScreenState = invalid ? "expired" : base;

  const names = useMemo(() => catalogNames(), [proposal?.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (uuid: string) => names.get(uuid) ?? "Exercício";
  const reused = check && check.ok ? check.reused : [];
  const shown = check && check.ok ? check.proposal : payload;

  const blockedUndo = screen === "applied" && proposal ? undoBlockedReason(proposal.id) : null;

  const after = async () => {
    bump();
    await flushOutbox();
    bump();
  };

  const doApply = () => {
    if (!proposal || !payload) return;
    setApplyError(false);
    const res = applyProposal(proposal.id, payload, { daysPerWeek });
    if (!res.ok) {
      setApplyError(true);
      bump();
      return;
    }
    const swap = "replace" in payload;
    const where = swap ? getSplitByUuid((payload as SwapProposal).replace.splitUuid) : null;
    const unit = where && swap ? loadSwapBefore(payload as SwapProposal, null).unitLabel : "";
    const previous = !swap ? getSplitByUuid((payload as SplitProposal).replaceSplitUuid ?? "") : null;
    setBanner({
      key: Date.now(),
      text: swap ? `Troca aplicada${unit ? ` em ${unit}` : ""}` : `Split aplicado${previous ? ` · ${previous.name} arquivado` : ""}`,
      actions: [
        { label: "Desfazer", onPress: () => askUndo() },
        { label: "Ver rotina", onPress: () => router.push("/routine") },
      ],
    });
    void after();
  };

  const onApply = () => {
    if (!proposal || !payload || !(check && check.ok)) return;
    if (isSwap) return doApply();
    const p = check.proposal as SplitProposal;
    const previous = p.replaceSplitUuid ? getSplitByUuid(p.replaceSplitUuid) : null;
    const news = p.units.reduce((n, u) => n + u.exercises.filter((e) => isNewRef(e.ref)).length, 0);
    const parts = [
      previous ? `${previous.name} vai para Arquivados e sai da agenda.` : "",
      news ? `${news} ${news === 1 ? "exercício novo será criado" : "exercícios novos serão criados"} no seu catálogo.` : "",
      "Dá para desfazer depois.",
    ].filter(Boolean);
    confirmAction(`Aplicar o split ${p.name}?`, parts.join(" "), "Aplicar", doApply);
  };

  function askUndo() {
    if (!proposal) return;
    const d = describeUndo(proposal.id);
    if ("blocked" in d) return notify("Desfazer", d.blocked);
    confirmAction(d.title, d.message, d.confirm, () => {
      const r = undoProposal(proposal.id);
      if (!r.ok) return notify("Não deu para desfazer", r.reason);
      setBanner({ key: Date.now(), text: "Desfeito", actions: [{ label: "Ver rotina", onPress: () => router.push("/routine") }] });
      void after();
    });
  }

  const onReject = () => {
    if (!proposal) return;
    rejectProposal(proposal.id);
    void after();
  };

  /** Same request with the reason "outra opção"; the current proposal is refused. */
  const askAnother = async () => {
    if (!proposal || !payload || asking) return;
    setAsking(true);
    const keep = isSwap ? [] : recallKeep(id);
    try {
      const res = isSwap
        ? await coach.proposeSwap({
            exerciseUuid: (payload as SwapProposal).replace.exerciseUuid,
            splitUuid: (payload as SwapProposal).replace.splitUuid,
            unitOrdinal: (payload as SwapProposal).replace.unitOrdinal,
            reason: "outra opção",
          })
        : await coach.proposeSplit({
            replaceSplitUuid: (payload as SplitProposal).replaceSplitUuid,
            reason: "outra opção",
            keepExerciseUuids: keep.length ? keep : undefined,
          });
      if (!isSwap) rememberKeep(res.analysisId, keep);
      if (screen === "pending") rejectProposal(proposal.id);
      void flushOutbox();
      router.replace(`/coach/proposal/${res.analysisId}`);
    } catch (e) {
      const f = requestFailure(e instanceof ApiError ? e.code : "internal", e instanceof ApiError ? e.message : undefined);
      notify("Não deu para pedir outra", f.text);
    } finally {
      setAsking(false);
    }
  };

  const actOnNotice = (nid: NoticeAction) => {
    if (nid === "retry" || nid === "reanalyze") void pa.retry();
    else if (nid === "open_openrouter") void Linking.openURL(OPENROUTER_CREDITS_URL);
    else if (nid === "refresh") pa.reload();
    else router.push(nid === "repair" || nid === "connect" ? "/coach/connect" : "/coach/settings");
  };

  const header = <ScreenHeader title={isSwap ? "Proposta de troca" : proposal ? "Proposta de split" : "Proposta do Coach"} fallbackHref="/profile" />;

  if (!state.connection && !proposal) {
    return (
      <View className="flex-1 bg-surface">
        {header}
        <View style={{ padding: 16, ...(column ?? {}) }}>
          <CoachStatusNotice
            icon="lan-disconnect"
            title="Coach desconectado"
            text="Conecte este aparelho a uma API para ver propostas."
            action={{ label: "Conectar à API", onPress: () => router.replace("/coach/connect") }}
          />
        </View>
      </View>
    );
  }

  const body = () => {
    if (!pa.analysis && !pa.loaded) return <Spinner label="Carregando…" />;
    if (!pa.analysis) {
      return (
        <CoachStatusNotice
          icon="lan-disconnect"
          title="Sem conexão com a API"
          text={pa.apiError?.code === "not_found" ? "Não achei esta proposta." : "Não deu para abrir a proposta agora."}
          action={{ label: "Tentar de novo", onPress: pa.reload }}
          live
        />
      );
    }
    if (screen === "analyzing") {
      return pa.timedOut ? (
        <CoachStatusNotice
          icon="timer-sand"
          title="Ainda analisando"
          text="A análise continua no servidor. A proposta fica em Propostas pendentes."
          action={{ label: "Atualizar", onPress: pa.reload }}
        />
      ) : (
        <CoachStatusNotice icon="timer-sand" title="Montando a proposta…" text="Costuma levar menos de 1 minuto. Pode sair da tela: a proposta fica em Propostas pendentes." />
      );
    }
    if (screen === "error" || !proposal || !payload) {
      const n = analysisNotice(pa.analysis.status === "done" ? { status: "failed", stale: false, error: { code: "ai_invalid_output", message: "" } } : pa.analysis, null);
      return (
        <CoachStatusNotice
          tone={n?.tone ?? "red"}
          icon={(n?.icon ?? "alert-circle-outline") as IconName}
          title={n?.title ?? "Não saiu proposta"}
          text={n?.text}
          live
          action={{ label: n?.action?.label ?? "Pedir de novo", onPress: () => actOnNotice(n?.action?.id ?? "retry") }}
          secondary={n?.secondary ? { label: n.secondary.label, onPress: () => actOnNotice(n.secondary!.id) } : undefined}
        />
      );
    }

    const rationale = (shown as SwapProposal | SplitProposal).rationale;
    return (
      <View style={{ gap: 14 }}>
        {screen === "applied" && (
          <CoachStatusNotice
            tone="green"
            icon="check-circle-outline"
            title={`Aplicada em ${clock(applied?.applied_at ?? proposal.decidedAt ?? proposal.createdAt)}`}
            text={blockedUndo ? `Não dá para desfazer: ${blockedUndo}.` : undefined}
            action={blockedUndo ? undefined : { label: "Desfazer", onPress: askUndo }}
            secondary={{ label: "Ver na rotina", onPress: () => router.push("/routine") }}
            live
          />
        )}
        {screen === "rejected" && (
          <CoachStatusNotice
            icon="close-circle-outline"
            title="Você recusou esta proposta."
            action={{ label: asking ? "Aguarde…" : "Pedir outra", onPress: () => void askAnother(), busy: asking }}
          />
        )}
        {screen === "reverted" && (
          <CoachStatusNotice
            icon="undo-variant"
            title={`Desfeita em ${shortDay(applied?.reverted_at ?? proposal.decidedAt ?? proposal.createdAt)}.`}
            text="A rotina voltou ao que era."
          />
        )}
        {screen === "expired" && (
          <CoachStatusNotice
            tone="amber"
            icon="alert-outline"
            title={routineChanged || proposal.status === "expired" ? "Sua rotina mudou depois desta proposta." : "A proposta veio com valores fora do permitido."}
            text={routineChanged || proposal.status === "expired" ? undefined : "Peça outra."}
            action={{ label: asking ? "Aguarde…" : "Pedir de novo", onPress: () => void askAnother(), busy: asking }}
            live
          />
        )}
        {applyError && (
          <CoachStatusNotice
            tone="red"
            icon="alert-circle-outline"
            title="Não deu para aplicar. Sua rotina não foi alterada."
            action={{ label: "Tentar de novo", onPress: onApply }}
            live
          />
        )}
        {reused.length > 0 && screen === "pending" && (
          <CoachStatusNotice
            tone="amber"
            icon="information-outline"
            title={reused.map((r) => `Já existe "${r.name}" no seu catálogo; vamos usar esse.`).join(" ")}
          />
        )}

        {isSwap ? SwapBody() : SplitBody()}

        {!!rationale && (
          isSwap ? (
            <View style={{ gap: 4 }}>
              <SectionLabel>POR QUÊ · COACH (IA)</SectionLabel>
              <Text className="font-sans text-ink" style={{ fontSize: 14, lineHeight: 20 }}>{rationale}</Text>
            </View>
          ) : null
        )}

        {screen === "pending" && (
          <View style={{ gap: 10 }}>
            <ActionButton label={isSwap ? "Aplicar troca" : "Aplicar split"} onPress={onApply} disabled={!check || !check.ok} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <ActionButton variant="secondary" label="Recusar" onPress={onReject} />
              <ActionButton variant="ghost" label={asking ? "Aguarde…" : "Pedir outra"} onPress={() => void askAnother()} disabled={asking} />
            </View>
          </View>
        )}
      </View>
    );

    function SwapBody() {
      const p = shown as SwapProposal;
      const undo = applied ? (parseUndo(applied.undo_json) as SwapUndo | null) : null;
      const before = loadSwapBefore(p, undo && undo.kind === "swap" ? undo : null);
      const newSpec = isNewRef(p.with) ? p.with.new : null;
      const afterName = exerciseRefName(p.with, nameOf);
      return (
        <View style={{ gap: 12 }}>
          <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
            {[before.splitName, before.unitLabel].filter(Boolean).join(" · ")}
          </Text>
          <SwapCards before={before} afterName={afterName} afterTarget={p.target} afterNew={newSpec} desktop={desktop} />
        </View>
      );
    }

    function SplitBody() {
      const p = shown as SplitProposal;
      const current = p.replaceSplitUuid ? loadSplitView(p.replaceSplitUuid) : null;
      const comparison = compareSplit(p, current, nameOf);
      const previous = p.replaceSplitUuid ? getSplitByUuid(p.replaceSplitUuid) : null;
      const afterList = (
        <SplitAfterList comparison={comparison} mode={p.mode} onOpenNew={(spec, target) => setSheet({ spec, target })} />
      );
      const beforeList = current ? <SplitBeforeList current={current} mode={previous?.mode ?? p.mode} /> : null;
      return (
        <View style={{ gap: 14 }}>
          <View style={{ gap: 4 }}>
            <Text className="font-display text-ink font-semibold" style={{ fontSize: 20 }}>{p.name}</Text>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>{splitHeadline(p)}</Text>
            <Text className="font-sans text-ink-soft" style={{ fontSize: 13 }}>
              {previous ? `Substitui ${previous.name} (vai para Arquivados)` : "Seu primeiro split."}
            </Text>
          </View>
          {p.changes.length > 0 && (
            <View style={{ gap: 4 }}>
              <SectionLabel>O QUE MUDA · COACH (IA)</SectionLabel>
              {p.changes.map((c, i) => (
                <View key={i} style={{ flexDirection: "row", gap: 8 }}>
                  <Text className="font-sans text-ink-soft" style={{ fontSize: 14 }}>•</Text>
                  <Text className="font-sans text-ink" style={{ fontSize: 14, lineHeight: 20, flex: 1 }}>{c}</Text>
                </View>
              ))}
            </View>
          )}
          {!!p.rationale && (
            <View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ expanded: why }}
                accessibilityLabel="Por quê"
                onPress={() => setWhy((v) => !v)}
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Text className="font-sans text-ink-soft" style={{ fontSize: 13, fontWeight: "600" }}>Por quê {why ? "▴" : "▾"}</Text>
              </TouchableOpacity>
              {why && <Text className="font-sans text-ink" style={{ fontSize: 14, lineHeight: 20 }}>{p.rationale}</Text>}
            </View>
          )}
          {desktop && beforeList ? (
            <View style={{ flexDirection: "row", gap: 24 }}>
              <View style={{ flex: 1 }}><SectionLabel>ANTES</SectionLabel>{beforeList}</View>
              <View style={{ flex: 1 }}><SectionLabel>DEPOIS</SectionLabel>{afterList}</View>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {beforeList && <BeforeAfterSwitch value={side} onChange={setSide} />}
              {side === "before" && beforeList ? beforeList : afterList}
            </View>
          )}
        </View>
      );
    }
  };

  return (
    <View className="flex-1 bg-surface">
      {header}
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 96, ...(column ?? {}) }}>
        {pa.apiError && pa.analysis && (
          <Text className="font-sans text-ink-mute" style={{ fontSize: 12, marginBottom: 8 }}>
            Sem conexão com a API. Mostrando o que está guardado neste aparelho.
          </Text>
        )}
        <View className={CARD} style={{ backgroundColor: colors["surface-card"] }}>{body()}</View>
        {!!pa.analysis?.model && screen !== "analyzing" && (
          <Text className="font-data text-ink-mute" style={{ fontSize: 11, marginTop: 8 }}>
            {pa.analysis.model}{pa.analysis.finishedAt ? ` · ${dayLabel(pa.analysis.finishedAt)}` : ""}
          </Text>
        )}
      </ScrollView>
      <TimedBanner banner={banner} onDismiss={dismiss} />
      <NewExerciseSheet item={sheet} onClose={() => setSheet(null)} />
    </View>
  );
}
