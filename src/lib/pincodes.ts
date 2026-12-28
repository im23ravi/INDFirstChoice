import data from './pincodes.json' with { type: 'json' };

export interface PinLocation {
  city: string;
  state: string;
}

const places = data.places as [string, string][];
const pins = data.pins as Record<string, string>;

/** The city (the district, under its everyday name) and state of a PIN code, or null when India Post has no such PIN. */
export function locatePin(pincode: string): PinLocation | null {
  if (!/^[1-9]\d{5}$/.test(pincode)) return null;
  // "012:45 022:45": the last three digits, then the index in `places`
  const entry = pins[pincode.slice(0, 3)]?.split(' ').find((e) => e.startsWith(`${pincode.slice(3)}:`));
  if (!entry) return null;
  const [city, state] = places[Number(entry.slice(4))];
  return { city, state };
}
