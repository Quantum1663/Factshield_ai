import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-rule">
      <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-4 px-5 py-6 text-xs text-muted sm:px-8">
        <p>
          FactShield gives an automated first opinion, not a final ruling. Read the evidence before you share a verdict.
        </p>
        <p className="flex gap-4">
          <Link href="/how-it-works/" className="link-underline">Method</Link>
          <a href="https://github.com/Quantum1663/Factshield_ai" className="link-underline">Source code</a>
        </p>
      </div>
    </footer>
  );
}
