# EstateDesk CRM: setup guide

The CRM is its own module (`portals/crm`) with its own pages, tables and packages. It runs inside the
SteelConnect360 website, so it uses the same login, payments, hosting and security.

- Visitors start at `/start` and choose Manufacturing, Production or CRM.
- CRM landing page: `/crm`. CRM sign-in: `/crm/start`. The CRM itself: `/estatedesk`.
- Sign-in, payments, file storage and email use the accounts SteelConnect360 already has.

Do Part A once. Part B is done by each client, only for the sources they use.

## Part A. Put it live (you, once)

### 1. Update the database
Migrations `0052` (the CRM), `0053` (plans by size, property sites), `0054` (WhatsApp messages), `0055` (dirhams) and `0056` (projects and sites per person)
prepare the database. They only add, so run them before the new version goes live.
The GitHub deploy workflows run `pnpm db:migrate`, but only when the repository variable
`AWS_DEPLOY_ROLE_DEV` is set; without it they are skipped and you run it yourself. Set `DATABASE_OWNER_URL` as in `docs/AWS_SETUP.md`, then:

    pnpm db:migrate

Until this has run, CRM pages say they are not ready yet. Nothing else is affected.

### 2. Save one secret (for WhatsApp)
Clients' WhatsApp keys are stored encrypted. The secret is the one accounting uses. If you already ran
the script below, skip this step; it keeps an existing value.

    ./infra/scripts/put-accounting-secrets.sh dev

### 3. Check file uploads
Selfies go to the existing private S3 bucket. If uploads already work on your site (for example a
purchase quote), nothing is needed. If your web address is new, add it to `corsOrigins` in `infra` and
deploy that stack.

### 4. Check payments
CRM plans are paid through Razorpay, monthly or yearly. Follow `docs/RAZORPAY_SETUP.md` if it is not live
yet. Prices are in `portals/crm/src/packages.ts`, GST extra:

| Plan | People | Property sites | Monthly | Yearly |
|---|---|---|---|---|
| Starter | 3 | 1 | ₹4,137 | ₹41,364 |
| Professional | 8 | 3 | ₹11,032 | ₹1,10,304 |
| Enterprise | 20 | All | ₹25,180 | ₹2,51,760 |
| Each extra person | 1 | | ₹1,379 | ₹13,788 |
| Each extra person, Enterprise | 1 | | ₹809 | ₹8,088 |
| Each extra site | | 1 | ₹300 | ₹3,000 |

- Half of Leadrat's listed price in India at every team size they list (December 2026).
- A client keeps the price it registered at. To move one to the listed price: Super Admin, CRM, the client, Plan and price.
- The client picks people and sites; the cheapest plan is worked out for them.
- More people or sites: paid at once, less the unused days, and a new month or year starts.
- Fewer, or a switch between monthly and yearly: starts when the paid period ends.
- Under Super Admin, CRM, open the company and choose **Special price** to agree another price or size. That
  client then asks you for changes. Outside India you always set the price there.
- Old customers keep their price when you change this list, but they then count as a price set by hand.

### 5. Try it
1. Open your site in a private window and choose CRM.
2. Choose a plan, sign in with an email that has no company, and register a test company.
3. Sign in as Super Admin, choose **CRM** at the top of the menu and approve it. Set its stage to Live, or
   emails go only to test addresses.
4. Sign in as the owner again and press **Try it with sample data**.
5. On your phone, open Check-in and take a selfie. Allow the camera and location when asked.

### 6. Run it day to day (Super Admin, CRM)
- **Overview**: income a month, who needs you, and how far each client's set-up is.
- **Companies**: plan, price, people, property sites and leads of every client.
- **Property sites**: every connection, the ones with a problem first.
- **Add company**: the client, their plan, a special price, free days and set-up options in one form.
- On a company's page: change its plan, its working rules and its property sites, or press **Do it for them** to
  open the right page inside their CRM.

