"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ClaimDesk } from "@/components/ClaimDesk";
import { VerdictReport } from "@/components/report/VerdictReport";
import { getReports, ReportRecord, VerificationResult } from "@/lib/api";
import { cleanModelText, verdictFor } from "@/lib/verdict";
import { cn } from "@/lib/utils";

const EXAMPLES = [
  "The RBI has put GPS tracking chips in the new ₹2000 notes.",
  "Drinking hot water every 15 minutes cures COVID-19.",
  "भारत ने चंद्रयान-3 को चंद्रमा के दक्षिणी ध्रुव के पास उतारा।",
];

export default function CheckPage() {
  return (
    <Suspense>
      <CheckDesk />
    </Suspense>
  );
}

function CheckDesk() {
  // A claim can be handed over from the news desk as ?claim=...
  const handedOver = useSearchParams().get("claim") || "";
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [example, setExample] = useState<string | null>(null);
  const [recent, setRecent] = useState<ReportRecord[]>([]);
  const reportRef = useRef<HTMLDivElement>(null);
  const prefill = example !== null ? { claim: example, auto: false } : { claim: handedOver, auto: Boolean(handedOver) };

  useEffect(() => {
    getReports().then((items) => setRecent(items.slice(0, 5))).catch(() => setRecent([]));
  }, []);

  const handleResult = useCallback((value: VerificationResult | null) => {
    setResult(value);
    if (value) {
      requestAnimationFrame(() => reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
      getReports().then((items) => setRecent(items.slice(0, 5))).catch(() => undefined);
    }
  }, []);

  return (
    <div>
      <section className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div>
          <h1 className="max-w-2xl font-serif text-4xl leading-tight text-ink sm:text-5xl">
            Is it true? Paste it here and see the evidence.
          </h1>
          <p className="mt-4 max-w-2xl text-ink-soft">
            FactShield checks a claim against a fact-check knowledge base and live news, asks a panel of
            LLaMA 3.3 agents to argue it out, and shows you every source and word that shaped the verdict.
          </p>

          <div className="mt-8">
            <ClaimDesk key={`${prefill.claim}|${prefill.auto}`} initialClaim={prefill.claim} autoSubmit={prefill.auto} onResult={handleResult} />
          </div>

          {!result && (
            <div className="mt-5 text-sm text-ink-soft">
              <span className="text-muted">Try: </span>
              {EXAMPLES.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => setExample(text)}
                  className="mr-3 text-left link-underline"
                >
                  {text}
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="lg:pt-2">
          <div className="kicker border-b border-ink pb-2">Recently checked</div>
          {recent.length ? (
            <ul className="divide-y divide-rule">
              {recent.map((item) => {
                const verdict = verdictFor(item.veracity);
                return (
                  <li key={item.id} className="py-3">
                    <Link href={`/history/?id=${encodeURIComponent(item.id)}`} className="group block">
                      <span className={cn("font-mono text-[11px] font-semibold uppercase tracking-wider", verdict.tone.split(" ")[0])}>
                        {verdict.label}
                      </span>
                      <span className="mt-0.5 line-clamp-2 block font-serif leading-snug text-ink group-hover:underline">
                        {cleanModelText(item.title)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-3 text-sm text-muted">Nothing checked yet. Your checks will appear here.</p>
          )}
          <Link href="/history/" className="mt-2 inline-block text-sm link-underline">All checks</Link>
        </aside>
      </section>

      <div ref={reportRef} className="scroll-mt-6">
        {result && (
          <div className="mt-12">
            <VerdictReport result={result} meta="just now" />
          </div>
        )}
      </div>
    </div>
  );
}
