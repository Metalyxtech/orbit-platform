import { BILLING_CONTACT, LEGAL_ADDRESS, LEGAL_CONTACT, LEGAL_GSTIN, LEGAL_PHONE, LEGAL_PROVIDER, type LegalDocument } from './documents';

// Public business policies (Razorpay and customers read these before paying). Unlike the Terms and
// Privacy Policy nobody signs them, so changing the text needs no new version for people to sign.
// The Terms refer to them, so keep the refund rules here and in TERMS section 7 the same.

export type PolicyDocument = Pick<LegalDocument, 'title' | 'version' | 'effective' | 'intro' | 'sections'>;

const contactLine = `Email ${LEGAL_CONTACT}${LEGAL_PHONE ? `, phone ${LEGAL_PHONE}` : ''}`;

export const REFUNDS: PolicyDocument = {
  title: 'Cancellation and Refund Policy',
  version: '2026-12-07',
  effective: '7 December 2026',
  intro: `This policy explains how a SteelConnect360 subscription is cancelled and when payments are refunded. SteelConnect360 is operated by ${LEGAL_PROVIDER}. It forms part of the SteelConnect360 Terms and Conditions.`,
  sections: [
    {
      heading: '1. Free trial',
      body: ['Every new company starts with a free trial. No payment is taken during the trial, and nothing is charged if no plan is chosen before it ends.'],
    },
    {
      heading: '2. How to cancel',
      body: [
        'The company admin can cancel at any time in Company admin, Plan and billing, Cancel subscription, or by emailing ' + BILLING_CONTACT + ' from the company\'s registered email address.',
        'Cancellation stops all future charges, including UPI AutoPay and card mandates. The plan stays active until the end of the period already paid, and the company can keep using SteelConnect360 until then.',
        'A plan cancelled during its free trial is never charged.',
        'A "Yearly, paid monthly" plan is a fixed 12-month term and ends by itself after the 12th payment; it cannot be cancelled earlier.',
      ],
    },
    {
      heading: '3. When we refund',
      body: [
        'We refund the full amount if: you were charged twice for the same period; you were charged after cancelling; or the payment was taken but the plan could not be activated, or the Service was unavailable for most of the paid period because of a fault on our side.',
        'Otherwise fees for a billing period that has already started are not refunded, and part-used periods are not refunded pro rata.',
      ],
    },
    {
      heading: '4. How refunds are paid',
      body: [
        `Ask for a refund by emailing ${BILLING_CONTACT} with the company name and the payment reference from the invoice or the Billing history. We reply within 2 working days.`,
        'Approved refunds are paid to the original payment method through Razorpay within 5 to 7 working days. Your bank or card issuer may take a few more days to show it.',
      ],
    },
    {
      heading: '5. Contact',
      body: [`${contactLine}.${LEGAL_ADDRESS ? ` ${LEGAL_ADDRESS}.` : ''}`],
    },
  ],
};

export const DELIVERY: PolicyDocument = {
  title: 'Shipping and Delivery Policy',
  version: '2026-12-07',
  effective: '7 December 2026',
  intro: `SteelConnect360 is online software (software as a service) operated by ${LEGAL_PROVIDER}. Nothing physical is shipped. This policy explains how and when the service is delivered.`,
  sections: [
    {
      heading: '1. How it is delivered',
      body: [
        'The service is used in a web browser or as an installed web app on a phone, tablet or computer. There are no shipping charges and no delivery address is needed.',
      ],
    },
    {
      heading: '2. When it is delivered',
      body: [
        'Access starts as soon as the company account is created: the company admin receives a sign-in email and can add people straight away.',
        'A paid plan, extra seats or crew places apply as soon as Razorpay confirms the payment, usually within a few minutes. A payment confirmation and a GST invoice are emailed to the company.',
        'People added by the company admin receive their own sign-in email within minutes.',
      ],
    },
    {
      heading: '3. If something does not arrive',
      body: [
        `If a plan is not active within 24 hours of a successful payment, or an expected email does not arrive, contact us at ${BILLING_CONTACT}. We will activate the plan or refund the payment in full, as set out in the Cancellation and Refund Policy.`,
      ],
    },
    {
      heading: '4. Where we serve',
      body: ['SteelConnect360 is available to businesses in India and abroad. Prices are shown in Indian rupees for India and in US dollars or British pounds elsewhere.'],
    },
  ],
};

export const CONTACT: PolicyDocument = {
  title: 'Contact us',
  version: '2026-12-07',
  effective: '7 December 2026',
  intro: `SteelConnect360 is operated by ${LEGAL_PROVIDER}. We are happy to help with sales questions, billing, refunds, support and privacy requests.`,
  sections: [
    {
      heading: 'Business details',
      body: [
        `Legal name: ${LEGAL_PROVIDER}.`,
        ...(LEGAL_ADDRESS ? [`Registered office: ${LEGAL_ADDRESS}.`] : []),
        ...(LEGAL_GSTIN ? [`GSTIN: ${LEGAL_GSTIN}.`] : []),
      ],
    },
    {
      heading: 'Reach us',
      body: [
        `Email: ${LEGAL_CONTACT}.`,
        `Billing, payments, invoices and refunds: ${BILLING_CONTACT}.`,
        ...(LEGAL_PHONE ? [`Phone: ${LEGAL_PHONE}.`] : []),
        'We reply to every email within 2 working days.',
      ],
    },
    {
      heading: 'Billing and refunds',
      body: ['For a payment or refund question, include your company name and the payment reference from your invoice or Billing history. See the Cancellation and Refund Policy for how refunds work.'],
    },
  ],
};
