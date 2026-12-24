import type { ReactNode } from 'react';

/** The CRM's sign-in and registration pages: green side panel, the task on the right. */
export function CrmFrame({ children }: { children: ReactNode }) {
  return (
    <div className="crm-site crm-login">
      <aside>
        <a className="crm-logo" href="/crm">
          EstateDesk<small>by SteelConnect360</small>
        </a>
        <h2>Know every buyer and every flat.</h2>
        <p>Your company’s data is kept separate from every other company.</p>
      </aside>
      <main>
        <div className="crm-box">{children}</div>
      </main>
    </div>
  );
}
