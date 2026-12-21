"use client";

import type { AgentName } from "@/lib/api";
import { WithCitations } from "@/components/report/Citations";
import { parseEvidence, percent, verdictFor } from "@/lib/verdict";
import { cn } from "@/lib/utils";

export interface LiveState {
  stages: { stage: string; label: string }[];
  classifier: { label: string; confidence: number; available: boolean } | null;
  evidence: string[] | null;
  agents: Partial<Record<AgentName, { text: string; done: boolean }>>;
  order: AgentName[];
}

export const EMPTY_LIVE: LiveState = { stages: [], classifier: null, evidence: null, agents: {}, order: [] };

const AGENT_LABEL: Record<AgentName, string> = {
  bias_analyst: "Bias analyst",
  prosecutor: "Prosecution",
  defense: "Defence",
  judge: "Judge",
};

/** What the user sees while a check is running: stages, first opinion, evidence, and the debate as it is written. */
export function LiveCheck({ live, running }: { live: LiveState; running: boolean }) {
  const evidenceCount = live.evidence?.length ?? 0;
  return (
    <div className="border-t border-rule px-5 py-5 sm:px-6" aria-live="polite">
      <ol className="space-y-1 font-mono text-xs">
        {live.stages.map((stage, index) => {
          const current = running && index === live.stages.length - 1;
          return (
            <li key={stage.stage} className={current ? "text-ink" : "text-muted"}>
              {current ? "●" : "✓"} {stage.label}
              {current && "…"}
            </li>
          );
        })}
      </ol>

      {live.classifier && (
        <p className="mt-4 text-sm text-ink-soft">
          {live.classifier.available ? (
            <>
              First opinion from the local classifier:{" "}
              <span className={cn("font-semibold", verdictFor(live.classifier.label).tone.split(" ")[0])}>
                {verdictFor(live.classifier.label).label}
              </span>
              {percent(live.classifier.confidence) !== null && ` (${percent(live.classifier.confidence)}%)`}
            </>
          ) : (
            "Local classifier not loaded; relying on evidence and the reasoning panel."
          )}
        </p>
      )}

      {live.evidence && (
        <div className="mt-4">
          <div className="kicker">Evidence found ({evidenceCount})</div>
          <ol className="mt-2 space-y-1 text-sm">
            {live.evidence.map((entry, index) => {
              const evidence = parseEvidence(entry);
              return (
                <li key={index} id={`evidence-${index + 1}`} className="grid grid-cols-[2rem_minmax(0,1fr)]">
                  <span className="font-mono text-xs text-muted">[{index + 1}]</span>
                  <span className="line-clamp-2 text-ink-soft">
                    <span className="font-semibold text-ink">{evidence.source}</span> {evidence.body}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {live.order.length > 0 && (
        <div className="mt-5 space-y-4">
          <div className="kicker">Reasoning panel</div>
          {live.order.map((agent) => {
            const state = live.agents[agent];
            if (!state) return null;
            return (
              <div key={agent}>
                <div className="text-sm font-semibold text-ink">{AGENT_LABEL[agent]}</div>
                <p className="mt-1 whitespace-pre-line font-serif leading-relaxed text-ink-soft">
                  {agent === "judge" && !state.done ? (
                    <span className="text-muted">Weighing the arguments…</span>
                  ) : (
                    <WithCitations text={state.text} evidenceCount={evidenceCount} />
                  )}
                  {!state.done && agent !== "judge" && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-ink align-middle" />}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
