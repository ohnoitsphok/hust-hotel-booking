// Unit tests for the Step 2 availability formula in index.html (Bảng 8: sellable = T + min(D, p% × total)).
// Run: node availability.test.js [path/to/index.html]
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
function grab(name) { // copy one top-level function out of index.html (4-space indented block)
  const i = src.indexOf('    function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  return src.slice(i, src.indexOf('\n    }\n', i) + 6);
}
const names = ['nowStamp','addDays','getDatesBetween','isBookingActiveStatus','getDefaultNightlyStats','calculateNightAvailability','checkAvailabilityRange','checkBlacklist','buildSeedData'];
const ctx = {}; vm.createContext(ctx); vm.runInContext(names.map(grab).join('\n'), ctx);
const { calculateNightAvailability: calc, checkAvailabilityRange: range, checkBlacklist, buildSeedData, addDays } = ctx;

let n = 0; const t = (name, fn) => { try { fn(); n++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + e.message.split('\n')[0]); process.exitCode = 1; } };
// independent oracle written from the formula in Bảng 8
const oracle = s => (s.total - s.ooo - s.occ - s.other - s.active - s.allot) + Math.min(s.unc + s.canc + s.early, Math.floor(s.p / 100 * s.total));
const mk = (o = {}) => { const s = { total: 100, ooo: 0, occ: 0, other: 0, active: 0, allot: 0, unc: 0, canc: 0, early: 0, p: 5, ...o };
  return { s, st: { policies: { overbookingRate: s.p }, roomTypes: [{ id: 'X', total: s.total, outOfOrder: s.ooo }],
    nightlyLedger: { X: { '2026-11-12': { occupied: s.occ, otherBooked: s.other, uncertain: s.unc, cancelled: s.canc, earlyCheckout: s.early } } },
    bookings: s.active ? [{ bookingNo: 'B1', roomType: 'X', status: 'Confirmed', checkIn: '2026-11-12', nights: 1, qty: s.active }] : [],
    agents: s.allot ? [{ status: 'Active', contractType: 'Allotment', roomType: 'X', quota: s.allot }] : [] } }; };

