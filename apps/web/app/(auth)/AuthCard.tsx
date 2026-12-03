import type { ReactNode } from 'react';

/** Sign-in, registration and waiting screens: brand panel on the left, the task on the right. */
export function AuthCard({
  title,
  children,
  brand,
  kicker,
  topLink,
  variant,
}: {
  title: string;
  children: ReactNode;
  brand?: ReactNode;
  /** Small label above the title. */
  kicker?: ReactNode;
  /** Link shown at the top right of the form side (e.g. "New company? Create an account"). */
  topLink?: ReactNode;
  /** "workspace": the sign-in look (large logo, glass portal tiles on a dark panel). */
  variant?: 'workspace';
}) {
  return (
    <main className={`o-auth${brand ? ' with-brand' : ''}${variant === 'workspace' ? ' o-auth-ws' : ''}`}>
      <aside className="o-auth-brand">
        <div className="o-brand" style={{ padding: 0 }}>
          <div className="o-brand-mark" aria-hidden />
          <div className="o-brand-name" style={{ fontSize: 17 }}>
            SteelConnect<span className="o-brand-360">360</span>
          </div>
        </div>
        {brand ?? (
          <>
            <h2>One place for your company's timesheets, purchasing and sales.</h2>
            <ul>
              <li>Weekly timesheets with approval routes</li>
              <li>Purchase requests from requisition to invoice</li>
              <li>Enquiries, quotations and orders in one pipeline</li>
            </ul>
          </>
        )}
        <small>Your company's data is kept separate from every other company.</small>
      </aside>
      <div className="o-auth-main">
        {topLink && <div className="o-auth-top">{topLink}</div>}
        <div className="o-auth-card">
          <div className="o-brand">
            <div className="o-brand-mark dark" aria-hidden />
            <div className="o-brand-name">SteelConnect360</div>
          </div>
          {kicker && <div className="o-auth-kicker">{kicker}</div>}
          <h1>{title}</h1>
          {children}
          <p className="o-auth-legal">
            <a href="/legal/terms">Terms and Conditions</a> · <a href="/legal/privacy">Privacy Policy</a>
          </p>
        </div>
      </div>
    </main>
  );
}
