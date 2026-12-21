"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { getNeuralStats, NeuralStats } from "@/lib/api";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Check" },
  { href: "/history/", label: "History" },
  { href: "/feed/", label: "News desk" },
  { href: "/evidence/", label: "Evidence library" },
  { href: "/how-it-works/", label: "How it works" },
];

function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname.startsWith(href.replace(/\/$/, ""));
}

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const [stats, setStats] = useState<NeuralStats | null>(null);
  const [offline, setOffline] = useState(false);
  const session = useSession();

  useEffect(() => {
    getNeuralStats()
      .then((value) => {
        setStats(value);
        setOffline(false);
      })
      .catch(() => setOffline(true));
  }, []);

  const statusLabel = offline
    ? "Backend offline"
    : !stats
      ? "Connecting"
      : stats.status === "Optimal"
        ? "All systems running"
        : "Running with reduced checks";

  return (
    <header className="border-b border-ink bg-paper">
      <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-x-8 gap-y-3 px-5 pb-3 pt-6 sm:px-8">
        <Link href="/" className="group">
          <div className="font-serif text-3xl font-semibold leading-none tracking-tight text-ink">FactShield</div>
          <div className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
            Claims · images · video
          </div>
        </Link>

        <div className="flex items-center gap-5">
          <div className="flex items-center gap-2 font-mono text-[11px] text-muted" title={stats?.retrieval_message || ""}>
            <span
              className={cn(
                "inline-block h-2 w-2 rounded-full",
                offline ? "bg-false" : stats?.status === "Optimal" ? "bg-true" : "bg-mixed"
              )}
            />
            {statusLabel}
          </div>
          <Link
            href="/account/"
            className={cn(
              "text-sm",
              pathname.startsWith("/account") ? "font-semibold text-ink" : "text-ink-soft hover:text-ink",
              !session && "link-underline"
            )}
          >
            {session ? session.user.name.split(" ")[0] : "Sign in"}
          </Link>
        </div>
      </div>
      <nav className="mx-auto max-w-6xl overflow-x-auto px-5 sm:px-8">
        <ul className="flex gap-6 text-sm">
          {NAV.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                className={cn(
                  "inline-block whitespace-nowrap border-b-2 py-2.5",
                  isActive(pathname, item.href)
                    ? "border-ink font-semibold text-ink"
                    : "border-transparent text-ink-soft hover:text-ink"
                )}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
