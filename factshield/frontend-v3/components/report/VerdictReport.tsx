"use client";

import { useState } from "react";
import { EvidenceGraph } from "@/components/EvidenceGraph";
import { WithCitations } from "@/components/report/Citations";
import type { VerificationResult, XaiAttribution } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  cleanModelText,
  displayClaim,
  isFallback,
  parseEvidence,
  percent,
  toxicityFor,
  verdictFor,
} from "@/lib/verdict";

interface Props {
  result: VerificationResult;
  /** Shown above the claim, e.g. "Checked just now". */
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}

export function VerdictReport({ result, meta, actions }: Props) {
  const verdict = verdictFor(result.veracity?.prediction);
  const confidence = percent(result.veracity?.confidence);
  const fallback = isFallback(result);
  const reason = cleanModelText(result.generated_reason);
  const anatomy = cleanModelText(result.propaganda_anatomy);
  const citationByIndex = new Map((result.evidence_citations || []).map((c) => [c.index, c]));

  return (
    <article className="sheet">
      <header className={cn("border-b border-rule px-6 py-8 sm:px-10", verdict.wash)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="kicker">
            Fact check · {result.provenance_signals?.source_mode || "text"}
            {meta ? <> · {meta}</> : null}
          </div>
          {actions}
        </div>

        <blockquote className="mt-5 max-w-4xl font-serif text-2xl leading-snug text-ink sm:text-[2rem]">
          “{displayClaim(result)}”
        </blockquote>

        <div className="mt-6 flex flex-wrap items-center gap-4">
          <span className={cn("stamp", verdict.tone)}>{verdict.label}</span>
          {confidence !== null && (
            <span className="font-mono text-sm text-ink-soft">{confidence}% confidence</span>
          )}
          {result.c2pa_verification?.is_verified && (
            <span className="font-mono text-xs text-true">C2PA content credentials verified</span>
          )}
        </div>

        {fallback && (
          <p className="mt-5 max-w-3xl border-l-2 border-mixed pl-3 text-sm text-ink-soft">
            The reasoning model was unavailable, so this verdict comes from the local classifier and
            retrieved evidence only. Treat it as provisional.
          </p>
        )}
      </header>

      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 px-6 py-8 sm:px-10">
          <Section title="What we found">
            <div className="prose-report max-w-3xl font-serif text-lg leading-relaxed text-ink">
              <p>
                {reason ? (
                  <WithCitations text={reason} evidenceCount={result.evidence?.length || 0} />
                ) : (
                  "No written explanation was returned for this check."
                )}
              </p>
              {result.historical_context && <p className="text-ink-soft">{result.historical_context}</p>}
            </div>
          </Section>

          {anatomy && (
            <Section title="How the claim is framed">
              <p className="max-w-3xl leading-relaxed text-ink-soft">{anatomy}</p>
              {result.detected_fallacies?.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-2">
                  {result.detected_fallacies.map((fallacy) => (
                    <li key={fallacy} className="border border-rule-strong px-2 py-0.5 font-mono text-xs text-ink-soft">
                      {fallacy}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}

          <Section title={`Evidence (${result.evidence?.length || 0})`}>
            {result.evidence?.length ? (
              <ol className="space-y-5">
                {result.evidence.map((entry, index) => {
                  const evidence = parseEvidence(entry);
                  const citation = citationByIndex.get(index);
                  return (
                    <li key={index} id={`evidence-${index + 1}`} className="grid scroll-mt-6 grid-cols-[2rem_minmax(0,1fr)] gap-2 target:bg-highlight">
                      <span className="font-mono text-sm text-muted">[{index + 1}]</span>
                      <div>
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                          <span className="font-semibold text-ink">{evidence.source}</span>
                          {evidence.date && <span className="text-muted">{evidence.date}</span>}
                          {citation && (
                            <span className={cn("font-mono text-xs uppercase", relationTone(citation.relation))}>
                              {citation.relation}
                              {typeof citation.confidence === "number" && ` · ${percent(citation.confidence)}%`}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 leading-relaxed text-ink-soft">{evidence.body}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="text-ink-soft">
                No matching evidence was found in the knowledge base or live search for this claim.
              </p>
            )}
          </Section>

          <Section title="Which words drove the classifier">
            <TokenHeatmap tokens={result.xai_attributions || []} target={result.xai_target_label} />
          </Section>

          <DebateTrace result={result} />

          {result.knowledge_graph?.nodes?.length > 0 && <EvidenceMap result={result} />}
        </div>

        <aside className="border-t border-rule px-6 py-8 sm:px-8 lg:border-l lg:border-t-0">
          <div className="kicker mb-4">Signals</div>
          <dl className="space-y-5 text-sm">
            <Signal
              label="Classifier verdict"
              value={verdictFor(result.veracity?.prediction).label}
              score={result.veracity?.confidence}
            />
            <Signal
              label="Hate speech"
              value={toxicityFor(result.toxicity?.prediction).label}
              score={result.toxicity?.confidence}
            />
            <Signal label="Evidence items" value={String(result.evidence?.length || 0)} />
            <Signal
              label="Media provenance"
              value={result.c2pa_verification?.is_verified ? "C2PA verified" : "No content credentials"}
            />
          </dl>

          {result.provenance_signals?.has_visual_context && result.provenance_signals.visual_context_excerpt && (
            <div className="mt-8">
              <div className="kicker mb-2">What the vision model saw</div>
              <p className="max-h-64 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">
                {result.provenance_signals.visual_context_excerpt}
              </p>
            </div>
          )}
        </aside>
      </div>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-rule pt-6 first:border-t-0 first:pt-0 [&:not(:first-child)]:mt-8">
      <h2 className="kicker mb-4">{title}</h2>
      {children}
    </section>
  );
}

function Signal({ label, value, score }: { label: string; value: string; score?: number | null }) {
  const pct = percent(score);
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 flex items-baseline justify-between gap-3 font-semibold text-ink">
        <span>{value}</span>
        {pct !== null && <span className="font-mono text-xs font-normal text-muted">{pct}%</span>}
      </dd>
      {pct !== null && (
        <div className="mt-1.5 h-1 bg-rule">
          <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

function relationTone(relation: string) {
  if (relation === "supports") return "text-true";
  if (relation === "refutes") return "text-false";
  return "text-muted";
}

function TokenHeatmap({ tokens, target }: { tokens: XaiAttribution[]; target?: string }) {
  if (!tokens.length) {
    return (
      <p className="text-ink-soft">
        Word-level attributions are not available for this check (the local classifier was not loaded).
      </p>
    );
  }
  const scores = tokens.map((t) => t.attribution_score ?? t.score ?? 0);
  const max = Math.max(...scores.map((s) => Math.abs(s)), 1e-6);
  const label = verdictFor(target).label.toLowerCase();

  return (
    <div>
      <p className="max-w-3xl font-serif text-lg leading-[2.1]">
        {tokens.map((token, index) => {
          const score = scores[index];
          const strength = Math.abs(score) / max;
          const color = score >= 0 ? "163, 38, 28" : "31, 106, 67";
          return (
            <span key={index}>
              <span
                className="px-0.5"
                style={{ backgroundColor: `rgba(${color}, ${(strength * 0.45).toFixed(3)})` }}
                title={`Attribution ${score.toFixed(4)}`}
              >
                {token.word}
              </span>{" "}
            </span>
          );
        })}
      </p>
      <p className="mt-3 text-xs text-muted">
        Captum Integrated Gradients. <span className="bg-false/30 px-1">Red</span> words pushed the classifier toward “{label}”,{" "}
        <span className="bg-true/30 px-1">green</span> words pushed against it. Darker means stronger.
      </p>
    </div>
  );
}

function DebateTrace({ result }: { result: VerificationResult }) {
  const stages = [
    { label: "Bias analyst", body: result.debate_trace?.bias_analyst },
    { label: "Prosecution", body: result.debate_trace?.prosecutor },
    { label: "Defence", body: result.debate_trace?.defense },
    { label: "Judge", body: result.debate_trace?.judge },
  ].filter((stage) => stage.body && stage.body.trim());

  if (!stages.length) return null;
  return (
    <section className="mt-8 border-t border-rule pt-6">
      <h2 className="kicker mb-1">How the reasoning panel argued</h2>
      <p className="mb-4 text-sm text-muted">Four LLaMA 3.3 agents review the claim and evidence before the judge decides.</p>
      <div className="divide-y divide-rule border-y border-rule">
        {stages.map((stage) => (
          <details key={stage.label} className="group py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-ink">
              {stage.label}
              <span className="font-mono text-xs text-muted group-open:hidden">Show</span>
              <span className="hidden font-mono text-xs text-muted group-open:inline">Hide</span>
            </summary>
            <p className="mt-3 whitespace-pre-line leading-relaxed text-ink-soft">
              <WithCitations text={stage.body || ""} evidenceCount={result.evidence?.length || 0} />
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}

function EvidenceMap({ result }: { result: VerificationResult }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-8 border-t border-rule pt-6">
      <div className="flex items-center justify-between gap-4">
        <h2 className="kicker">Evidence map</h2>
        <button type="button" onClick={() => setOpen((v) => !v)} className="font-mono text-xs text-ink link-underline">
          {open ? "Hide map" : `Show map (${result.knowledge_graph.nodes.length} nodes)`}
        </button>
      </div>
      {open && (
        <div className="mt-4 h-[30rem] border border-rule">
          <EvidenceGraph graph={result.knowledge_graph} />
        </div>
      )}
    </section>
  );
}
