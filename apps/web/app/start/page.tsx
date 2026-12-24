import { Icon } from '@orbit/ui';
import { AuthCard } from '../(auth)/AuthCard';
import { WorkspaceTiles } from '../(auth)/WorkspaceTiles';

export const metadata = { title: 'Choose your company type · SteelConnect360' };

/** The first page for a new visitor: Manufacturing, Production or CRM. */
export default function Start() {
  return (
    <AuthCard title="What does your company do?" variant="workspace" brand={<WorkspaceTiles />} topLink={<a href="/sign-in">Sign in</a>}>
      <p className="o-auth-lead">Choose one to continue. This browser remembers it.</p>
      <nav className="o-types" aria-label="Company type">
        <a href="/start/manufacturing">
          <span><Icon name="box" size={20} /></span>
          <span><strong>Manufacturing</strong><small>Steel fabrication, piping, sheet metal and projects</small></span>
          <Icon name="right" size={16} />
        </a>
        <a href="/start/production">
          <span><Icon name="wrench" size={20} /></span>
          <span><strong>Production</strong><small>Machining, moulding and press tool shops</small></span>
          <Icon name="right" size={16} />
        </a>
        <a href="/start/crm" className="crm-type">
          <span><Icon name="building" size={20} /></span>
          <span><strong>CRM</strong><small>Builders and property sales: leads, units, bookings</small></span>
          <Icon name="right" size={16} />
        </a>
      </nav>
    </AuthCard>
  );
}
