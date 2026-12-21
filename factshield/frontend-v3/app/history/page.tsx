"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { VerdictReport } from "@/components/report/VerdictReport";
import { downloadReport, getReportDetail, getReports, ReportDetail, ReportRecord } from "@/lib/api";
import { cleanModelText, percent, verdictFor } from "@/lib/verdict";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function HistoryPage() {
  const [reports, setReports] = useState<ReportRecord[] | null>(null);
  const [selected, setSelected] = useState<ReportDetail | null>(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const session = useSession();
  const token = session?.token ?? null;

  useEffect(() => {
    getReports(100)
      .then(setReports)
      .catch(() => {
        setReports([]);
        setError("Couldn't load past checks. Is the backend running?");
      });
    const id = new URLSearchParams(window.location.search).get("id");
    if (id) getReportDetail(id).then(setSelected).catch(() => setError("That check could not be found."));
  }, [token]);

  const open = async (id: string) => {
    window.history.replaceState(null, "", `?id=${encodeURIComponent(id)}`);
    try {
      setSelected(await getReportDetail(id));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError("That check could not be loaded.");
    }
  };

  const exportMarkdown = async (id: string) => {
    const blob = await downloadReport(id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `factshield-${id}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const filtered = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return (reports || []).filter((r) => !needle || `${r.title} ${r.summary}`.toLowerCase().includes(needle));
  }, [reports, filter]);

  if (selected) {
    return (
      <div>
        <button
          type="button"
          className="mb-6 text-sm link-underline"
          onClick={() => {
            setSelected(null);
            window.history.replaceState(null, "", window.location.pathname);
          }}
        >
          ← All checks
        </button>
        <VerdictReport
          result={selected.result}
          meta={formatDate(selected.updated_at)}
          actions={
            <button type="button" onClick={() => void exportMarkdown(selected.id)} className="font-mono text-xs link-underline">
              Download as Markdown
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-ink pb-4">
        <div>
          <h1 className="font-serif text-4xl text-ink">{session ? "Your history" : "History"}</h1>
          <p className="mt-2 text-ink-soft">
            {session ? (
              "Checks you ran while signed in, newest first. Only you can see these."
            ) : (
              <>
                Checks run without an account, newest first.{" "}
                <Link href="/account/" className="link-underline text-ink">Sign in</Link> to keep a private history.
              </>
            )}
          </p>
        </div>
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Search past checks"
          className="w-full max-w-xs border border-rule-strong bg-sheet px-3 py-2 text-sm focus:border-ink focus:outline-none"
        />
      </div>

      {error && <p className="mt-4 text-sm text-false">{error}</p>}

      {reports === null ? (
        <p className="mt-6 text-muted">Loading…</p>
      ) : filtered.length === 0 ? (
        <p className="mt-6 text-ink-soft">
          No checks yet. <Link href="/" className="link-underline">Check a claim</Link> to start.
        </p>
      ) : (
        <table className="mt-2 w-full text-left text-sm">
          <thead>
            <tr className="kicker">
              <th className="py-3 pr-4 font-medium">Verdict</th>
              <th className="py-3 pr-4 font-medium">Claim</th>
              <th className="hidden py-3 pr-4 font-medium sm:table-cell">Evidence</th>
              <th className="hidden py-3 font-medium md:table-cell">Checked</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule border-t border-rule">
            {filtered.map((report) => {
              const verdict = verdictFor(report.veracity);
              const confidence = percent(report.confidence);
              return (
                <tr key={report.id} className="cursor-pointer align-top hover:bg-sheet" onClick={() => void open(report.id)}>
                  <td className="py-4 pr-4">
                    <span className={cn("font-mono text-xs font-semibold uppercase tracking-wider", verdict.tone.split(" ")[0])}>
                      {verdict.label}
                    </span>
                    {confidence !== null && <div className="font-mono text-xs text-muted">{confidence}%</div>}
                  </td>
                  <td className="py-4 pr-4">
                    <div className="font-serif text-base leading-snug text-ink">{cleanModelText(report.title)}</div>
                    <div className="mt-1 line-clamp-2 text-ink-soft">{cleanModelText(report.summary)}</div>
                  </td>
                  <td className="hidden py-4 pr-4 font-mono text-xs text-ink-soft sm:table-cell">{report.evidence_count} items</td>
                  <td className="hidden whitespace-nowrap py-4 font-mono text-xs text-muted md:table-cell">{formatDate(report.updated_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
