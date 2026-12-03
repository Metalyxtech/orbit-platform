import { Body, Button, Container, Head, Heading, Hr, Html, Img, Preview, Section, Text } from '@react-email/components';
import type { EmailTemplate } from '@orbit/core/events';
import { invoiceMoney, stateName, type InvoiceDoc } from '@orbit/core/invoice';

type Props = Record<string, unknown> & { baseUrl?: string; path?: string };

interface Content {
  subject: string;
  heading: string;
  lines: string[];
  cta?: string;
  /** Titled blocks with bullet points (portal guide). */
  sections?: { title: string; body?: string; items: string[]; accent?: string }[];
  /** Replaces the default "you use SteelConnect360 at your company" footer. */
  footer?: string;
  /** A subscription invoice, shown in full. */
  invoice?: InvoiceDoc;
}

type Section = NonNullable<Content['sections']>[number];
const sectionsOf = (p: Props): Section[] => (Array.isArray(p.sections) ? (p.sections as Section[]) : []);
const names = (p: Props) => sectionsOf(p).map((x) => x.title).join(', ');

const h = (n: unknown) => (typeof n === 'number' ? n.toFixed(1) : String(n ?? ''));

const content: Record<EmailTemplate, (p: Props) => Content> = {
  task_created: (p) => ({
    subject: `Timesheet to approve: ${p.employeeName}, week ${p.week}`,
    heading: `${p.employeeName} submitted week ${p.week}`,
    lines: [`${h(p.totalHours)} h in total, ${h(p.overtimeHours)} h overtime.`, 'Please review it before it is due.'],
    cta: 'Open approvals',
  }),
  task_reminder: (p) => ({
    subject: `${p.overdue ? 'Overdue' : 'Reminder'}: ${p.employeeName}, week ${p.week} is waiting for ${p.approverName}`,
    heading: p.overdue ? 'An approval is overdue' : 'A timesheet is waiting for you',
    lines: [`${p.employeeName}'s week ${p.week} is waiting for ${p.approverName}.`],
    cta: 'Open approvals',
  }),
  timesheet_returned: (p) => ({
    subject: `Week ${p.week} was returned to you`,
    heading: `Returned by ${p.approverName}`,
    lines: [`"${p.comment}"`, 'Fix the week and submit it again.'],
    cta: 'Open my week',
  }),
  timesheet_rejected: (p) => ({
    subject: `Week ${p.week} was rejected`,
    heading: `Rejected by ${p.approverName}`,
    lines: [`"${p.comment}"`],
    cta: 'Open my history',
  }),
  timesheet_approved: (p) => ({
    subject: `Week ${p.week} is approved`,
    heading: `Week ${p.week} is approved and locked`,
    lines: [`Approved by ${p.approverName}.`],
    cta: 'Open my history',
  }),
  correction_requested: (p) => ({
    subject: `Correction requested: ${p.employeeName}, week ${p.week}`,
    heading: 'A correction was requested',
    lines: [`${p.employeeName} asked to correct week ${p.week}:`, `"${p.reason}"`],
    cta: 'Open users',
  }),
  ts_deadline_reminder: (p) => ({
    subject: `Reminder: submit your timesheet for week ${p.week}`,
    heading: `Week ${p.week} is not submitted yet`,
    lines: [`Please submit it before the deadline (${p.deadline}).`],
    cta: 'Open my week',
  }),
  export_ready: (p) => ({
    subject: 'Your timesheet export is ready',
    heading: 'Your export is ready',
    lines: ['The download link works for 24 hours.'],
    cta: 'Download',
  }),
  portal_info: (p) => ({
    subject: `Your SteelConnect360 guide: ${names(p) || 'portals'}`,
    heading: p.name ? `Hi ${p.name}, here is how each portal works` : 'Here is how each portal works',
    lines: [
      'Every portal runs in one login, with approval routes, dashboards and email notifications built in. Your company data is kept separate from every other company.',
    ],
    sections: sectionsOf(p),
    cta: 'See plans and start a 7-day trial',
    footer: 'You get this email because you asked for portal details on the SteelConnect360 sign-in page. Reply to this email to talk to our team.',
  }),
  portal_info_lead: (p) => ({
    subject: `New portal enquiry: ${p.company || p.email} (${names(p)})`,
    heading: 'Someone asked for portal details',
    lines: [
      `Name: ${p.name || '-'}`,
      `Email: ${p.email}`,
      `Company: ${p.company || '-'}`,
      `Phone: ${p.phone || '-'}`,
      `Portals: ${names(p)}`,
      ...(p.message ? [`Message: ${p.message}`] : []),
    ],
    footer: 'Sent from the SteelConnect360 sign-in page.',
  }),
  company_register: (p) => ({
    subject: `New company registration: ${p.company} (${p.email})`,
    heading: 'A company wants to start on SteelConnect360',
    lines: [
      `Company: ${p.company}`,
      `Contact person: ${p.name || '-'}`,
      `Email: ${p.email}`,
      `Phone: ${p.phone}`,
      `Team size: ${p.size || '-'}`,
      ...(p.message ? [`Message: ${p.message}`] : []),
      'Contact them to set up the company and its first admin.',
    ],
    footer: 'Sent from "Register your company" on the SteelConnect360 sign-in page.',
  }),
  company_register_ack: (p) => ({
    subject: 'We received your SteelConnect360 registration',
    heading: `Thank you${p.name ? `, ${p.name}` : ''}`,
    lines: [
      `We received the request to register ${p.company} on SteelConnect360.`,
      'Our team will contact you shortly to set up your company, your portals and your first admin.',
    ],
    footer: 'You get this email because this address was used on "Register your company" on SteelConnect360. Reply to this email to talk to our team.',
  }),
  invoice: (p) => {
    const inv = p.invoice as InvoiceDoc;
    const total = invoiceMoney(inv.total, inv.currency);
    return {
      subject: `Invoice ${inv.number} from ${inv.seller.name}: ${total} paid`,
      heading: `Thank you, your payment of ${total} is received`,
      lines: [`Here is your ${inv.export ? 'invoice' : 'tax invoice'} for ${p.company ?? inv.buyer.name}. Open it online to download it as a PDF.`],
      invoice: inv,
      cta: 'View and download invoice',
      footer: `${inv.seller.name}${inv.seller.gstin ? ` · GSTIN ${inv.seller.gstin}` : ''}. You get this email because your company subscribes to SteelConnect360. Reply to this email with any question about your invoice.`,
    };
  },
};

