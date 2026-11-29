'use client';
import { Button, Icon } from '@orbit/ui';

/** Opens the browser's print dialog: "Save as PDF" gives the invoice as a PDF file. */
export function PrintButton() {
  return (
    <Button size="small" variant="primary" onClick={() => window.print()}>
      <Icon name="download" size={14} /> Download PDF
    </Button>
  );
}