### 7. Add projects, units and prices (each client's admin)
Inside the CRM: Settings, **Projects and price list**, **Add project**. A new project stays hidden from the sales team
until it has units and prices and the admin chooses **Show to sales team**.

1. **Project details:** name, place, ready by.
2. **Towers and units:** draw one floor, front side and back side, for example 2BHK in front and 3BHK at the back. All
   floors are made from it. **Some floors are different** adds another layout, for example for the top floor. The next
   tower can start as a copy of one that exists.
3. **Prices:** a rate for the whole project, then for a type, a floor, a line or single units if they differ. A unit with
   its own price does not follow the project rate until it is set to **Use the project rate** again.
4. **Payment stages:** when the buyer pays. They must add up to 100%.

Sold units are never changed. Units on hold or with sales history cannot be removed, only marked not for sale.

## Part B. Connect lead sources (each client)

The same steps, with the client's own address and key ready to copy, are inside the CRM under
**Connect lead sources**.

| Source | What you need | Who charges |
|---|---|---|
| Enquiry page | Nothing. Share the link | Nobody |
| Open in WhatsApp (one buyer at a time) | WhatsApp on the phone or computer | Nobody |
| Excel or CSV | Leads, Import file | Nobody |
| Website form | A form with a webhook option | Your form plugin, if paid |
| Google Forms | A Google account | Nobody |
| Google Ads lead form | A Google Ads account | Google, for ads |
| Facebook and Instagram lead ads | Zapier, Make or Pabbly Connect | Meta for ads, and that tool |
| 99acres, Magicbricks, Housing.com | Your account manager there | The property site |
| WhatsApp inside the CRM | Meta Business account and a spare number | Meta, for messages |

### Website form
1. Open the form's settings and find Webhook.
2. Choose POST and paste the address from the CRM.
3. Send name, phone, email and message.
4. Submit the form once and look under Leads.

### Google Ads
1. Open the lead form asset, then **Export leads from Google Ads**, then **Other data integration options**.
2. Paste the webhook URL and the key from the CRM.
3. Click **Send test data**. A success message is enough; test data is not saved as a lead.

Google's help: https://support.google.com/google-ads/answer/16729613

### Facebook and Instagram
1. Make an account on Zapier, Make or Pabbly Connect.
2. Trigger: Facebook Lead Ads, new lead. Choose the page and the form.
3. Action: Webhook, POST, to the address from the CRM.
4. Match name and phone. Test, then switch it on.

A direct connection is possible later, but Meta must first review and approve an app.

### 99acres, Magicbricks and Housing.com
Also NoBroker, Square Yards, PropTiger, CommonFloor, or any other site.
1. Connect lead sources, Property sites, add the site. It gets its own address.
2. Copy the message there and send it to your account manager at the site.
3. When they send a lead named "Test Lead", the status changes to **Test arrived**. It is not saved in Leads.
4. Choose who gets these leads, and match the site's project names to yours.

A warning shows on the dashboard if nothing arrives within 3 days, if a connected site sends nothing for
7 days, or if leads come without a phone number. Whether a site can send leads depends on your plan with
them. If they cannot, download the Excel file and import it. Leads are accepted as JSON, form fields or in
the web address, one or up to 100 at a time.

**Lead extraction** (the CRM collects leads from 99acres or Housing.com by itself) is shown as "Coming
soon". It needs their API documents and access, which each site gives only to its customers.

### Bayut, Property Finder and Dubizzle (UAE clients)
The same steps. A client in the UAE sees these sites instead of the Indian ones.

## Clients in the UAE
A client who pays in dirhams (AED) gets the UAE plan, `/crm/uae`, and a CRM made for the UAE:

| Plan | People | Property sites | Paid monthly | Paid yearly |
|---|---|---|---|---|
| Starter | 3 | 1 | AED 252 | AED 2,520 |
| Professional | 8 | 3 | AED 672 | AED 6,720 |
| Enterprise | 20 | All | AED 1,680 | AED 16,800 |

