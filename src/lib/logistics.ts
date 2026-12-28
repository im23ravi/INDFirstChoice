import { paymentMode } from './gateways.ts';
import { locatePin } from './pincodes.ts';
import { isTestMode } from './runtime.ts';

export interface ServiceabilityResult {
  pincode: string;
  serviceable: boolean;
  /** False when neither India Post's list nor Delhivery knows the PIN code; city and state are then placeholders. */
  located: boolean;
  city: string;
  state: string;
  zone: string;
  estimatedDays: string;
  codAvailable: boolean;
  shippingInr: number;
  carrier: string;
  mode: 'delhivery_live' | 'calculated_zone_table';
}

const PIN_PREFIX_MAP: Record<string, { city: string; state: string; zone: string; days: string; baseRate: number }> = {
  '11': { city: 'New Delhi', state: 'Delhi', zone: 'Metro North', days: '2–3 business days', baseRate: 450 },
  '12': { city: 'Gurugram / Faridabad', state: 'Haryana', zone: 'NCR Industrial', days: '2–3 business days', baseRate: 450 },
  '14': { city: 'Ludhiana', state: 'Punjab', zone: 'North Tier-1', days: '3–4 business days', baseRate: 620 },
  '20': { city: 'Noida / Ghaziabad', state: 'Uttar Pradesh', zone: 'NCR Industrial', days: '2–3 business days', baseRate: 480 },
  '30': { city: 'Jaipur', state: 'Rajasthan', zone: 'West-North', days: '3–4 business days', baseRate: 650 },
  '38': { city: 'Ahmedabad', state: 'Gujarat', zone: 'West Industrial', days: '2–3 business days', baseRate: 420 },
  '39': { city: 'Surat / Vadodara', state: 'Gujarat', zone: 'West Industrial', days: '2–3 business days', baseRate: 440 },
  '40': { city: 'Mumbai / Navi Mumbai', state: 'Maharashtra', zone: 'Metro West', days: '1–2 business days', baseRate: 280 },
  '41': { city: 'Pune / Chakan', state: 'Maharashtra', zone: 'West Industrial', days: '1–2 business days', baseRate: 320 },
  '42': { city: 'Bhiwandi / Thane', state: 'Maharashtra', zone: 'Origin Hub', days: '1–2 business days', baseRate: 250 },
  '44': { city: 'Nagpur', state: 'Maharashtra', zone: 'Central India', days: '3–4 business days', baseRate: 580 },
  '45': { city: 'Indore', state: 'Madhya Pradesh', zone: 'Central India', days: '3–4 business days', baseRate: 590 },
  '50': { city: 'Hyderabad', state: 'Telangana', zone: 'Metro South', days: '2–4 business days', baseRate: 520 },
  '56': { city: 'Bengaluru', state: 'Karnataka', zone: 'Metro South', days: '2–3 business days', baseRate: 480 },
  '60': { city: 'Chennai', state: 'Tamil Nadu', zone: 'Metro South', days: '2–4 business days', baseRate: 510 },
  '64': { city: 'Coimbatore', state: 'Tamil Nadu', zone: 'South Industrial', days: '3–5 business days', baseRate: 640 },
  '68': { city: 'Kochi', state: 'Kerala', zone: 'South Coastal', days: '4–5 business days', baseRate: 780 },
  '70': { city: 'Kolkata', state: 'West Bengal', zone: 'Metro East', days: '3–5 business days', baseRate: 680 },
  '75': { city: 'Bhubaneswar', state: 'Odisha', zone: 'East Corridor', days: '4–6 business days', baseRate: 790 },
  '78': { city: 'Guwahati', state: 'Assam', zone: 'North East', days: '6–8 business days', baseRate: 1250 },
  '80': { city: 'Patna', state: 'Bihar', zone: 'East Corridor', days: '4–6 business days', baseRate: 820 },
};

