import Link from 'next/link';
import type { LegalDocument } from '@/legal/documents';
import { LegalText } from '@/legal/LegalText';
import { PolicyLinks } from '@/legal/PolicyLinks';

/** Public page for one legal document (no sign-in needed). */
export function PublicLegal({ doc }: { doc: Pick<LegalDocument, 'title' | 'version' | 'effective' | 'intro' | 'sections'> }) {
  return (
    <main style={{ minHeight: '100vh', background: 'var(--graphite)', padding: '24px 16px' }}>
      <div className="o-panel" style={{ maxWidth: 820, margin: '0 auto', padding: '28px 32px' }}>
        <div className="o-row" style={{ marginBottom: 16, justifyContent: 'space-between' }}>
          <div className="o-row">
            <div className="o-brand-mark" style={{ borderColor: 'var(--graphite)' }} aria-hidden />
            <strong style={{ fontSize: 18 }}>SteelConnect360</strong>
          </div>
          <Link href="/" style={{ fontSize: 13 }}>
            Back to SteelConnect360
          </Link>
        </div>
        <LegalText doc={doc} />
        <p className="faint" style={{ fontSize: 12, marginTop: 20, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <PolicyLinks />
        </p>
      </div>
    </main>
  );
}
