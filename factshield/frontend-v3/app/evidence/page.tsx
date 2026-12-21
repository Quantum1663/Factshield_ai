"use client";

import { useEffect, useMemo, useState } from "react";
import { api, getRetrievalHealth, RetrievalHealth } from "@/lib/api";

type ArchiveItem = string | { source?: string; text?: string; date?: string };

function normalise(item: ArchiveItem) {
  if (typeof item === "string") return { source: "Knowledge base", text: item, date: "" };
  return { source: item.source || "Knowledge base", text: item.text || "", date: item.date || "" };
}

export default function EvidenceLibraryPage() {
  const [items, setItems] = useState<ReturnType<typeof normalise>[] | null>(null);
  const [health, setHealth] = useState<RetrievalHealth | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    api
      .get<ArchiveItem[]>("/archive")
      .then((res) => setItems(res.data.map(normalise)))
      .catch(() => setItems([]));
    getRetrievalHealth().then(setHealth).catch(() => setHealth(null));
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (items || []).filter((item) => !needle || `${item.source} ${item.text}`.toLowerCase().includes(needle));
  }, [items, query]);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ink pb-4">
        <div>
          <h1 className="font-serif text-4xl text-ink">Evidence library</h1>
          <p className="mt-2 max-w-2xl text-ink-soft">
            The fact-check records FactShield searches (FAISS vector index, multilingual MPNet embeddings, MiniLM
            re-ranking). New articles found by live search are added here automatically.
          </p>
        </div>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter the latest records"
          className="w-full max-w-xs border border-rule-strong bg-sheet px-3 py-2 text-sm focus:border-ink focus:outline-none"
        />
      </div>

      {health && (
        <dl className="mt-6 grid grid-cols-2 gap-6 border-b border-rule pb-6 sm:grid-cols-4">
          <Stat label="Indexed vectors" value={health.vector_count.toLocaleString()} />
          <Stat label="Metadata records" value={health.metadata_count.toLocaleString()} />
          <Stat label="Index status" value={health.status} />
          <Stat label="Index and records match" value={health.index_consistent ? "Yes" : "No, rebuild needed"} />
        </dl>
      )}

      <p className="mt-6 kicker">Most recent {filtered.length} records</p>
      {items === null ? (
        <p className="mt-4 text-muted">Loading…</p>
      ) : filtered.length === 0 ? (
        <p className="mt-4 text-ink-soft">No records match.</p>
      ) : (
        <ol className="mt-2 divide-y divide-rule">
          {filtered.map((item, index) => (
            <li key={index} className="py-4">
              <div className="font-mono text-[11px] uppercase tracking-wider text-muted">
                {[item.source, item.date].filter(Boolean).join(" · ")}
              </div>
              <p className="mt-1 max-w-3xl leading-relaxed text-ink">{item.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-serif text-2xl text-ink">{value}</dd>
    </div>
  );
}
