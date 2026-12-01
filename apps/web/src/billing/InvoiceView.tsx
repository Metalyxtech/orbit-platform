import { invoiceMoney, stateName, type InvoiceDoc } from '@orbit/core/invoice';

/**
 * A subscription invoice as issued: Metalyx Technologies at the top, the customer, what was
 * bought, the tax (CGST + SGST or IGST, or export under LUT), the total in words and the payment.
 * Laid out for screen and for printing to PDF (A4).
 */
export function InvoiceView({ doc }: { doc: InvoiceDoc }) {
  const m = (v: number) => invoiceMoney(v, doc.currency);
  const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const s = doc.seller;
  const b = doc.buyer;
  const title = doc.export ? 'Invoice' : 'Tax invoice';
  return (
    <article className="inv" aria-label={`${title} ${doc.number}`}>
      <header className="inv-head">
        <div>
          <div className="inv-brand">
            <img src="/logo-mark.png" alt="" width={36} height={36} />
            <div>
              <strong>{s.name}</strong>
              <span>SteelConnect360</span>
            </div>
          </div>
          <address>
            {s.address && <span className="inv-pre">{s.address}</span>}
            {s.stateCode && (
              <span>
                {stateName(s.stateCode)} ({s.stateCode}), {s.country}
              </span>
            )}
            {s.gstin && <span>GSTIN: {s.gstin}</span>}
            {s.pan && <span>PAN: {s.pan}</span>}
            {[s.email, s.phone, s.website].filter(Boolean).join(' · ')}
          </address>
        </div>
        <div className="inv-title">
          <h1>{title}</h1>
          <dl>
            <dt>Invoice no.</dt>
            <dd>{doc.number}</dd>
            <dt>Date</dt>
            <dd>{date(doc.issuedAt)}</dd>
            <dt>{doc.export ? 'Country of supply' : 'Place of supply'}</dt>
            <dd>{doc.placeOfSupply}</dd>
          </dl>
        </div>
      </header>

      <section className="inv-parties">
        <div>
          <h2>Bill to</h2>
          <strong>{b.name}</strong>
          {b.address && <span className="inv-pre">{b.address}</span>}
          {b.stateCode && (
            <span>
              {stateName(b.stateCode)} ({b.stateCode}){b.country ? `, ${b.country}` : ''}
            </span>
          )}
          {!b.stateCode && b.country && <span>{b.country}</span>}
          {b.gstin && <span>GSTIN: {b.gstin}</span>}
          {b.email && <span>{b.email}</span>}
        </div>
        <div>
          <h2>Payment</h2>
          <span>
            Paid by {doc.payment.method} on {date(doc.payment.paidAt)}
          </span>
          <span>Reference: {doc.payment.reference}</span>
          {doc.payment.period && <span>Service period: {doc.payment.period}</span>}
          <span className="inv-paid">Paid in full</span>
        </div>
      </section>

      <table className="inv-lines">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">Description</th>
            <th scope="col">SAC</th>
            <th scope="col" className="num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td>
                <strong>{l.description}</strong>
                {l.detail && <span>{l.detail}</span>}
              </td>
              <td>{s.sac}</td>
              <td className="num">{m(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="inv-sum">
        <p className="inv-words">
          <span>Amount in words</span>
          {doc.inWords}
        </p>
        <table>
          <tbody>
            <tr>
              <td>{doc.taxes.length ? 'Taxable value' : 'Subtotal'}</td>
              <td className="num">{m(doc.taxable)}</td>
            </tr>
            {doc.taxes.map((t) => (
              <tr key={t.label}>
                <td>
                  {t.label} @ {Math.round(t.rate * 1000) / 10}%
                </td>
                <td className="num">{m(t.amount)}</td>
              </tr>
            ))}
            {doc.export && (
              <tr>
                <td>IGST (export under LUT)</td>
                <td className="num">{m(0)}</td>
              </tr>
            )}
            <tr className="inv-total">
              <td>Total</td>
              <td className="num">{m(doc.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer className="inv-notes">
        {doc.notes.map((n) => (
          <p key={n}>{n}</p>
        ))}
        <p>
          Thank you for choosing SteelConnect360. Questions about this invoice: {s.email ?? 'reply to the email it came with'}.
        </p>
      </footer>
    </article>
  );
}
