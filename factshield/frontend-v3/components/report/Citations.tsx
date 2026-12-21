import { Fragment } from "react";

/** Render "[1]"-style references in model text as links to the evidence list. */
export function WithCitations({ text, evidenceCount }: { text: string; evidenceCount: number }) {
  const parts = text.replace(/\s+(\[\d+\])/g, "$1").split(/(\[\d+\])/g);
  return (
    <>
      {parts.map((part, index) => {
        const match = part.match(/^\[(\d+)\]$/);
        const number = match ? Number(match[1]) : 0;
        if (match && number >= 1 && number <= evidenceCount) {
          return (
            <a
              key={index}
              href={`#evidence-${number}`}
              className="mx-px align-super font-mono text-[0.7em] text-ink no-underline hover:underline"
              title={`Evidence ${number}`}
            >
              [{number}]
            </a>
          );
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </>
  );
}
