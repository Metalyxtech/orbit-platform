'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Icon, useConfirm, useToast } from '@orbit/ui';
import { applyCompanySizeAction } from './actions';

// Approval workflows > Company size: pick the kind of company and every portal's approval boxes are
// set to suit it. A small team gets one approval per flow with the owner taking the missing roles.

export type SizeProps = { current: string | null; sizes: { id: string; name: string; who: string; detail: string }[] };

export function CompanySize({ current, sizes }: SizeProps) {
  const toast = useToast();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState('');

  function use(s: SizeProps['sizes'][number]) {
    confirm({
      title: `Set every flow for a ${s.name.toLowerCase()}?`,
      body: `${s.detail} Requests already waiting keep their current approvers. You can still change any flow by hand afterwards.`,
      label: 'Set flows',
      run: async () => {
        setBusy(s.id);
        const res = await applyCompanySizeAction({ size: s.id });
        setBusy('');
        if (!res.ok) return toast(res.error ?? 'Could not save', 'bad');
        toast(res.data.covered ? `Flows set. The company admin now also covers ${res.data.covered} ${res.data.covered === 1 ? 'role' : 'roles'} nobody held.` : 'Flows set for every portal.');
        router.refresh();
      },
    });
  }

  return (
    <section className="o-panel o-cs" aria-labelledby="cs-title">
      <div className="o-cs-head">
        <h2 id="cs-title">Company size</h2>
        <span className="faint">{current ? 'Your flows match the marked choice.' : 'Your flows are set by hand (custom).'} Choose one to set every portal at once.</span>
      </div>
      <div className="o-cs-grid">
        {sizes.map((s) => (
          <div key={s.id} className={`o-cs-card${current === s.id ? ' on' : ''}`}>
            <div className="o-cs-name">
              <strong>{s.name}</strong>
              {current === s.id && (
                <span className="o-cs-badge">
                  <Icon name="check" size={12} /> Current
                </span>
              )}
            </div>
            <span className="o-cs-who">{s.who}</span>
            <p>{s.detail}</p>
            <Button size="small" variant={current === s.id ? undefined : 'primary'} disabled={!!busy} onClick={() => use(s)}>
              {busy === s.id ? 'Setting…' : current === s.id ? 'Set again' : 'Use this'}
            </Button>
          </div>
        ))}
      </div>
      {dialog}
    </section>
  );
}
