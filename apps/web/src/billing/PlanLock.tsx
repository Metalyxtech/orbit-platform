'use client';
import { useRouter } from 'next/navigation';
import { ConfirmDialog, Icon } from '@orbit/ui';

/**
 * "Needs a subscription": shown when someone opens or ticks a portal the company's paid plan does not
 * include. Admins go to Plan and billing; everyone else is told to ask their company admin.
 */
export function PlanLockDialog({
  portal,
  planPortals,
  admin,
  onClose,
}: {
  /** The locked portal's name, or null when the dialog is closed. */
  portal: string | null;
  /** Names of the portals the plan includes. */
  planPortals: string[];
  admin: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      open={!!portal}
      title={`${portal ?? 'This portal'} needs a subscription`}
      confirmLabel={admin ? 'See plans' : 'OK'}
      cancelLabel={admin ? 'Not now' : 'Close'}
      onConfirm={() => {
        onClose();
        if (admin) router.push('/manage/company/billing');
      }}
      onCancel={onClose}
    >
      <div className="o-planlock">
        <span className="o-planlock-ico" aria-hidden>
          <Icon name="lock" size={20} />
        </span>
        <div>
          <p style={{ marginTop: 0 }}>
            {planPortals.length ? (
              <>
                Your plan includes <strong>{planPortals.join(', ')}</strong>.{' '}
              </>
            ) : null}
            {portal} is not part of it, so its pages, its settings and the options that link it to your other portals are closed.
          </p>
          <p className="muted" style={{ marginBottom: 0 }}>
            {admin
              ? `Choose a plan with ${portal} in Plan and billing: it opens at once after payment. Nothing entered in ${portal} is lost.`
              : `Ask your company admin to add ${portal} to the company's plan.`}
          </p>
        </div>
      </div>
    </ConfirmDialog>
  );
}
