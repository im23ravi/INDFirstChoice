import { eq } from 'drizzle-orm';
import { DEFAULT_SUPPORT_EMAIL, DEFAULT_SUPPORT_PHONE } from '../utils/contact.ts';
import { RETURN_NOTE } from '../utils/page-text.ts';
import { backupIfDue } from '../lib/backup.ts';
import { db } from './index.ts';
import { cmsPages, products, siteSettings } from './schema.ts';

const KEY = 'store_policies_replaced';

/*
 * The store's policies, taken from the owner's other store (machinewalah.in) and changed where this store works
 * differently. See src/utils/page-text.ts for the marks and the {{details}}.
 */
export const STORE_POLICIES = [
  {
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    metaTitle: 'Privacy Policy | IND First Choice',
    metaDescription: 'How IND First Choice collects, uses and protects your personal data, which cookies are used, and your rights.',
    content: `This policy explains how {{legalName}} ("we"), which runs this website, collects, uses and protects your personal data, in line with the Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000.

## Data we collect
- Contact details: name, mobile number and email address
- Addresses: delivery and billing addresses; GSTIN and business name for business purchases
- Orders and payments: what you ordered, invoices, payment status and the payment reference from our gateway. We do not receive or store card, UPI PIN or net-banking details.
- Enquiries: quotation and callback requests, and any purchase order file you attach
- Support and claims: support tickets, messages, and the photos or videos you send us for a claim
- Technical data: IP address, browser and sign-in records, used for security and to prevent fraud and abuse
- How you found us: for up to 30 days we remember which website, search or campaign brought you here, and save it with your order or enquiry. This tells us which advertising works.
- Cart, wishlist, recently viewed products and the delivery PIN code you enter (kept in your browser)

## How we use it
To create your account and sign you in (one-time codes on WhatsApp, or Google sign-in), take and deliver orders, issue GST invoices and credit notes, process payments and refunds, answer enquiries, give support and warranty service, prevent fraud, and meet tax and legal obligations. We send promotional messages only if you have subscribed or agreed, and you can withdraw that consent at any time.

## Who we share it with
Only as needed for these purposes:
- our payment gateways, Razorpay and PhonePe (payments and refunds)
- Delhivery and other transport partners (delivery)
- WhatsApp (Meta), Google and our email provider (sign-in, order and support messages)
- our server host
- tax and other authorities when the law requires

We do not sell your personal data.

## Cookies, ads and measurement
We always use the cookie needed to keep you signed in, and your browser's storage for the cart and the other items listed above.

Only if you choose "Accept" in the cookie notice, we use advertising and measurement tools of Meta (Facebook and Instagram) and Google. They set cookies and learn which products you view, add to the cart, enquire about or buy. For orders and enquiries we may also send Meta your email and phone number in scrambled (hashed) form, so that it can match the sale to an ad. If you choose "Decline", none of this happens and the store works the same.

To change your choice, open "Ad & Cookie Choices" at the bottom of any page. It is shown while these tools are in use.

## How long we keep it
Invoices and order records are kept for as long as GST and other laws require (currently 72 months from the due date of the annual return for that year). Other account data is kept while your account is active and deleted or anonymised on request, unless the law requires us to keep it. Automatic backup copies are kept for up to one year.

## Security
The website uses HTTPS. Staff access is limited by role and important changes are logged. Payment card data never reaches our servers.

## Your rights
You may ask for a summary of your personal data, correct or complete it, ask us to erase it (subject to legal record-keeping), withdraw consent, nominate another person to exercise your rights, and raise a grievance. Contact our Grievance Officer (see [Grievance Redressal](/grievance-redressal)). If you are not satisfied, you may approach the Data Protection Board of India.

## Children
Our products are for adults. Please do not use the website if you are under 18, except with the involvement of a parent or guardian.

## Changes
We may update this policy; the latest version is published on this page with its date.`,
  },
  {
    slug: 'terms-conditions',
    title: 'Terms & Conditions',
    metaTitle: 'Terms & Conditions | IND First Choice',
    metaDescription: 'The terms that apply to every purchase from IND First Choice: orders, prices, payment, delivery, safe use and jurisdiction.',
    content: `These terms apply to every purchase on this website. By placing an order you accept them, together with the policies they refer to: [Payment](/payment-policy), [Shipping & Delivery](/shipping-policy), [Cancellation](/cancellation-policy), [Return & Refund](/return-policy), [Warranty & Service](/warranty-policy), [Privacy](/privacy-policy) and [Grievance Redressal](/grievance-redressal).

## 1. About us
This website is operated by {{legalName}}, {{address}} (GSTIN {{gstin}}). We sell directly to customers; we are not a marketplace for other sellers. All transactions are subject to applicable Indian law.

## 2. Who can buy
You must be legally able to enter into a binding contract under Indian law. You are responsible for giving correct contact, billing and delivery details, and a correct GSTIN if you want a business invoice. We may verify an order where reasonably necessary to prevent fraud.

## 3. Product information
We aim to describe every product accurately: specifications, photographs, technical details and uses. Before you buy, please check:
- load capacity and rated limits
- motor power and power supply (voltage, phase)
- dimensions and weight
- operating and installation requirements
- intended application
- included components and accessories
- warranty

Minor cosmetic differences that do not affect the agreed specifications, function or quality may occur. Our technical team will help you choose the right product before you order.

## 4. Prices and offers
Prices are in Indian Rupees and include GST. {{deliveryCharges}} The final amount, taxes and any optional service you choose are shown before you pay. We do not add hidden charges or pre-select paid options. A price change applies to future orders, not to orders already confirmed.

## 5. Orders
An order is confirmed after the payment due at checkout is verified, subject to stock and delivery availability. If we cannot fulfil a confirmed order, we will tell you and refund the amount paid. Bulk and customised orders may have their own pricing, production time and technical conditions, which we will share before you confirm.

## 6. Payment, delivery, cancellation, returns and warranty
These are explained in the policies linked above. In short:
- {{codTerms}}
- {{advanceTerms}}
- Ready stock is dispatched from Kanpur within 24 to 48 hours after the payment due before dispatch is received.
- There are no returns for change of mind or wrong selection.
- Damage, a wrong or defective item and missing parts must be reported within 3 days of delivery.
- Warranty depends on the product.

## 7. Safe use of machinery
You must operate machinery within its rated capacity, following the operating instructions and applicable safety rules. You are responsible for:
- proper installation and suitable electrical connections
- qualified operators and suitable personal protective equipment
- regular inspection and maintenance
- staying within the rated load
- a safe workplace

Lifting equipment must never be used to lift people unless it is specifically designed and approved for that. Stop using a machine if you notice abnormal noise, overheating, structural damage or any other unsafe condition, and contact us.

## 8. Fair use and fraud prevention
We may investigate reasonably suspected fraudulent orders, fabricated claims, manipulated evidence, product substitution or abuse of the website. Verified fraud may lead to rejection of the claim, restriction of the account or legal action. Genuine complaints are always assessed fairly.

## 9. Website use and intellectual property
Do not misuse the website, interfere with its operation, attempt unauthorised access or use it for unlawful purposes. Designs, trademarks, photographs and descriptions on the website are owned by or licensed to us and are protected by law.

## 10. Limitation of liability
To the extent permitted by law, we are not responsible for loss caused solely by proven customer negligence, improper operation, unauthorised modification or use outside the agreed specifications. Nothing in these terms limits rights that cannot legally be limited, including rights relating to defective products, product liability, negligence, personal injury or fraud.

## 11. Force majeure
Events beyond reasonable control (natural disasters, transport disruption, government restrictions, severe weather) may delay performance. We will take reasonable steps to limit the disruption and tell you about material delays. Refunds and other legal obligations continue to apply.

## 12. Your statutory rights
Nothing in these terms or our policies takes away the rights you have under the Consumer Protection Act, 2019 and other applicable law.

## 13. Governing law and jurisdiction
These terms are governed by the laws of India. Subject to mandatory rules on jurisdiction, disputes may be brought before the competent courts at Kanpur, Uttar Pradesh. Consumers may always approach the consumer commissions or other authorities that have jurisdiction under applicable law.

## 14. Changes to these terms
We may update these terms for operational, regulatory or legal reasons. The updated version is published here with its date. Changes do not take away rights from orders already confirmed.

## Legal support
For legal matters, formal legal notices and legal correspondence, please contact our legal representative.
- Legal advisor: {{legalAdvisor}}
- Contact number: {{phone}}
- Office address: {{legalAdvisorAddress}}
- Jurisdiction: Kanpur, Uttar Pradesh, subject to applicable statutory jurisdiction and consumer rights

For general complaints, orders, returns, refunds and warranty help, please [contact Customer Support](/contact-us).`,
  },
  {
    slug: 'shipping-policy',
    title: 'Shipping & Delivery Policy',
    metaTitle: 'Shipping & Delivery Policy | IND First Choice',
    metaDescription: 'Where we deliver, dispatch time from Kanpur, delivery charges, unloading, and what to check when your machine arrives.',
    content: `## Where we deliver
We deliver to serviceable PIN codes across India. All orders are dispatched from our warehouse in Kanpur, Uttar Pradesh. Check delivery for your PIN code on any product page or at checkout.

## Delivery charges
{{deliveryCharges}} Unloading, special handling, installation and other optional services are not included unless stated. Some remote (out-of-delivery-area) locations may take longer; any extra charge is told to you and needs your approval before dispatch.

## Dispatch time
Ready-stock products are normally dispatched within 24 to 48 hours after the order is confirmed and the payment due before dispatch is received. Customised products, special orders and products that need preparation have their own dispatch time, which we tell you. Dispatch time and delivery time are different: the delivery time depends on your location and the transporter.

## How we deliver
Depending on size, weight, location and transport availability, we deliver by:
- doorstep delivery, or
- delivery to the transport company's godown near you, from where you collect the consignment.

We tell you the method before dispatch. Heavy machinery travels by freight (for example Delhivery). [Track Order](/track-order) and My Orders show the LR or tracking number once the shipment is booked. Consignments above ₹50,000 travel with an e-way bill as GST law requires.

## Unloading
Where unloading is not included, please arrange suitable manpower or lifting equipment to unload heavy machinery.

## Check at delivery
Inspect the outer packaging when the shipment arrives. If you see damage:
- photograph the packaging and the shipment
- write the damage on the delivery receipt (POD) wherever possible
- contact us promptly on {{phone}}, and in any case within 3 days of delivery

Signing the delivery receipt does not by itself give up valid claims for hidden damage, defects or other rights protected by law. See the [Return & Refund Policy](/return-policy).

## Refused or undeliverable shipments
If a correctly supplied shipment is refused without a valid reason, or cannot be delivered because of a wrong address or nobody being available, it returns to us. The documented freight is then deducted from any refund (see the [Cancellation Policy](/cancellation-policy)). A refusal because of damage or a wrong item is handled as a claim.

## Delays
Delivery can be affected by transport disruption, weather, road restrictions or other events beyond reasonable control. We will help resolve delivery problems, and your statutory remedies for delayed or failed delivery remain.`,
  },
  {
    slug: 'cancellation-policy',
    title: 'Cancellation Policy',
    metaTitle: 'Cancellation Policy | IND First Choice',
    metaDescription: 'How to cancel an IND First Choice order before or after dispatch, and when the refund is started.',
    content: `## Before dispatch
You can cancel an order before it is dispatched and get a full refund of the amount paid. Cancel it yourself in My Orders until it is ready to dispatch; after that, call us on {{phone}}.

## After dispatch
If you choose to cancel after dispatch, the actual, documented transport cost may be deducted from your refund, where the law allows. No deduction applies when the cancellation is due to our fault, a wrong item, a defect, transit damage or another reason protected by law.

## Refused delivery
If you refuse a correctly supplied shipment without a legally valid reason, the documented freight (to you and back) may be deducted from the refund. A refusal because of damage, a wrong item or another protected reason is assessed as a claim instead.

## If we cancel
We may cancel an order we cannot fulfil (for example stock, delivery area or a clear pricing error) and refund the full amount paid. If we cancel a confirmed order on our own, we will bear equivalent cancellation charges where the law requires.

## Refund timing
Approved refunds are started within 3 to 5 business days to the original payment method. If an invoice was issued, a GST credit note is issued with the refund. See the [Return & Refund Policy](/return-policy).`,
  },
  {
    slug: 'return-policy',
    title: 'Return & Refund Policy',
    metaTitle: 'Return & Refund Policy | IND First Choice',
    metaDescription: 'Report damaged, wrong, defective or incomplete deliveries within 3 days. When returns are accepted and how refunds are paid.',
    content: `## Report within 3 days
Please raise a return or replacement request within 3 calendar days of delivery: use My Orders on the website, or call us on {{phone}}. Send your order number, photos and, if you have one, a video on WhatsApp or to {{email}}. This 3-day period does not limit warranty claims or your statutory consumer rights.

## When you can raise a claim
- You received a different product from the one you ordered
- The product was damaged in transit
- The product has a manufacturing defect or does not work
- Components or accessories are missing
- The product is materially different from the agreed specifications

We assess every claim on its facts, the product's condition and the evidence, and give a suitable remedy: replacement parts, technical help, repair, replacement of the product, or a full or partial refund where applicable and lawful.

## When returns are not accepted
- Change of mind: we do not accept returns because you no longer need the product or prefer another model.
- Wrong selection by the customer: if you chose the wrong product, model, capacity or specification yourself, a return is not accepted. This does not apply if the wrong choice was caused by materially inaccurate product information or advice from us.
- Used products: products that have been used, installed or operated cannot be returned for change of mind. Manufacturing defects, warranty claims and statutory remedies still apply.
- Bulk and customised orders: no change-of-mind returns; genuine claims for defects or wrong supply are unaffected.

## Wrong product sent by us
If we dispatched a product different from your confirmed order, you may choose a replacement or a refund. We bear the reasonable return transport cost. Please keep the product, packaging and accessories for verification.

## Transit damage
Send photos, videos and your order number. After assessment we provide a suitable remedy. You will not have to pay for fixing damage caused by us or our transport partner where the law puts that cost on us.

## Missing parts and accessories
Contact us with your order number. We verify the claim from shipment records, photos, videos and other evidence, and supply or otherwise resolve verified missing items.

## Unboxing video
We strongly recommend a clear, continuous video while opening the shipment, showing the shipping label, the outer packaging, the opening, the product's condition, the accessories and any damage or missing items. We may ask for it when assessing a claim. Other credible evidence (photos, delivery records, inspection reports) is also considered: not having a video does not by itself reject a genuine claim.

## Return transport
If a return is exceptionally approved for a reason on your side, reasonable transport cost may be payable by you where the law allows. Returns due to a wrong item, a covered defect, transit damage caused by us or another protected reason are handled as consumer law requires. Please arrange every return with our support team first.

## Refunds
Approved refunds are started within 3 to 5 business days of approval and any reasonably necessary checks, normally to the original payment method (or another agreed authorised method). Your bank or payment provider may take extra time to credit it. For financed orders, the refund and loan adjustment follow the lender's process. A GST credit note is issued against the invoice.`,
  },
  {
    slug: 'warranty-policy',
    title: 'Warranty & Service Policy',
    metaTitle: 'Warranty & Service Policy | IND First Choice',
    metaDescription: 'What the warranty covers, how to claim, workshop repair, paid technician visits, installation and spare parts.',
    content: `## Warranty
Warranty period and coverage depend on the product, model and manufacturer. They are shown on the product page, the warranty document or your order information before you buy. Keep your invoice and warranty documents.

Depending on the product's warranty, it may cover:
- manufacturing defects
- covered motor defects
- covered electrical or mechanical parts
- other parts expressly covered

Warranty is limited to the terms of the product you bought, without affecting your statutory rights.

## Not covered by warranty
Warranty may not cover damage caused by:
- overloading beyond the rated capacity
- incorrect operation
- improper installation
- wrong electrical supply or voltage
- unauthorised modification
- improper maintenance
- accidental damage after delivery
- normal wear and tear
- negligence or misuse
- unauthorised repairs that caused the defect

Exclusions are applied after a reasonable technical assessment of the actual cause of failure.

## How to claim
Raise a [support ticket](/support) or call us on {{phone}} with your order number, photos or videos and a description of the problem. Please speak to us before sending a machine for repair.

## Workshop repair
We provide workshop repair for supported products. Repairs under warranty follow the warranty terms. Out-of-warranty repairs, replacement parts and extra services may be charged; we tell you the cost before any chargeable work. The workshop address is given when the repair is booked.

## Transport for warranty repairs
For contractual warranty service you are generally responsible for transporting the machine to and from our workshop, where this has been disclosed and is lawful. Where the law requires us to bear the transport cost, we will.

## On-site technician (paid)
A technician visit is available as a paid service, subject to location, the product and technician availability. Charges may include the visit, travel, labour, stay where needed and parts not covered by warranty. We confirm the charges and scope before booking. This does not replace any service expressly included at purchase.

## Installation and assembly (paid)
We offer paid installation and assembly for supported machinery, subject to availability. Some products are delivered in parts for assembly, which we disclose before purchase. Follow the supplied instructions and safety requirements; heavy industrial equipment should be installed by qualified people. Installation is charged separately unless the product page says it is included.

## Spare parts (paid)
Spare parts are available for supported products, subject to stock and compatibility. Send the machine model, specifications and photos when you ask. Parts covered by warranty are handled under the warranty. We share the price and delivery time before you buy.

## Technical support
We help by phone, WhatsApp, email and video call with operation, installation guidance, basic troubleshooting, maintenance and identifying spare parts. Remote help does not replace an on-site inspection where one is needed for safe operation.`,
  },
  {
    slug: 'payment-policy',
    title: 'Payment & Finance Policy',
    metaTitle: 'Payment & Finance Policy | IND First Choice',
    metaDescription: 'Ways to pay, Cash on Delivery, bank transfer, EMI and GST invoices at IND First Choice.',
    content: `## Ways to pay
Pay online at checkout using the methods shown there, such as UPI, debit and credit cards and net banking. Payments are processed securely by our payment gateway: we never see or store your card details. An order is marked paid only after the gateway confirms the payment to our server.

For orders placed with our team, you may also pay by bank transfer, only to the bank account printed on our quotation or invoice in the name of IND First Choice. We will never ask you to pay a personal account. If in doubt, call us on {{phone}} before paying.

## Advance booking
{{advanceTerms}}

## Cash on Delivery
{{codTerms}}

## Bulk and customised orders
The advance and the balance for bulk and customised orders are written on our quotation. [Ask for a quotation](/bulk-orders).

## EMI and finance
EMI and finance may be available on eligible orders through the lending partners of our payment gateway. Approval depends on your eligibility and the lender's assessment and documents. Interest, processing fees and repayment terms are set and shown by the lender. We cannot guarantee approval.

## GST invoice
A GST invoice is issued for every completed sale. Business customers must enter a correct GSTIN and billing name before the invoice is made. Your invoice is available in My Orders.

## Refunds
Refunds are explained in the [Return & Refund Policy](/return-policy) and the [Cancellation Policy](/cancellation-policy).`,
  },
  {
    slug: 'grievance-redressal',
    title: 'Grievance Redressal',
    metaTitle: 'Grievance Redressal | IND First Choice',
    metaDescription: 'How to contact the Grievance Officer of IND First Choice, how fast complaints are handled, and the National Consumer Helpline.',
    content: `We want every problem resolved quickly. Please contact Customer Support first (see [Contact Us](/contact-us)). If your complaint is not resolved, write to our Grievance Officer.

## Grievance Officer
- Name: {{grievanceOfficer}}
- Phone: {{phone}}
- Email: {{email}}
- Hours: {{hours}}
- Address: {{legalName}}, {{address}}

The Grievance Officer also handles requests and complaints about personal data (see the [Privacy Policy](/privacy-policy)).

## How we handle a complaint
- Every complaint gets a reference number. A [support ticket](/support) shows its number when you send it, and if you are signed in, My Account shows the complaint and our reply. For a complaint by phone or email we send you the reference number and a copy of the complaint as recorded.
- We acknowledge your complaint within 48 hours and resolve it within one month of receipt.
- Orders, payments, refunds, warranty, delivery and technical support are all covered.

## National Consumer Helpline
You can also contact the Government of India's National Consumer Helpline: call 1915 or 1800-11-4000, or visit [consumerhelpline.gov.in](https://consumerhelpline.gov.in). Consumer complaints can be filed with the consumer commissions at [e-jagriti.gov.in](https://e-jagriti.gov.in).

This policy follows the Consumer Protection (E-Commerce) Rules, 2020 (as amended) and the Information Technology Act, 2000.`,
  },
];

