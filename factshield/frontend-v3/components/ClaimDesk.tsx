"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import {
  getTaskStatus,
  StreamEvent,
  streamVerification,
  submitVerification,
  verifyImage,
  verifyVideo,
  VerificationResult,
} from "@/lib/api";
import { EMPTY_LIVE, LiveCheck, LiveState } from "@/components/LiveCheck";
import { cn } from "@/lib/utils";

type Mode = "text" | "image" | "video";

const STEPS = [
  { id: "queued", label: "Queued" },
  { id: "processing", label: "Classifying, searching and reasoning" },
  { id: "completed", label: "Verdict ready" },
];

const POLL_MS = 2000;
const MAX_POLLS = 90;

interface Props {
  initialClaim?: string;
  autoSubmit?: boolean;
  onResult: (result: VerificationResult | null) => void;
}

function errorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (!error.response) return "Can't reach the FactShield backend. Is it running on port 8000?";
  }
  return fallback;
}

export function ClaimDesk({ initialClaim = "", autoSubmit = false, onResult }: Props) {
  const [mode, setMode] = useState<Mode>("text");
  const [claim, setClaim] = useState(initialClaim);
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState>(EMPTY_LIVE);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const busy = status !== null && status !== "completed" && status !== "failed";

  const stopPolling = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
  };

  useEffect(() => () => {
    stopPolling();
    abortRef.current?.abort();
  }, []);

  const applyEvent = useCallback((event: StreamEvent) => {
    switch (event.type) {
      case "stage":
        setStatus("processing");
        setLive((prev) => ({ ...prev, stages: [...prev.stages.filter((s) => s.stage !== event.stage), { stage: event.stage, label: event.label }] }));
        break;
      case "classifier":
        setLive((prev) => ({
          ...prev,
          classifier: {
            label: event.prediction.veracity.label,
            confidence: event.prediction.veracity.confidence,
            available: event.prediction.model_available !== false,
          },
        }));
        break;
      case "evidence":
        setLive((prev) => ({ ...prev, evidence: event.items }));
        break;
      case "agent_start":
        setLive((prev) => ({
          ...prev,
          order: prev.order.includes(event.agent) ? prev.order : [...prev.order, event.agent],
          agents: { ...prev.agents, [event.agent]: { text: "", done: false } },
        }));
        break;
      case "token":
        setLive((prev) => {
          const current = prev.agents[event.agent] || { text: "", done: false };
          return { ...prev, agents: { ...prev.agents, [event.agent]: { ...current, text: current.text + event.text } } };
        });
        break;
      case "agent_done":
        setLive((prev) => ({ ...prev, agents: { ...prev.agents, [event.agent]: { text: event.text, done: true } } }));
        break;
      case "result":
        setStatus("completed");
        setLive(EMPTY_LIVE);
        onResult(event.result);
        break;
      case "error":
        setStatus("failed");
        setError(event.message);
        break;
    }
  }, [onResult]);

  const poll = useCallback((taskId: string) => {
    let attempts = 0;
    stopPolling();
    pollRef.current = setInterval(async () => {
      attempts += 1;
      if (attempts > MAX_POLLS) {
        stopPolling();
        setStatus("failed");
        setError("The check took too long. Try again, or try a shorter claim.");
        return;
      }
      try {
        const data = await getTaskStatus(taskId);
        if (data.status === "completed") {
          stopPolling();
          setStatus("completed");
          onResult(data.result);
        } else if (data.status === "failed") {
          stopPolling();
          setStatus("failed");
          setError(data.error || "The check failed on the server.");
        } else {
          setStatus(data.status || "processing");
        }
      } catch {
        // Keep polling through brief network hiccups.
      }
    }, POLL_MS);
  }, [onResult]);

  const submit = useCallback(async (claimOverride?: string) => {
    setError(null);
    onResult(null);
    setLive(EMPTY_LIVE);
    setStatus("queued");
    try {
      let taskId: string;
      if (mode === "text" || claimOverride) {
        const text = (claimOverride ?? claim).trim();
        if (!text) {
          setStatus(null);
          return;
        }
        // Stream the check so the debate appears as it is written. If streaming
        // fails before it starts (e.g. an older backend), fall back to polling.
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        let started = false;
        try {
          await streamVerification(
            text,
            (event) => {
              started = true;
              applyEvent(event);
            },
            controller.signal
          );
          return;
        } catch (streamError) {
          if (controller.signal.aborted) return;
          if (started) throw streamError;
        }
        ({ task_id: taskId } = await submitVerification(text));
      } else {
        if (!file) {
          setStatus(null);
          return;
        }
        ({ task_id: taskId } = mode === "image" ? await verifyImage(file) : await verifyVideo(file));
      }
      poll(taskId);
    } catch (err) {
      setStatus("failed");
      setError(err instanceof Error && !axios.isAxiosError(err) ? err.message : errorMessage(err, "The check could not be started."));
    }
  }, [applyEvent, claim, file, mode, onResult, poll]);

  // The parent re-mounts this component (via `key`) when it hands over a new
  // claim. Start the check right after mount; the cleanup keeps React's
  // development double-mount from submitting it twice.
  useEffect(() => {
    if (!autoSubmit || !initialClaim.trim()) return;
    const timer = setTimeout(() => void submit(initialClaim), 0);
    return () => clearTimeout(timer);
    // Only on mount: later edits to the textarea must not re-submit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stepIndex = status === "completed" ? 2 : status && status !== "queued" && status !== "failed" ? 1 : 0;

  return (
    <section className="sheet">
      <div className="flex border-b border-rule text-sm" role="tablist" aria-label="What to check">
        {(["text", "image", "video"] as Mode[]).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            disabled={busy}
            onClick={() => {
              setMode(value);
              setFile(null);
            }}
            className={cn(
              "border-r border-rule px-5 py-3",
              mode === value ? "bg-sheet font-semibold text-ink" : "bg-paper text-ink-soft hover:text-ink"
            )}
          >
            {value === "text" ? "Claim or post" : value === "image" ? "Image" : "Video"}
          </button>
        ))}
      </div>

      <form
        className="p-5 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {mode === "text" ? (
          <>
            <label htmlFor="claim" className="kicker">The claim</label>
            <textarea
              id="claim"
              value={claim}
              onChange={(event) => setClaim(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit();
              }}
              rows={4}
              placeholder="e.g. “The RBI has put GPS chips in the new ₹2000 note.”"
              className="mt-2 w-full resize-y border-0 border-b border-rule-strong bg-transparent p-0 pb-3 font-serif text-xl leading-relaxed text-ink placeholder:text-muted/70 focus:border-ink focus:outline-none focus:ring-0"
            />
            <p className="mt-2 text-xs text-muted">English or Hindi. Paste the exact wording; ⌘/Ctrl + Enter to check.</p>
          </>
        ) : (
          <label className="block cursor-pointer border border-dashed border-rule-strong px-5 py-8 text-center hover:border-ink">
            <input
              type="file"
              accept={mode === "image" ? "image/*" : "video/*"}
              className="sr-only"
              onChange={(event) => setFile(event.target.files?.[0] || null)}
            />
            <span className="block font-serif text-lg text-ink">
              {file ? file.name : `Choose ${mode === "image" ? "an image" : "a video"} to check`}
            </span>
            <span className="mt-1 block text-xs text-muted">
              {mode === "image"
                ? "Text in the image is read with OCR and a vision model, then checked like a claim."
                : "Speech is transcribed with Whisper and on-screen text is read with OCR."}
            </span>
          </label>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <ol className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs" aria-live="polite">
            {status && status !== "failed" && live.stages.length === 0
              ? STEPS.map((step, index) => (
                  <li key={step.id} className={cn(index <= stepIndex ? "text-ink" : "text-muted/60")}>
                    {index < stepIndex || status === "completed" ? "✓" : index === stepIndex ? "●" : "○"} {step.label}
                  </li>
                ))
              : !status || status === "failed"
                ? <li className="text-muted">Usually takes 10 to 30 seconds.</li>
                : null}
          </ol>
          <button
            type="submit"
            disabled={busy || (mode === "text" ? !claim.trim() : !file)}
            className="bg-ink px-6 py-2.5 text-sm font-semibold text-sheet hover:bg-ink-soft disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Checking…" : "Check it"}
          </button>
        </div>

        {error && (
          <p role="alert" className="mt-4 border-l-2 border-false pl-3 text-sm text-false">
            {error}
          </p>
        )}
      </form>
      {(live.stages.length > 0) && <LiveCheck live={live} running={busy} />}
    </section>
  );
}
