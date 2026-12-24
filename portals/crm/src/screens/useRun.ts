'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { useToast } from '@orbit/ui';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/**
 * Fetches the page again and draws it. After a bare router.refresh() the new page often arrives but is
 * not drawn until something else on the screen changes (measured: more than half the time, Next 15.5
 * with React 19.1). So while a refresh is pending, a small state change every 150 ms makes React look.
 */
export function useRefresh() {
  const router = useRouter();
  const [refreshing, start] = useTransition();
  const [, nudge] = useState(0);
  useEffect(() => {
    if (!refreshing) return;
    const t = setInterval(() => nudge((n) => n + 1), 150);
    return () => clearInterval(t);
  }, [refreshing]);
  const refresh = useCallback(() => start(() => router.refresh()), [router]);
  return { refresh, refreshing };
}

/** Runs one action, shows the result and refreshes the page. */
export function useRun() {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { refresh, refreshing } = useRefresh();
  async function run<T>(fn: () => Promise<Result<T>>, done?: string): Promise<T | null> {
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (!res.ok) {
      toast(res.error, 'bad');
      return null;
    }
    if (done) toast(done);
    refresh();
    return res.data;
  }
  return { busy, run, refresh, refreshing, toast, router };
}
