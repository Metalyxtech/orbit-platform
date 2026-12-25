-- CRM clients in the UAE pay in dirhams.
ALTER TABLE company_billing DROP CONSTRAINT IF EXISTS company_billing_currency_check;
--> statement-breakpoint
ALTER TABLE company_billing ADD CONSTRAINT company_billing_currency_check CHECK (currency IN ('INR', 'USD', 'GBP', 'AED'));
