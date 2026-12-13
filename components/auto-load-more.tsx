"use client";

import { startTransition, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { Button } from "@/components/ui/button";

export function AutoLoadMore({ limit, total, pageSize, setLimit }: {
  limit: number;
  total: number;
  pageSize: number;
  setLimit: Dispatch<SetStateAction<number>>;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const hasMore = limit < total;

  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active || !entries.some(entry => entry.isIntersecting)) return;
      // One batch per observation; reattach after React has placed the new cards.
      observer.disconnect();
      active = false;
      startTransition(() => setLimit(current => Math.min(current + pageSize, total)));
    }, { rootMargin: "0px 0px 600px 0px" });
    observer.observe(element);
    return () => { active = false; observer.disconnect(); };
  }, [hasMore, limit, total, pageSize, setLimit]);

  if (!hasMore) return null;
  return <div ref={sentinel} className="load-more">
    <Button variant="outline" onClick={() => setLimit(current => Math.min(current + pageSize, total))}>
      Arată mai multe
    </Button>
  </div>;
}
