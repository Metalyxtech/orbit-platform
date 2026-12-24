import { PRODUCT } from '../config';
import { PACKAGES } from '../packages';

const start = (pkg?: string) => `/crm/start?mode=new${pkg ? `&package=${pkg}` : ''}`;
const BUILDING = ['100200', '011021', '110120', '111012', '101111', '111110', '111111'];
const JOURNEY = [
  ['A buyer enquires', 'From your website, Google, Facebook, 99acres, a walk-in or a phone call. The lead goes to the right executive by itself, and a repeat enquiry never becomes a second lead.', 'Sales executive'],
  ['Follow up and visit', 'Call, WhatsApp and plan the site visit from one page. Anything overdue shows on the dashboard until it is done.', 'Sales executive'],
  ['Choose the flat', 'See every tower floor by floor. Hold a unit for the buyer and send the full price, with GST and duties, on WhatsApp.', 'Sales executive'],
  ['Agree the price', 'A bigger discount goes to the manager for approval. The booking fixes the price, and one unit can never be sold twice.', 'Sales manager'],
  ['Collect the payments', 'Each construction stage becomes an invoice. See who has paid, who is due and who is late.', 'Accounts'],
];

/** Public landing page of the CRM (/crm). */
export function Landing({ trialDays, legal }: { trialDays: number; legal: React.ReactNode }) {
  return (
    <div className="crm-site">
      <header className="wrap crm-top">
        <a className="crm-logo" href="/crm">EstateDesk<small>by SteelConnect360</small></a>
        <nav><a href="#how">How it works</a><a href="#packages">Packages</a><a className="btn" href="/crm/start?mode=signin">Sign in</a></nav>
      </header>
      <section className="crm-hero"><div className="wrap">
        <div className="copy"><h1>Know every buyer and every flat.</h1><p>The CRM for builders and property sales teams, from the first call to the last payment.</p>
          <div className="acts"><a className="btn main" href="#start">Get started</a><a className="btn" href="/crm/start?mode=signin">Sign in</a></div></div>
        <figure className="crm-building"><div className="sky" aria-hidden>{BUILDING.map((f, i) => <div className="fl" key={i}>{[...f].map((u, j) => <i key={j} className={u === '1' ? 'b' : u === '2' ? 'h' : undefined} />)}</div>)}<div className="door" /></div>
          <figcaption><span className="b">Booked</span><span className="h">On hold</span><span>Available</span></figcaption></figure>
      </div></section>

      <section className="crm-sec" id="start"><div className="wrap"><h2>How do you want to start?</h2>
        <div className="crm-ways">
          <a href="#packages"><strong>My company is new here</strong><span>Choose a package and register. Free for {trialDays} days.</span><em>Choose a package</em></a>
          <a href="/crm/start?mode=join"><strong>My company already uses it</strong><span>Sign in and ask to join. Your company admin approves you.</span><em>Join my company</em></a>
          <a href="/crm/start?mode=signin"><strong>I have an account</strong><span>Go straight to your leads and today’s follow-ups.</span><em>Sign in</em></a>
        </div></div></section>

      <section className="crm-sec crm-journey" id="how"><div className="wrap"><h2>One sale, start to finish</h2><ol>{JOURNEY.map(([t, d, who]) => <li key={t}><strong>{t}</strong><p>{d}</p><span>{who}</span></li>)}</ol>
        <p>Your team also checks in each morning with a selfie and their location. No fingerprint machine to buy.</p></div></section>

      <section className="crm-sec" id="packages"><div className="wrap"><h2>Choose a package</h2><p>Every package has every feature. The difference is how many people can use it. Prices are per year, GST extra.</p>
        <div className="crm-plans">{PACKAGES.map((p) => <article key={p.id} className={p.popular ? 'pop' : undefined}><h3>{p.name}{p.popular && <small>Suits most teams</small>}</h3><div className="price">₹{p.yearly.toLocaleString('en-IN')} <small>a year</small></div><p><strong>Up to {p.users} people.</strong> {p.for}.</p><ul>{p.features.map((f) => <li key={f}>{f}</li>)}</ul><a className={`btn${p.popular ? ' main' : ''}`} href={start(p.id)}>Start with {p.name}</a></article>)}</div>
        <p>The first {trialDays} days are free. WhatsApp charges for messages sent through the API are paid to Meta directly.</p></div></section>

      <footer className="crm-foot"><div className="wrap"><span>{PRODUCT} by SteelConnect360. <a href="/start">Manufacturing or production company?</a></span><span>{legal}</span></div></footer>
    </div>
  );
}
