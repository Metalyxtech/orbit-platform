import type { ReactNode } from 'react';
import { RoleTiles } from '@orbit/portal-crm/landing';

/** The CRM's sign-in and registration pages: green side panel, the task on the right. */
export function CrmFrame({ children }: { children: ReactNode }) {
  return (
    <div className="crm-site crm-login">
      <aside>
        <a className="crm-logo" href="/crm">
          EstateDesk<small>by SteelConnect360</small>
        </a>
        <div>
          <h2>One sign-in, your own portal.</h2>
          <p>After you sign in, the portal for your work opens by itself.</p>
          <RoleTiles brief />
        </div>
        <p>Your company’s data is kept separate from every other company.</p>
      </aside>
      <main>
        <div className="crm-box">{children}</div>
      </main>
    </div>
  );
}