t('Bảng 9: seed data gives 18, 18, 13 for 12-14/11 (Standard)', () => {
  const st = buildSeedData();
  assert.strictEqual(JSON.stringify(['2026-11-12','2026-11-13','2026-11-14'].map(d => calc(st, 'Standard', d).sellable)), '[18,18,13]');
  const a = calc(st, 'Standard', '2026-11-12'); assert.strictEqual(JSON.stringify([a.T, a.D, a.cap]), '[13,9,5]');
});
t('Bảng 9: 15 rooms x 3 nights is short by 2 on night 3 only', () => {
  const r = range(buildSeedData(), 'Standard', '2026-11-12', 3, 15);
  assert.strictEqual(r.available, false); assert.strictEqual(JSON.stringify(r.breakdown.map(b => b.shortfall)), '[0,0,2]'); assert.strictEqual(r.minSellable, 13);
});
t('Bảng 9: 2 rooms x 3 nights is available; 13 rooms ok, 14 rooms not (night 3 sellable 13)', () => {
  const st = buildSeedData();
  assert.ok(range(st, 'Standard', '2026-11-12', 3, 2).available);
  assert.ok(range(st, 'Standard', '2026-11-12', 3, 13).available);
  assert.ok(!range(st, 'Standard', '2026-11-12', 3, 14).available);
});
t('overbooking capped by p% of total when D is larger', () => { const { s, st } = mk({ occ: 50, unc: 20, p: 5 }); assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 50 + 5); assert.strictEqual(oracle(s), 55); });
t('overbooking limited by D when D is smaller than the cap', () => { const { st } = mk({ occ: 50, unc: 2, p: 10 }); assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 50 + 2); });
t('p = 0 gives sellable = T', () => { const { st } = mk({ occ: 40, unc: 9, p: 0 }); assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 60); });
t('D = uncertain + cancelled + early checkout', () => { const { st } = mk({ unc: 1, canc: 2, early: 3, p: 50 }); assert.strictEqual(calc(st, 'X', '2026-11-12').D, 6); });
t('out-of-order rooms reduce T', () => { const { st } = mk({ ooo: 7, p: 0 }); assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 93); });
t('cap uses floor(p% x total), not total minus out-of-order', () => { const { st } = mk({ total: 33, ooo: 10, unc: 9, p: 10 }); assert.strictEqual(calc(st, 'X', '2026-11-12').cap, 3); });
t('only Confirmed / Pending Reconfirm / Modified bookings count', () => {
  const { st } = mk({ p: 0 });
  st.bookings = ['Confirmed','Pending Reconfirm','Modified','Cancelled','Expired (18:00 Cutoff)','No-Show'].map((s, i) => ({ bookingNo: 'B' + i, roomType: 'X', status: s, checkIn: '2026-11-12', nights: 1, qty: 1 }));
  assert.strictEqual(calc(st, 'X', '2026-11-12').activeBookingsQty, 3);
});
t('a booking covers its nights but not the check-out date', () => {
  const { st } = mk({ p: 0 }); st.bookings = [{ bookingNo: 'B', roomType: 'X', status: 'Confirmed', checkIn: '2026-11-12', nights: 3, qty: 4 }];
  const q = d => calc(st, 'X', d).activeBookingsQty;
  assert.strictEqual(JSON.stringify(['2026-11-11','2026-11-12','2026-11-14','2026-11-15'].map(q)), '[0,4,4,0]');
});
t('excludeBookingNo ignores that booking (used when modifying)', () => { const { st } = mk({ active: 5, p: 0 }); assert.strictEqual(calc(st, 'X', '2026-11-12', 'B1').sellable, 100); });
t('active Allotment quota is reserved; stopped contract and Free Sale are not', () => {
  const { st } = mk({ allot: 6, p: 0 }); assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 94);
  st.agents[0].status = 'Stopped'; assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 100);
  st.agents[0].status = 'Active'; st.agents[0].contractType = 'Free Sale'; assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, 100);
});
t('range: minSellable, maxShortfall and available are consistent', () => {
  const r = range(buildSeedData(), 'Standard', '2026-11-12', 3, 20);
  assert.strictEqual(r.minSellable, 13); assert.strictEqual(r.maxShortfall, 7); assert.strictEqual(r.available, false);
});
t('range: nights below 1 are treated as 1 night', () => { assert.strictEqual(range(buildSeedData(), 'Standard', '2026-11-12', 0, 1).breakdown.length, 1); });
t('addDays crosses month and year boundaries', () => { assert.strictEqual(addDays('2026-11-30', 1), '2026-12-01'); assert.strictEqual(addDays('2026-12-31', 1), '2027-01-01'); assert.strictEqual(addDays('2028-02-28', 1), '2028-02-29'); });
t('fuzz: 5000 random states match the oracle', () => {
  let seed = 7; const rnd = m => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m;
  for (let i = 0; i < 5000; i++) { const total = 10 + rnd(190); const { s, st } = mk({ total, ooo: rnd(10), occ: rnd(total), other: rnd(20), active: rnd(15), allot: rnd(8), unc: rnd(6), canc: rnd(6), early: rnd(6), p: rnd(51) });
    assert.strictEqual(calc(st, 'X', '2026-11-12').sellable, oracle(s), JSON.stringify(s)); }
});
// known limitation, reported as N-08: the formula is not clamped at 0, so over-committed nights show a negative number
const known = (name, fn) => { try { fn(); console.log('ok   ' + name); n++; } catch (e) { console.log('KNOWN ' + name + '\n     ' + e.message.split('\n')[0]); } };
known('N-08: sellable never negative when rooms are over-committed (T < 0)', () => { const { st } = mk({ total: 10, occ: 9, active: 5, unc: 0, p: 5 }); assert.ok(calc(st, 'X', '2026-11-12').sellable >= 0, 'sellable = ' + calc(st, 'X', '2026-11-12').sellable); });
t('blacklist matches name (case-insensitive), phone (spaces ignored) or email', () => {
  const st = { blacklist: [{ name: 'Trịnh Quốc Bảo', phone: '0999 888 777', email: 'Bad@Example.com' }] };
  assert.ok(checkBlacklist(st, { name: 'trịnh quốc bảo' })); assert.ok(checkBlacklist(st, { phone: '0999888777' })); assert.ok(checkBlacklist(st, { email: 'bad@example.com' }));
  assert.strictEqual(checkBlacklist(st, { name: 'Nguyễn Văn A', phone: '0900000000', email: 'a@b.c' }), null);
});
t('blacklist: empty fields never match an entry with empty fields', () => { const st = { blacklist: [{ name: 'X', phone: '', email: '' }] }; assert.strictEqual(checkBlacklist(st, { name: 'Y', phone: '', email: '' }), null); });
console.log(`\n${n} passed` + (process.exitCode ? ', some FAILED' : ''));
