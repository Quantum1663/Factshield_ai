"use client";

import { useEffect, useState } from "react";
import { getNeuralStats, NeuralStats } from "@/lib/api";

const STEPS = [
  {
    title: "Read the input",
    body: "Text goes straight through. Images are read with Tesseract OCR and a LLaMA 4 Scout vision model; videos are transcribed with Faster-Whisper and sampled for on-screen text. C2PA content credentials are checked when a file carries them.",
  },
  {
    title: "First opinion from a local classifier",
    body: "A fine-tuned XLM-RoBERTa model scores the claim as real or fake and as hateful or not. It was trained on LIAR, FEVER, IFND (Indian news) and a Hindi fake-news set, so it reads English and Hindi.",
  },
  {
    title: "Find evidence",
    body: "The claim is embedded with a multilingual MPNet model and matched against a FAISS index of fact-check records, then the top candidates are re-ranked with a MiniLM cross-encoder. When the classifier is unsure, live news search pulls in fresh articles and adds them to the index.",
  },
  {
    title: "Argue it out",
    body: "Four LLaMA 3.3 70B agents (bias analyst, prosecution, defence and judge) read the claim and evidence. The judge returns the verdict, the evidence it relied on, and any logical fallacies in the framing.",
  },
  {
    title: "Explain the result",
    body: "Captum Integrated Gradients shows which words pushed the classifier toward its answer, and an evidence map links the claim, the people and places it names, and each source.",
  },
];

const RESULTS = [
  { label: "Fake-news accuracy, all test sources", value: "88.8%", note: "11,973 held-out claims" },
  { label: "Indian news (IFND)", value: "96.3%", note: "3,993 claims" },
  { label: "Hindi fake news", value: "98.8%", note: "2,743 claims" },
  { label: "LIAR political statements", value: "61.0%", note: "hardest set; text only" },
  { label: "Hate-speech accuracy", value: "75.9%", note: "2,370 posts" },
];

export default function HowItWorksPage() {
  const [stats, setStats] = useState<NeuralStats | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    getNeuralStats().then(setStats).catch(() => setOffline(true));
  }, []);

  const components = [
    { label: "Local classifier", ok: Boolean(stats?.classifier_available), detail: stats?.classifier_available ? "XLM-RoBERTa loaded" : "Not loaded: verdicts use retrieval and the LLM only" },
    { label: "Reasoning model", ok: Boolean(stats?.groq_configured), detail: stats?.groq_configured ? "LLaMA 3.3 via Groq" : "No Groq API key set" },
    { label: "Evidence index", ok: Boolean(stats?.index_consistent), detail: stats ? `${(stats.vector_count ?? 0).toLocaleString()} vectors` : "" },
    { label: "Image OCR", ok: Boolean(stats?.ocr_available), detail: stats?.ocr_available ? "Tesseract found" : "Tesseract not installed" },
    { label: "Video", ok: Boolean(stats?.video_support), detail: stats?.video_support ? "Whisper and MoviePy ready" : "Video tools missing" },
  ];

  return (
    <div>
      <div className="border-b border-ink pb-4">
        <h1 className="font-serif text-4xl text-ink">How it works</h1>
        <p className="mt-2 max-w-2xl text-ink-soft">
          Every check runs the same five steps. The verdict is only as good as the evidence found, so the report always shows
          its sources.
        </p>
      </div>

      <div className="mt-8 grid gap-12 lg:grid-cols-[minmax(0,1fr)_320px]">
        <ol className="space-y-8">
          {STEPS.map((step, index) => (
            <li key={step.title} className="grid grid-cols-[3rem_minmax(0,1fr)]">
              <span className="font-serif text-3xl text-muted">{index + 1}</span>
              <div>
                <h2 className="font-serif text-2xl text-ink">{step.title}</h2>
                <p className="mt-2 max-w-2xl leading-relaxed text-ink-soft">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>

        <aside className="space-y-10">
          <section>
            <div className="kicker border-b border-ink pb-2">This server right now</div>
            {offline ? (
              <p className="py-3 text-sm text-false">Can&apos;t reach the backend.</p>
            ) : (
              <ul className="divide-y divide-rule text-sm">
                {components.map((item) => (
                  <li key={item.label} className="flex items-start justify-between gap-3 py-3">
                    <div>
                      <div className="font-semibold text-ink">{item.label}</div>
                      <div className="text-muted">{stats ? item.detail : "Checking…"}</div>
                    </div>
                    {stats && (
                      <span className={item.ok ? "font-mono text-xs text-true" : "font-mono text-xs text-mixed"}>
                        {item.ok ? "OK" : "Off"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <div className="kicker border-b border-ink pb-2">Classifier test results</div>
            <ul className="divide-y divide-rule text-sm">
              {RESULTS.map((row) => (
                <li key={row.label} className="flex items-baseline justify-between gap-3 py-3">
                  <div>
                    <div className="text-ink">{row.label}</div>
                    <div className="text-xs text-muted">{row.note}</div>
                  </div>
                  <span className="font-serif text-xl text-ink">{row.value}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">Held-out test sets, XLM-RoBERTa base, 2 epochs. Full breakdown in the README.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