const cell = { fontSize: 13, padding: '6px 0', borderBottom: '1px solid #ECEFF1' } as const;
const right = { ...cell, textAlign: 'right' as const, whiteSpace: 'nowrap' as const };

/** The invoice inside the email: seller, buyer, lines, tax and total, in plain tables for every mail app. */
function InvoiceBlock({ inv }: { inv: InvoiceDoc }) {
  const m = (v: number) => invoiceMoney(v, inv.currency);
  const date = new Date(inv.issuedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const s = inv.seller;
  const b = inv.buyer;
  return (
    <Section style={{ border: '1px solid #DDE1E4', borderRadius: 4, padding: 16, margin: '8px 0 4px' }}>
      <table width="100%" cellPadding={0} cellSpacing={0} role="presentation">
        <tbody>
          <tr>
            <td style={{ verticalAlign: 'top', fontSize: 12, color: '#55616B' }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#1D2328' }}>{s.name}</div>
              {s.address ? <div style={{ whiteSpace: 'pre-line' }}>{s.address}</div> : null}
              {s.stateCode ? <div>{stateName(s.stateCode)} ({s.stateCode}), {s.country}</div> : null}
              {s.gstin ? <div>GSTIN: {s.gstin}</div> : null}
            </td>
            <td style={{ verticalAlign: 'top', textAlign: 'right', fontSize: 12, color: '#55616B' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#2B5A88', letterSpacing: '0.06em', textTransform: 'uppercase' }}>{inv.export ? 'Invoice' : 'Tax invoice'}</div>
              <div>No. <strong style={{ color: '#1D2328' }}>{inv.number}</strong></div>
              <div>{date}</div>
              <div>{inv.export ? 'Country' : 'Place of supply'}: {inv.placeOfSupply}</div>
            </td>
          </tr>
        </tbody>
      </table>
      <Hr style={{ borderColor: '#ECEFF1', margin: '12px 0' }} />
      <Text style={{ fontSize: 11, color: '#87919A', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '0 0 2px' }}>Bill to</Text>
      <Text style={{ fontSize: 13, margin: 0 }}>
        <strong>{b.name}</strong>
        {b.address ? <><br />{b.address}</> : null}
        {b.stateCode ? <><br />{stateName(b.stateCode)} ({b.stateCode})</> : null}
        {b.gstin ? <><br />GSTIN: {b.gstin}</> : null}
      </Text>
      <table width="100%" cellPadding={0} cellSpacing={0} role="presentation" style={{ marginTop: 12 }}>
        <tbody>
          {inv.lines.map((l, i) => (
            <tr key={i}>
              <td style={cell}>
                {l.description}
                {l.detail ? <div style={{ fontSize: 12, color: '#87919A' }}>{l.detail} · SAC {s.sac}</div> : null}
              </td>
              <td style={right}>{m(l.amount)}</td>
            </tr>
          ))}
          <tr>
            <td style={{ ...cell, color: '#55616B' }}>{inv.taxes.length ? 'Taxable value' : 'Subtotal'}</td>
            <td style={right}>{m(inv.taxable)}</td>
          </tr>
          {inv.taxes.map((t) => (
            <tr key={t.label}>
              <td style={{ ...cell, color: '#55616B' }}>
                {t.label} @ {Math.round(t.rate * 1000) / 10}%
              </td>
              <td style={right}>{m(t.amount)}</td>
            </tr>
          ))}
          <tr>
            <td style={{ fontSize: 15, fontWeight: 700, padding: '10px 0 0' }}>Total paid</td>
            <td style={{ fontSize: 15, fontWeight: 700, padding: '10px 0 0', textAlign: 'right' }}>{m(inv.total)}</td>
          </tr>
        </tbody>
      </table>
      <Text style={{ fontSize: 12, color: '#55616B', margin: '8px 0 0' }}>{inv.inWords}</Text>
      <Text style={{ fontSize: 12, color: '#55616B', margin: '4px 0 0' }}>
        Paid by {inv.payment.method}, reference {inv.payment.reference}
        {inv.payment.period ? `, for ${inv.payment.period}` : ''}.
      </Text>
      {inv.notes.map((n) => (
        <Text key={n} style={{ fontSize: 11, color: '#87919A', margin: '4px 0 0' }}>
          {n}
        </Text>
      ))}
    </Section>
  );
}

export function renderContent(template: EmailTemplate, props: Props) {
  return content[template](props);
}

export function Email({ template, props }: { template: EmailTemplate; props: Props }) {
  const c = content[template](props);
  const href = `${props.baseUrl ?? ''}${props.path ?? '/'}`;
  return (
    <Html>
      <Head />
      <Preview>{c.subject}</Preview>
      <Body style={{ background: '#F7F8F6', fontFamily: 'IBM Plex Sans, Arial, sans-serif', color: '#1D2328' }}>
        <Container style={{ background: '#FFFFFF', border: '1px solid #DDE1E4', borderRadius: 3, padding: 24, maxWidth: 520 }}>
          <Section>
            {props.baseUrl ? (
              <Img src={`${props.baseUrl}/logo-mark.png`} width="32" height="32" alt="" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 10 }} />
            ) : null}
            <Text style={{ display: 'inline-block', verticalAlign: 'middle', fontWeight: 700, letterSpacing: '0.02em', margin: 0 }}>SteelConnect360</Text>
          </Section>
          <Hr style={{ borderColor: '#DDE1E4' }} />
          <Heading as="h2" style={{ fontSize: 18 }}>
            {c.heading}
          </Heading>
          {c.lines.map((l, i) => (
            <Text key={i} style={{ fontSize: 14 }}>
              {l}
            </Text>
          ))}
          {c.invoice ? <InvoiceBlock inv={c.invoice} /> : null}
          {c.sections?.map((sec, i) => (
            <Section key={`s${i}`} style={{ borderLeft: `3px solid ${sec.accent ?? '#2F5D8A'}`, paddingLeft: 12, margin: '14px 0' }}>
              <Text style={{ fontSize: 15, fontWeight: 700, margin: '0 0 2px' }}>{sec.title}</Text>
              {sec.body ? <Text style={{ fontSize: 13, color: '#4A545C', margin: '0 0 6px' }}>{sec.body}</Text> : null}
              {sec.items.map((it, j) => (
                <Text key={j} style={{ fontSize: 13, margin: '2px 0' }}>
                  • {it}
                </Text>
              ))}
            </Section>
          ))}
          {c.cta && (
            <Section style={{ marginTop: 16 }}>
              <Button href={href} style={{ background: '#2F5D8A', color: '#FFFFFF', padding: '10px 18px', borderRadius: 3, fontSize: 14 }}>
                {c.cta}
              </Button>
            </Section>
          )}
          <Hr style={{ borderColor: '#DDE1E4', marginTop: 24 }} />
          <Text style={{ fontSize: 11, color: '#8A949C' }}>{c.footer ?? 'You get this email because you use SteelConnect360 at your company.'}</Text>
        </Container>
      </Body>
    </Html>
  );
}