That is AED 70 a person a month paid yearly. No Indian GST is added (export of services; ask your accountant).
Prices are in one place, `portals/crm/src/packages.ts`; the country's rules are in `portals/crm/src/market.ts`.

- Money is shown in AED, budgets as 850K or 1.5M, phone numbers as +971.
- VAT starts at 0% (the first sale of a new home is zero-rated) and the Land Department fee at 4% (Dubai). The
  client changes both under Settings, for example 5% VAT for offices and shops.
- To take payment, switch on **international payments** in Razorpay and ask them to allow AED. Subscriptions from
  abroad are paid by card only.
- A client can move between rupees and dirhams only before they have projects, so no price changes its meaning.

### WhatsApp messages included in the plan
| Plan | Messages a month | Most it can cost you, India (with GST) | UAE |
|---|---|---|---|
| Starter | 200 | about ₹27 | about AED 12 |
| Professional | 500 | about ₹68 | about AED 29 |
| Enterprise | 1,500 | about ₹204 | about AED 86 |
| Each extra person | 25 | about ₹3.50 | about AED 1.50 |

A reply or an update counts as 1. A marketing message counts as 8 in India and 4 in the UAE, because Meta charges
about ₹0.86 instead of ₹0.115, and about AED 0.21 instead of 0.058. The UAE rates come from resellers' pages, so
check Meta's current rate card before you promise more. The CRM reads from Meta how each message was billed, and
stops at the limit. Free messages go to numbers of the client's own country; others are written to with Open in
WhatsApp.

To switch it on for a client:
1. In SteelConnect360's own Meta Business account (with your payment method), follow the steps below with the
   client's number. Make one app for each client, because each app has one callback address.
2. In Super Admin, CRM, open the client, WhatsApp, **Connect a number for them**. The callback address and verify
   token are there too. You can also agree another amount of messages there.

Meta limits how many numbers a new business account may hold, and checks each display name. Before you do this for
many clients, ask Meta about becoming a Tech Provider or Solution Partner.

### WhatsApp Business with the client's own Meta account (Meta bills the client)
1. Get a phone number that is not used in any WhatsApp app.
2. At developers.facebook.com create an app with WhatsApp, linked to your Meta Business account.
3. Add the number and copy its **Phone number ID**.
4. In Business settings, System users, create a permanent token. The first token Meta shows expires quickly.
5. Copy the **App secret** from App settings, Basic.
6. Paste all three in the CRM and connect.
7. In WhatsApp, Configuration, paste the callback address and verify token from the CRM and subscribe to
   **messages**.
8. Add a payment method. To write first to a buyer, create a template in WhatsApp Manager, wait for
   approval, then enter its name under Message templates in the CRM.

Meta's guide: https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started

## Selfie check-in: what it does
One tap saves a photo, the server's time and the distance to the office. A manager or HR sees the photo next
to the name. It does not compare faces automatically, which keeps it free of a face-matching service. A phone's
location can be faked with special apps, so the photo is the main proof. Tell staff what is collected
and why before you switch it on. Photos stay until they are deleted from storage; there is no automatic clean-up yet.

## Tests
    pnpm --filter @orbit/portal-crm test

With `CRM_TEST_DB=1` and local database settings, it also tests double booking, lead privacy and webhook
signatures on a real database. Use a local database only: it leaves test companies behind.

## Who sees what

The company admin (Company admin > People and portals) and SteelConnect360 (Super Admin > a company > Manage people
and access) open a person and set, on one page: their details, the portals they open and their role in each, the CRM
projects and property sites they work with, and, for manufacturing companies, the project teams they are on. Ticking
several people changes them together.

- No limit set means every project and every property site, also ones added later.
- "Only these projects" hides the leads, units, bookings, payments, discounts and follow-ups of all others, in every
  list, page and download. A lead without a project stays visible to whoever has it.
- "Only leads from these sites" hides leads from the other property sites. Leads from the website, phone or walk-ins
  are not affected.
- New leads are given only to people who may open them.
- Company admins and management always see everything. Every change is in Change history.