const OLD_RETURN_NOTE = '7-Day replacement for transit damage or manufacturing defects.';

/** Contact details that the contact page used to spell out. */
const CONTACT_MARKS = [
  [DEFAULT_SUPPORT_PHONE, '{{phone}}'],
  [DEFAULT_SUPPORT_EMAIL, '{{email}}'],
  ['GSTIN: 09AMYPY1484G2Z1', 'GSTIN: {{gstin}}'],
  ['166 B, E-2, KVS, Dada Nagar, Kanpur, Uttar Pradesh, 208022', '{{address}}'],
  ['Monday to Saturday, 9:00 AM – 7:00 PM IST', '{{hours}}'],
];

/**
 * Replaces the policies of a store set up earlier and adds the missing ones, as the owner asked.
 *
 * Runs once per database, so what the admin writes afterwards is kept. It makes its own backup first, because the
 * one at startup is skipped when the last is a few hours old. Without a backup nothing is replaced.
 */
export async function replaceStorePolicies(): Promise<void> {
  const done = await db.select().from(siteSettings).where(eq(siteSettings.key, KEY)).limit(1);
  if (done.length > 0) return;
  await backupIfDue(60_000);

  await db.transaction(async (tx) => {
    for (const { slug, ...page } of STORE_POLICIES) {
      await tx
        .insert(cmsPages)
        .values({ slug, ...page })
        .onConflictDoUpdate({ target: cmsPages.slug, set: { ...page, updatedAt: new Date() } });
    }

    const [contact] = await tx.select().from(cmsPages).where(eq(cmsPages.slug, 'contact-us')).limit(1);
    if (contact) {
      const content = CONTACT_MARKS.reduce((text, [from, to]) => text.replaceAll(from, to), contact.content);
      await tx.update(cmsPages).set({ content }).where(eq(cmsPages.id, contact.id));
    }

    // The new terms say that this is not a marketplace
    const [about] = await tx.select().from(cmsPages).where(eq(cmsPages.slug, 'about-us')).limit(1);
    if (about) {
      await tx
        .update(cmsPages)
        .set({
          content: about.content.replace('lifting hardware brand & marketplace built', 'lifting hardware brand built'),
          metaDescription: about.metaDescription.replace('industrial equipment marketplace,', 'industrial equipment,'),
        })
        .where(eq(cmsPages.id, about.id));
    }

    await tx.update(products).set({ returnPolicyInfo: RETURN_NOTE }).where(eq(products.returnPolicyInfo, OLD_RETURN_NOTE));
    await tx.insert(siteSettings).values({ key: KEY, value: {} });
  });
}
