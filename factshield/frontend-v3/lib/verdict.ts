import type { VerificationResult } from "@/lib/api";

export type VerdictKey = "false" | "true" | "mixed" | "unverified";

export interface VerdictStyle {
  key: VerdictKey;
  label: string;
  /** Text + border colour for stamps. */
  tone: string;
  /** Soft background for banners. */
  wash: string;
}

const STYLES: Record<VerdictKey, Omit<VerdictStyle, "key" | "label">> = {
  false: { tone: "text-false border-false", wash: "bg-false-bg" },
  true: { tone: "text-true border-true", wash: "bg-true-bg" },
  mixed: { tone: "text-mixed border-mixed", wash: "bg-mixed-bg" },
  unverified: { tone: "text-unverified border-unverified", wash: "bg-unverified-bg" },
};

/** Map the pipeline's veracity label to a reader-facing verdict. */
export function verdictFor(prediction: string | null | undefined): VerdictStyle {
  const value = (prediction || "").toLowerCase();
  let key: VerdictKey = "unverified";
  let label = "Unverified";
  if (["fake", "false", "refutes"].includes(value)) {
    key = "false";
    label = "False";
  } else if (["real", "true", "supports", "verified"].includes(value)) {
    key = "true";
    label = "Accurate";
  } else if (["misleading", "mixed", "suspicious"].includes(value)) {
    key = "mixed";
    label = "Misleading";
  }
  return { key, label, ...STYLES[key] };
}

export function toxicityFor(prediction: string | null | undefined): VerdictStyle {
  const value = (prediction || "").toLowerCase();
  if (value === "hate") return { key: "false", label: "Hateful", ...STYLES.false };
  if (value === "safe") return { key: "true", label: "Not hateful", ...STYLES.true };
  return { key: "unverified", label: "Unknown", ...STYLES.unverified };
}

export function percent(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return Math.round(value * 100);
}

/** Strip markdown noise and the "[SUPPORTS]" style prefix from model text. */
export function cleanModelText(value: string | null | undefined) {
  if (!value) return "";
  return value
    .replace(/^\s*\[(SUPPORTS|REFUTES|NEUTRAL|FALLBACK|ERROR)\]\s*/i, "")
    .replace(/\*\*/g, "")
    .replace(/^[#>\-\s]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function displayClaim(result: VerificationResult) {
  const signals = result.provenance_signals;
  if (!signals?.has_visual_context) return cleanModelText(result.claim);
  const lines = (signals.visual_context_excerpt || result.claim || "")
    .split(/\r?\n/)
    .map((line) => cleanModelText(line))
    .filter(Boolean);
  const first = lines.find((line) => !/^(visible text|visual context|subjects|setting)\b/i.test(line));
  return first || lines[0] || cleanModelText(result.claim) || "Media check";
}

export interface ParsedEvidence {
  source: string;
  date: string;
  body: string;
}

export function parseEvidence(entry: string): ParsedEvidence {
  const match = entry.match(/^\[(.*?)\s*\|\s*Date:\s*(.*?)\]\s*([\s\S]*)$/);
  if (!match) return { source: "Knowledge base", date: "", body: entry };
  const date = match[2] && match[2] !== "unknown date" && match[2] !== "unknown" ? match[2] : "";
  const source = match[1] && match[1] !== "unknown source" ? match[1] : "Knowledge base";
  return { source, date, body: match[3] || entry };
}

export function isFallback(result: VerificationResult) {
  const reason = result.generated_reason || "";
  return reason.includes("[FALLBACK]") || reason.includes("[ERROR]");
}
