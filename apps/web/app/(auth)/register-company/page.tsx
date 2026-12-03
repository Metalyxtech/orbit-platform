import { AuthCard } from '../AuthCard';
import { WorkspaceTiles } from '../WorkspaceTiles';
import { RegisterCompanyForm } from './RegisterCompanyForm';

export const metadata = { title: 'Register your company · SteelConnect360' };

/** "Register your company": contact details for the Metalyx team, who set the company up. */
export default function RegisterCompany() {
  return (
    <AuthCard
      title="Register your company"
      variant="workspace"
      brand={<WorkspaceTiles />}
      kicker={
        <>
          <span className="o-auth-dot" aria-hidden /> New company
        </>
      }
      topLink={
        <>
          Already on SteelConnect360? <a href="/sign-in">Sign in</a>
        </>
      }
    >
      <p className="o-auth-lead">Tell us how to reach you. Our team sets up your company, your portals and your first admin, then you sign in.</p>
      <RegisterCompanyForm />
    </AuthCard>
  );
}
