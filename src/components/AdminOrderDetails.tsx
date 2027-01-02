import type { Order, SavedAddress } from '../types.ts';
import { parseOrderMetaNotes } from '../utils/challan.ts';
import { attributionLabel } from '../utils/ads.ts';
import { formatINR } from '../utils/format.ts';

function AddressBlock({ title, address }: { title: string; address: SavedAddress }) {
  return (
    <div>
      <div className="font-bold text-neutral-500">{title}</div>
      <div className="mt-1 font-bold text-[#101419]">{address.fullName}</div>
      {address.companyName && <div>{address.companyName}</div>}
      <div>{[address.line1, address.line2].filter(Boolean).join(', ')}</div>
      <div>
        {address.city}, {address.state} - <span className="font-mono">{address.pincode}</span>
      </div>
      <a href={`tel:${address.phone}`} className="font-mono font-bold underline underline-offset-2">
        {address.phone}
      </a>
    </div>
  );
}

const addressText = (a: SavedAddress) =>
  [a.fullName, a.companyName, a.line1, a.line2, a.city, a.state, a.pincode, a.phone].map((v) => (v || '').trim()).join('|');

/** Everything staff need to pack, deliver and answer questions about an order. */
export function AdminOrderDetails({ order }: { order: Order }) {
  const meta = parseOrderMetaNotes(order.notes);
  const billingDiffers = addressText(order.billingAddress) !== addressText(order.shippingAddress);

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
        {order.items.map((item, i) => (
          <li key={`${item.sku}-${i}`} className="flex items-center gap-3 p-3">
            {item.imageUrl && (
              <img src={item.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded border border-neutral-200 object-contain" />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-[#101419]">{item.name}</div>
              <div className="break-words text-neutral-600">
                {item.variantLabel} · <span className="font-mono">{item.sku}</span>
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-sm font-extrabold text-[#101419]">Qty {item.qty}</div>
              <div className="font-mono text-neutral-600">{formatINR(item.unitPriceInr * item.qty)}</div>
            </div>
          </li>
        ))}
      </ul>

      <div className="grid grid-cols-1 gap-4 text-neutral-700 sm:grid-cols-2 lg:grid-cols-3">
        <AddressBlock title="Deliver to" address={order.shippingAddress} />
        {billingDiffers && <AddressBlock title="Billing address" address={order.billingAddress} />}
        <div>
          <div className="font-bold text-neutral-500">Customer</div>
          <div className="mt-1 font-bold text-[#101419]">{order.customerName}</div>
          <a href={`tel:${order.customerPhone}`} className="font-mono font-bold underline underline-offset-2">
            {order.customerPhone}
          </a>
          {order.guestEmail && <div className="break-all">{order.guestEmail}</div>}
          {order.companyName && <div>{order.companyName}</div>}
          {order.gstin && <div className="font-mono">GSTIN {order.gstin}</div>}
          {meta.salesPerson && <div>Sales person: {meta.salesPerson}</div>}
          {meta.channel && <div>Order from: {meta.channel}</div>}
          {order.attribution?.source && <div className="break-words">Came from: {attributionLabel(order.attribution)}</div>}
        </div>
      </div>

      {meta.orderNote && (
        <div className="whitespace-pre-wrap break-words rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-[#101419]">
          <strong>Order note:</strong> {meta.orderNote}
        </div>
      )}

      <details>
        <summary className="cursor-pointer font-bold text-[#101419]">Order history ({order.trackingHistory.length})</summary>
        <ol className="mt-2 space-y-2 border-l-2 border-neutral-200 pl-3">
          {[...order.trackingHistory].reverse().map((ev, i) => (
            <li key={i}>
              <div className="font-bold text-[#101419]">
                {ev.status} <span className="font-mono font-normal text-neutral-500">{ev.timestamp}</span>
              </div>
              <div className="text-neutral-600">{ev.description}</div>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