export async function checkPinServiceability(
  pincode: string,
  totalWeightKg = 15,
  orderTotalInr = 10000,
  freeThreshold = 0, // 0 = free delivery on every order
  codMaxInr = 75000, // 0 = no cash on delivery
): Promise<ServiceabilityResult> {
  const cleanPin = pincode.replace(/\D/g, '').slice(0, 6);
  if (!/^[1-9][0-9]{5}$/.test(cleanPin)) {
    throw new Error('Enter a valid 6-digit Indian PIN code.');
  }

  const delhiveryToken = process.env['DELHIVERY_API_TOKEN'];
  const prefix = cleanPin.slice(0, 2);
  const zoneInfo = PIN_PREFIX_MAP[prefix] ?? {
    city: `PIN ${cleanPin} Region`,
    state: 'India',
    zone: 'PAN India Surface',
    days: '4–6 business days',
    baseRate: 750,
  };

  // The zone table only knows the biggest city of a region, so the place itself comes from the PIN code list
  const place = locatePin(cleanPin);
  const city = place?.city || zoneInfo.city;
  const state = place?.state || zoneInfo.state;

  const weightUnits = Math.max(1, Math.ceil(totalWeightKg / 10));
  const calculatedFreight =
    freeThreshold <= 0 || (orderTotalInr >= freeThreshold && totalWeightKg < 50)
      ? 0
      : zoneInfo.baseRate + (weightUnits - 1) * 180;

  let serviceable = true;
  if (delhiveryToken) {
    try {
      const resp = await fetch(
        `https://track.delhivery.com/c/api/pin-codes/json/?filter_codes=${cleanPin}`,
        {
          headers: { Authorization: `Token ${delhiveryToken}` },
          signal: AbortSignal.timeout(5000),
        },
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          delivery_codes?: Array<{
            postal_code?: {
              pin: number;
              city: string;
              state_code: string;
              cod: string;
              pre_paid: string;
            };
          }>;
        };
        const rec = data.delivery_codes?.[0]?.postal_code;
        if (rec) {
          return {
            pincode: cleanPin,
            located: true,
            serviceable: rec.pre_paid === 'Y' || rec.cod === 'Y',
            city: place?.city || rec.city || zoneInfo.city,
            state: place?.state || rec.state_code || zoneInfo.state,
            zone: zoneInfo.zone,
            estimatedDays: zoneInfo.days,
            codAvailable: rec.cod === 'Y' && orderTotalInr <= codMaxInr,
            shippingInr: calculatedFreight,
            carrier: totalWeightKg >= 40 ? 'Delhivery Heavy Surface' : 'Delhivery Surface',
            mode: 'delhivery_live',
          };
        }
        // Delhivery answers with an empty list for a PIN code it does not deliver to
        if (data.delivery_codes?.length === 0) serviceable = false;
      }
    } catch (err) {
      console.warn('Delhivery live API check fell back to zone table:', err);
    }
  }

  return {
    pincode: cleanPin,
    located: place !== null,
    serviceable,
    city,
    state,
    zone: zoneInfo.zone,
    estimatedDays: zoneInfo.days,
    codAvailable: serviceable && orderTotalInr <= codMaxInr,
    shippingInr: calculatedFreight,
    carrier: totalWeightKg >= 40 ? 'Delhivery Heavy Surface' : 'Delhivery Surface',
    mode: 'calculated_zone_table',
  };
}

export function delhiveryConfigured(): boolean {
  return Boolean(process.env['DELHIVERY_API_TOKEN']);
}

/**
 * A Delhivery token always books real pickups, so while payments are not real
 * the token is used only for PIN code checks.
 */
export function delhiveryBookingEnabled(): boolean {
  return delhiveryConfigured() && !(isTestMode() && paymentMode() !== 'live') && paymentMode() !== 'test';
}

/** Books a real shipment and returns its waybill. Throws when Delhivery doesn't issue one, so a number is never made up. */
export async function createDelhiveryShipment(params: {
  orderNumber: string;
  customerName: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  isCod: boolean;
  codAmountInr: number;
  totalInr: number;
  weightKg: number;
}): Promise<string> {
  const payload = new URLSearchParams({
    format: 'json',
    data: JSON.stringify({
      shipments: [
        {
          name: params.customerName,
          add: params.address,
          pin: params.pincode,
          city: params.city,
          state: params.state,
          country: 'India',
          phone: params.phone,
          order: params.orderNumber,
          payment_mode: params.isCod ? 'COD' : 'Prepaid',
          cod_amount: params.isCod ? String(params.codAmountInr) : '0',
          total_amount: String(params.totalInr),
          weight: String(params.weightKg * 1000),
          shipping_mode: 'Surface',
        },
      ],
      pickup_location: { name: process.env['DELHIVERY_PICKUP_NAME'] || 'IND First Choice Primary Hub' },
    }),
  });
  const resp = await fetch('https://track.delhivery.com/api/cmu/create.json', {
    method: 'POST',
    headers: {
      Authorization: `Token ${process.env['DELHIVERY_API_TOKEN']}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: payload.toString(),
    signal: AbortSignal.timeout(15000),
  });
  const text = await resp.text();
  let waybill = '';
  try {
    waybill = (JSON.parse(text) as { packages?: Array<{ waybill?: string }> }).packages?.[0]?.waybill || '';
  } catch {
    // handled below
  }
  if (!resp.ok || !waybill) throw new Error(`Delhivery did not issue a waybill (${resp.status}): ${text.slice(0, 500)}`);
  return waybill;
}
