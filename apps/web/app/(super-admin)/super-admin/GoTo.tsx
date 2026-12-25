'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Moves on to another page. redirect() inside a page that has begun streaming (loading.tsx) logs a React error. */
export function GoTo({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => router.replace(href), [router, href]);
  return (
    <div className="o-page">
      <p className="muted">Opening…</p>
    </div>
  );
}
