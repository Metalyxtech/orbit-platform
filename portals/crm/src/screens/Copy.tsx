'use client';
import { useState } from 'react';
import { Button } from '@orbit/ui';

/** A value to copy. hide: only the button, when the text is already shown above it. */
export function Copy({ value, label, hide }: { value: string; label: string; hide?: boolean }) {
  const [ok, setOk] = useState(false);
  const button = <Button size="small" onClick={() => void navigator.clipboard.writeText(value).then(() => (setOk(true), setTimeout(() => setOk(false), 2000)))}>{ok ? 'Copied' : hide ? `Copy ${label.toLowerCase()}` : 'Copy'}</Button>;
  return hide ? button : <div className="crm-copy"><span>{label}</span><code>{value}</code>{button}</div>;
}
