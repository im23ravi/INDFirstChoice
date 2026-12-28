import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { checkPinServiceability } from '../src/lib/logistics.ts';
import { locatePin } from '../src/lib/pincodes.ts';
import data from '../src/lib/pincodes.json' with { type: 'json' };
import { deliveryDates } from '../src/utils/delivery.ts';
import { INDIAN_STATES } from '../src/utils/challan.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env['DELHIVERY_API_TOKEN'];
});

function delhiveryAnswers(deliveryCodes: unknown[]) {
  process.env['DELHIVERY_API_TOKEN'] = 'test';
  globalThis.fetch = async () => Response.json({ delivery_codes: deliveryCodes });
}

test('a PIN code gives its real city and state', () => {
  for (const [pin, city, state] of [
    ['208012', 'Kanpur', 'Uttar Pradesh'],
    ['201301', 'Noida (Gautam Buddha Nagar)', 'Uttar Pradesh'],
    ['226001', 'Lucknow', 'Uttar Pradesh'],
    ['110025', 'New Delhi', 'Delhi'],
    ['400093', 'Mumbai', 'Maharashtra'],
    ['560001', 'Bengaluru', 'Karnataka'],
    ['799001', 'Agartala (West Tripura)', 'Tripura'],
    ['194101', 'Leh', 'Ladakh'],
  ]) {
    assert.deepEqual(locatePin(pin), { city, state }, pin);
  }
  for (const pin of ['999999', '012345', '20801', '', 'abcdef']) assert.equal(locatePin(pin), null, pin);
});

test('every state in the list is one the checkout and the GST invoice know', () => {
  const unknown = data.places.filter(([city, state]) => !city || !INDIAN_STATES.includes(state));
  assert.deepEqual(unknown, []);
});

test('the check uses the real place, and tells when a PIN code does not exist', async () => {
  const kanpur = await checkPinServiceability('208012');
  assert.deepEqual([kanpur.city, kanpur.state, kanpur.located, kanpur.serviceable], ['Kanpur', 'Uttar Pradesh', true, true]);
  assert.equal((await checkPinServiceability('999999')).located, false);
  await assert.rejects(checkPinServiceability('12345'));
});

test('cash on delivery follows the shop settings', async () => {
  assert.equal((await checkPinServiceability('208012', 15, 60000)).codAvailable, true);
  assert.equal((await checkPinServiceability('208012', 15, 60000, 0, 50000)).codAvailable, false);
  assert.equal((await checkPinServiceability('208012', 15, 100, 0, 0)).codAvailable, false);
});

test("Delhivery's answer decides whether the PIN code is served", async () => {
  delhiveryAnswers([]);
  const none = await checkPinServiceability('208012');
  assert.deepEqual([none.serviceable, none.codAvailable, none.city], [false, false, 'Kanpur']);

  delhiveryAnswers([{ postal_code: { pin: 208012, city: 'KANPUR', state_code: 'UP', cod: 'N', pre_paid: 'Y' } }]);
  const prepaid = await checkPinServiceability('208012');
  assert.deepEqual([prepaid.serviceable, prepaid.codAvailable, prepaid.state], [true, false, 'Uttar Pradesh']);
});

test('delivery dates skip Sundays', () => {
  const saturday = new Date(2027, 0, 2, 12);
  assert.equal(deliveryDates('1–2 business days', saturday), '4 Jan – 5 Jan');
  assert.equal(deliveryDates('soon', saturday), 'soon');
});

test('delivery days are counted from Kanpur', async () => {
  for (const [pin, days] of [
    ['208012', '2–3'],
    ['226001', '3–4'],
    ['110001', '4–6'],
    ['400001', '6–8'],
    ['781001', '8–10'],
    ['744101', '10–21'],
  ]) {
    assert.equal((await checkPinServiceability(pin)).estimatedDays, `${days} business days`, pin);
  }
});
