import { Icon } from '@orbit/ui';
import { CRM_ROLES, PRODUCT, type CrmRole } from '../config';
import { MARKETS, type MarketId } from '../market';
import { DEFAULT_PICK, PRICES, sitesIn } from '../packages';
import { PlanPicker } from './PlanPicker';

const BUILDING = ['100200', '011021', '110120', '111012', '101111', '111110', '111111'];
const journey = (market: MarketId) => [
  ['A buyer enquires', `From your website, Google, Facebook, ${sitesIn(market)[0].name}, a walk-in or a phone call. The lead goes to the right executive by itself, and a repeat enquiry never becomes a second lead.`, 'Sales executive'],
  ['Follow up and visit', 'Call, WhatsApp and plan the site visit from one page. Anything overdue shows on the dashboard until it is done.', 'Sales executive'],
  [`Choose the ${MARKETS[market].home}`, `See every tower floor by floor. Hold a unit for the buyer and send the full price, with ${MARKETS[market].tax} and ${market === 'uae' ? 'fees' : 'duties'}, on WhatsApp.`, 'Sales executive'],
  ['Agree the price', 'A bigger discount goes to the manager for approval. The booking fixes the price, and one unit can never be sold twice.', 'Sales manager'],
  ['Collect the payments', 'Each construction stage becomes an invoice. See who has paid, who is due and who is late.', 'Accounts'],
];

const ROLE_ICON = { admin: 'sliders', manager: 'team', exec: 'user', accounts: 'receipt', hr: 'badge' } as const;
const BY_RANK: CrmRole[] = ['admin', 'manager', 'exec', 'accounts', 'hr'];
/** The kinds of people who sign in, one square each. */
export function RoleTiles({ brief }: { brief?: boolean }) {
  return <ul className={`crm-roles${brief ? ' brief' : ''}`}>{BY_RANK.map((id) => CRM_ROLES.find((r) => r.id === id)!).map((r) => <li key={r.id}><Icon name={ROLE_ICON[r.id]} size={brief ? 18 : 24} /><strong>{r.label}</strong>{!brief && <span>{r.detail}</span>}</li>)}</ul>;
}

/** Public landing page of the CRM (/crm). */
export function Landing({ market = 'india', trialDays, legal }: { market?: MarketId; trialDays: number; legal: React.ReactNode }) {
  const M = MARKETS[market];
  const { inr } = M;
  const { packages, person, site, marketing } = PRICES[market];
  return (
    <div className="crm-site">
      <header className="wrap crm-top">
        <a className="crm-logo" href={M.landing}>EstateDesk<small>by SteelConnect360</small></a>
        <nav><span className="crm-country" role="group" aria-label="Country">{Object.values(MARKETS).map((x) => <a key={x.id} href={x.landing} aria-current={x.id === market ? 'page' : undefined}>{x.name}</a>)}</span><a href="#how">How it works</a><a href="#packages">Prices</a><a className="btn" href="/crm/start?mode=signin">Sign in</a></nav>
      </header>
      <section className="crm-hero"><div className="wrap">
        <div className="copy"><h1>Know every buyer and every {M.home}.</h1><p>The CRM for {market === 'uae' ? 'developers, brokerages' : 'builders'} and property sales teams, from the first call to the last payment.</p>
          <div className="acts"><a className="btn main" href="#start">Get started</a><a className="btn" href="/crm/start?mode=signin">Sign in</a></div></div>
        <figure className="crm-building"><div className="sky" aria-hidden>{BUILDING.map((f, i) => <div className="fl" key={i}>{[...f].map((u, j) => <i key={j} className={u === '1' ? 'b' : u === '2' ? 'h' : undefined} />)}</div>)}<div className="door" /></div>
          <figcaption><span className="b">Booked</span><span className="h">On hold</span><span>Available</span></figcaption></figure>
      </div></section>

      <section className="crm-sec" id="start"><div className="wrap"><h2>How do you want to start?</h2>
        <div className="crm-ways">
          <a href="#packages"><strong>My company is new here</strong><span>Choose your plan and register. Free for {trialDays} days.</span><em>Choose a plan</em></a>
          <a href="/crm/start?mode=join"><strong>My company already uses it</strong><span>Sign in and ask to join. Your company admin approves you.</span><em>Join my company</em></a>
          <a href="/crm/start?mode=signin"><strong>I have an account</strong><span>Go straight to your leads and today’s follow-ups.</span><em>Sign in</em></a>
        </div></div></section>

      <section className="crm-sec crm-journey" id="how"><div className="wrap"><h2>One sale, start to finish</h2><ol>{journey(market).map(([t, d, who]) => <li key={t}><strong>{t}</strong><p>{d}</p><span>{who}</span></li>)}</ol>
        <p>Your team also checks in each morning with a selfie and their location. No fingerprint machine to buy.</p></div></section>

      <section className="crm-sec" id="portals"><div className="wrap"><h2>Everyone gets their own portal</h2><p>One sign-in page for the whole company. What opens after it depends on the person’s work, and the admin decides which projects and property sites each one sees.</p>
        <RoleTiles /></div></section>

      <section className="crm-sec" id="packages"><div className="wrap"><h2>Pay for the size of your team</h2><p>Say how many people will use it and where you advertise. We work out the cheapest plan. The first {trialDays} days are free.</p>
        <PlanPicker mode="link" market={market} start={DEFAULT_PICK} />
        <div className="crm-prices"><table><caption>{market === 'uae' ? 'All prices in dirhams (AED)' : 'All prices, GST extra'}</caption><thead><tr><th scope="col">Plan</th><th scope="col">People</th><th scope="col">Property sites</th><th scope="col">WhatsApp a month</th><th scope="col">Monthly</th><th scope="col">Yearly</th></tr></thead>
          <tbody>{packages.map((p) => <tr key={p.id}><th scope="row">{p.name}</th><td>{p.users}</td><td>{p.sites ?? 'All'}</td><td>{M.count(p.credits)}</td><td>{inr(p.monthly)}</td><td>{inr(p.yearly)}</td></tr>)}
            <tr><th scope="row">Each extra person</th><td>1</td><td /><td>{person.credits}</td><td>{inr(person.monthly)}</td><td>{inr(person.yearly)}</td></tr>{packages.map((p) => p.extra && <tr key={p.id}><th scope="row">Each extra person, {p.name}</th><td>1</td><td /><td>{person.credits}</td><td>{inr(p.extra.monthly)}</td><td>{inr(p.extra.yearly)}</td></tr>)}<tr><th scope="row">Each extra site</th><td /><td>1</td><td /><td>{inr(site.monthly)}</td><td>{inr(site.yearly)}</td></tr></tbody></table></div>
        <p>Connecting property sites is included. You pay the sites themselves for your adverts.</p>
        <p>The free WhatsApp messages go out from a business number we set up with you, to {M.people} numbers. A reply or an update counts as 1, a marketing message as {marketing}. Unused messages do not move to the next month. Opening a chat in your own WhatsApp is always free and has no limit.</p></div></section>

      <footer className="crm-foot"><div className="wrap"><span>{PRODUCT} by SteelConnect360. <a href="/start">Manufacturing or production company?</a></span><span>{legal}</span></div></footer>
    </div>
  );
}
