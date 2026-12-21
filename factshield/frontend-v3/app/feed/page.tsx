"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FeedItem, getIntelligenceFeed, getTrending, TrendingItem } from "@/lib/api";

function checkHref(item: FeedItem) {
  const claim = [item.title, item.description].filter(Boolean).join(". ");
  return `/?claim=${encodeURIComponent(claim.slice(0, 600))}`;
}

export default function NewsDeskPage() {
  const [feed, setFeed] = useState<FeedItem[] | null>(null);
  const [trending, setTrending] = useState<TrendingItem[]>([]);
  const [error, setError] = useState(false);

  useEffect(() => {
    getIntelligenceFeed()
      .then(setFeed)
      .catch(() => {
        setFeed([]);
        setError(true);
      });
    getTrending().then(setTrending).catch(() => setTrending([]));
  }, []);

  return (
    <div>
      <div className="border-b border-ink pb-4">
        <h1 className="font-serif text-4xl text-ink">News desk</h1>
        <p className="mt-2 max-w-2xl text-ink-soft">
          Headlines pulled from Indian and international news feeds and fact-checkers. Pick one to run it through a full check.
        </p>
      </div>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section>
          {feed === null && <p className="text-muted">Loading the feed…</p>}
          {error && <p className="text-false">The feed is unavailable. The backend may be offline or a news source is down.</p>}
          {feed && !error && feed.length === 0 && <p className="text-ink-soft">No headlines right now.</p>}
          <ol className="divide-y divide-rule">
            {(feed || []).map((item, index) => (
              <li key={item.id || `${item.title}-${index}`} className="grid gap-1 py-5">
                <div className="flex flex-wrap gap-x-3 font-mono text-[11px] uppercase tracking-wider text-muted">
                  <span>{item.source}</span>
                  {item.timestamp && <span>{item.timestamp}</span>}
                  {item.status && <span>{item.status}</span>}
                </div>
                <h2 className="font-serif text-xl leading-snug text-ink">{item.title}</h2>
                {item.description && <p className="line-clamp-3 text-ink-soft">{item.description}</p>}
                <div className="mt-2 flex gap-5 text-sm">
                  <Link href={checkHref(item)} className="font-semibold text-ink link-underline">
                    Check this
                  </Link>
                  {item.link && item.link !== "#" && (
                    <a href={item.link} target="_blank" rel="noopener noreferrer" className="text-ink-soft link-underline">
                      Read the source
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <aside>
          <div className="kicker border-b border-ink pb-2">Narratives to watch</div>
          {trending.length ? (
            <ul className="divide-y divide-rule">
              {trending.map((item, index) => (
                <li key={`${item.title}-${index}`} className="py-4">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-muted">
                    {[item.tag, item.impact && `${item.impact} impact`].filter(Boolean).join(" · ")}
                  </div>
                  <div className="mt-1 font-serif text-lg leading-snug text-ink">{item.title}</div>
                  {item.description && <p className="mt-1 text-sm text-ink-soft">{item.description}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-3 text-sm text-muted">No trending narratives recorded.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
