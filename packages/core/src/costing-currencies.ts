// Currencies a company can keep its project costs in, grouped by region (safe in client code).
// Amounts are never converted: pick the currency before entering costs, the same one Purchase uses.

export type CostCurrency = { code: string; name: string };

export const COST_CURRENCY_GROUPS: { region: string; list: CostCurrency[] }[] = [
  { region: 'Most used', list: [{ code: 'INR', name: 'Indian rupee' }, { code: 'USD', name: 'US dollar' }, { code: 'GBP', name: 'British pound' }, { code: 'EUR', name: 'Euro' }] },
  {
    region: 'Middle East',
    list: [
      { code: 'AED', name: 'UAE dirham' },
      { code: 'SAR', name: 'Saudi riyal' },
      { code: 'QAR', name: 'Qatari riyal' },
      { code: 'OMR', name: 'Omani rial' },
      { code: 'KWD', name: 'Kuwaiti dinar' },
      { code: 'BHD', name: 'Bahraini dinar' },
      { code: 'JOD', name: 'Jordanian dinar' },
      { code: 'EGP', name: 'Egyptian pound' },
      { code: 'TRY', name: 'Turkish lira' },
    ],
  },
  {
    region: 'South Asia',
    list: [
      { code: 'LKR', name: 'Sri Lankan rupee' },
      { code: 'BDT', name: 'Bangladeshi taka' },
      { code: 'NPR', name: 'Nepalese rupee' },
      { code: 'PKR', name: 'Pakistani rupee' },
      { code: 'MVR', name: 'Maldivian rufiyaa' },
    ],
  },
  {
    region: 'East and Southeast Asia',
    list: [
      { code: 'SGD', name: 'Singapore dollar' },
      { code: 'MYR', name: 'Malaysian ringgit' },
      { code: 'IDR', name: 'Indonesian rupiah' },
      { code: 'THB', name: 'Thai baht' },
      { code: 'VND', name: 'Vietnamese dong' },
      { code: 'PHP', name: 'Philippine peso' },
      { code: 'CNY', name: 'Chinese yuan' },
      { code: 'HKD', name: 'Hong Kong dollar' },
      { code: 'JPY', name: 'Japanese yen' },
      { code: 'KRW', name: 'South Korean won' },
    ],
  },
  {
    region: 'Europe',
    list: [
      { code: 'CHF', name: 'Swiss franc' },
      { code: 'SEK', name: 'Swedish krona' },
      { code: 'NOK', name: 'Norwegian krone' },
      { code: 'DKK', name: 'Danish krone' },
      { code: 'PLN', name: 'Polish zloty' },
    ],
  },
  {
    region: 'Africa',
    list: [
      { code: 'ZAR', name: 'South African rand' },
      { code: 'NGN', name: 'Nigerian naira' },
      { code: 'KES', name: 'Kenyan shilling' },
      { code: 'GHS', name: 'Ghanaian cedi' },
      { code: 'TZS', name: 'Tanzanian shilling' },
      { code: 'UGX', name: 'Ugandan shilling' },
      { code: 'MAD', name: 'Moroccan dirham' },
    ],
  },
  {
    region: 'Americas and Oceania',
    list: [
      { code: 'CAD', name: 'Canadian dollar' },
      { code: 'AUD', name: 'Australian dollar' },
      { code: 'NZD', name: 'New Zealand dollar' },
      { code: 'MXN', name: 'Mexican peso' },
      { code: 'BRL', name: 'Brazilian real' },
    ],
  },
];

export const COST_CURRENCY_CODES = new Set(COST_CURRENCY_GROUPS.flatMap((g) => g.list.map((c) => c.code)));
