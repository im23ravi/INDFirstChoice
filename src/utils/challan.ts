import { GST_STATE_CODES } from './gst.ts';

export interface ChallanMetadata {
  challanNumber?: string;
  channel?: string;
  salesPerson?: string;
  purchaseType?: string;
  transportMode?: string;
  vehicleNumber?: string;
  transporterName?: string;
  lrNumber?: string;
  eWayBillNumber?: string;
  challanNote?: string;
  orderNote?: string;
}

const META_PREFIX = '[[IFC_META:';
const META_SUFFIX = ']]';

export function encodeOrderMetaNotes(userNote: string, meta: Omit<ChallanMetadata, 'orderNote'>): string {
  const cleanNote = userNote.trim();
  const cleanMeta: Record<string, string> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (typeof v === 'string' && v.trim()) {
      cleanMeta[k] = v.trim();
    }
  }
  if (Object.keys(cleanMeta).length === 0) return cleanNote;
  const serialized = `${META_PREFIX}${JSON.stringify(cleanMeta)}${META_SUFFIX}`;
  return cleanNote ? `${cleanNote}\n${serialized}` : serialized;
}

export function parseOrderMetaNotes(rawNotes: string | undefined | null): ChallanMetadata {
  const raw = rawNotes || '';
  const start = raw.indexOf(META_PREFIX);
  if (start === -1) return { orderNote: raw.trim() };
  const end = raw.indexOf(META_SUFFIX, start + META_PREFIX.length);
  if (end === -1) return { orderNote: raw.trim() };
  const jsonText = raw.slice(start + META_PREFIX.length, end);
  const noteWithoutMeta = `${raw.slice(0, start)} ${raw.slice(end + META_SUFFIX.length)}`.trim();
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    return {
      orderNote: noteWithoutMeta,
      challanNumber: typeof parsed['challanNumber'] === 'string' ? parsed['challanNumber'] : undefined,
      channel: typeof parsed['channel'] === 'string' ? parsed['channel'] : undefined,
      salesPerson: typeof parsed['salesPerson'] === 'string' ? parsed['salesPerson'] : undefined,
      purchaseType: typeof parsed['purchaseType'] === 'string' ? parsed['purchaseType'] : undefined,
      transportMode: typeof parsed['transportMode'] === 'string' ? parsed['transportMode'] : undefined,
      vehicleNumber: typeof parsed['vehicleNumber'] === 'string' ? parsed['vehicleNumber'] : undefined,
      transporterName: typeof parsed['transporterName'] === 'string' ? parsed['transporterName'] : undefined,
      lrNumber: typeof parsed['lrNumber'] === 'string' ? parsed['lrNumber'] : undefined,
      eWayBillNumber: typeof parsed['eWayBillNumber'] === 'string' ? parsed['eWayBillNumber'] : undefined,
      challanNote: typeof parsed['challanNote'] === 'string' ? parsed['challanNote'] : undefined,
    };
  } catch {
    return { orderNote: noteWithoutMeta };
  }
}

export const INDIAN_STATES: string[] = Object.keys(GST_STATE_CODES).sort();
