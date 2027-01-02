import { paymentMode } from './gateways.ts';
import { locatePin, type PinLocation } from './pincodes.ts';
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

const PIN_PREFIX_MAP: Record<string, { city: string; state: string; zone: string; baseRate: number }> = {
  '11': { city: 'New Delhi', state: 'Delhi', zone: 'Metro North', baseRate: 450 },
  '12': { city: 'Gurugram / Faridabad', state: 'Haryana', zone: 'NCR Industrial', baseRate: 450 },
  '14': { city: 'Ludhiana', state: 'Punjab', zone: 'North Tier-1', baseRate: 620 },
  '20': { city: 'Noida / Ghaziabad', state: 'Uttar Pradesh', zone: 'NCR Industrial', baseRate: 480 },
  '30': { city: 'Jaipur', state: 'Rajasthan', zone: 'West-North', baseRate: 650 },
  '38': { city: 'Ahmedabad', state: 'Gujarat', zone: 'West Industrial', baseRate: 420 },
  '39': { city: 'Surat / Vadodara', state: 'Gujarat', zone: 'West Industrial', baseRate: 440 },
  '40': { city: 'Mumbai / Navi Mumbai', state: 'Maharashtra', zone: 'Metro West', baseRate: 280 },
  '41': { city: 'Pune / Chakan', state: 'Maharashtra', zone: 'West Industrial', baseRate: 320 },
  '42': { city: 'Bhiwandi / Thane', state: 'Maharashtra', zone: 'West Industrial', baseRate: 250 },
  '44': { city: 'Nagpur', state: 'Maharashtra', zone: 'Central India', baseRate: 580 },
  '45': { city: 'Indore', state: 'Madhya Pradesh', zone: 'Central India', baseRate: 590 },
  '50': { city: 'Hyderabad', state: 'Telangana', zone: 'Metro South', baseRate: 520 },
  '56': { city: 'Bengaluru', state: 'Karnataka', zone: 'Metro South', baseRate: 480 },
  '60': { city: 'Chennai', state: 'Tamil Nadu', zone: 'Metro South', baseRate: 510 },
  '64': { city: 'Coimbatore', state: 'Tamil Nadu', zone: 'South Industrial', baseRate: 640 },
  '68': { city: 'Kochi', state: 'Kerala', zone: 'South Coastal', baseRate: 780 },
  '70': { city: 'Kolkata', state: 'West Bengal', zone: 'Metro East', baseRate: 680 },
  '75': { city: 'Bhubaneswar', state: 'Odisha', zone: 'East Corridor', baseRate: 790 },
  '78': { city: 'Guwahati', state: 'Assam', zone: 'North East', baseRate: 1250 },
  '80': { city: 'Patna', state: 'Bihar', zone: 'East Corridor', baseRate: 820 },
};

/**
 * Delivery days by road from the Kanpur warehouse. Estimates on the careful side of what
 * couriers publish per zone (within state 3-4, rest of India 6-8, North East 8-10), not a courier's promise.
 */
const DAYS_BY_STATE: Record<string, string> = {
  'Uttar Pradesh': '3–4',
  ...Object.fromEntries(
    ['Delhi', 'Haryana', 'Chandigarh', 'Punjab', 'Uttarakhand', 'Rajasthan', 'Madhya Pradesh', 'Bihar', 'Jharkhand', 'Chhattisgarh'].map((s) => [s, '4–6']),
  ),
  ...Object.fromEntries(
    ['Assam', 'Arunachal Pradesh', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Sikkim', 'Tripura', 'Jammu and Kashmir', 'Ladakh'].map((s) => [s, '8–10']),
  ),
  'Andaman and Nicobar Islands': '10–21',
  Lakshadweep: '10–21',
};

function deliveryDays(place: PinLocation | null): string {
  if (place?.city === 'Kanpur') return '2–3 business days';
  return `${DAYS_BY_STATE[place?.state ?? ''] ?? '6–8'} business days`;
}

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
            estimatedDays: deliveryDays(place),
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
    estimatedDays: deliveryDays(place),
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
