// Synthetic lists in the field names of Planhat's public API reference. No
// genuine export has been read; people and companies are invented.
const oid = number => '65b000000000000000' + number.toString(16).padStart(6, '0')
export const optOut = 'custom.No newsletters'
export const columns = { id: '_id', name: 'name', renewalDate: 'customerTo', mailOptOut: optOut }
const day = (value, time = '00:00:00.000Z') => value + 'T' + time

export function planhatLists(plus) {
  const user = (id, firstName, lastName, inactive = false) => ({ _id: oid(id), firstName, lastName, email: firstName.toLowerCase() + '@tidewright.example.com', inactive })
  const company = (id, name, status, extra = {}) => ({ _id: oid(id), name, status, phase: status === 'customer' ? 'Live' : 'Closed', owner: oid(1), h: 8, customerTo: day(plus(40)), ...extra })
  const person = (id, companyId, name, extra = {}) => ({ _id: oid(id), companyId: oid(companyId), name, email: name.toLowerCase().replace(' ', '.') + '@example.com', otherEmails: [], custom: { 'No newsletters': false }, ...extra })
  const license = (id, companyId, extra = {}) => ({ _id: oid(id), companyId: oid(companyId), product: 'Desk', _currency: 'EUR', arr: 7200, fromDate: day(plus(-325)), toDate: day(plus(40)),
    toDateIncluded: false, renewalDate: day(plus(40)), autoRenews: false, noticePeriod: null, noticeUnit: null, renewalStatus: 'ongoing', ...extra })
  return {
    companies: [
      company(10, 'Alder Couriers', 'customer'),
      company(11, 'Birch Dental', 'customer', { owner: oid(2) }),
      company(12, 'Cobalt Rail', 'customer'),
      company(13, 'Drift Hotels', 'customer'),
      company(14, 'Ember Foods', 'lost'),
      company(15, 'Birch Dental', 'prospect'),
    ],
    users: [user(1, 'Ines', 'Holt'), user(2, 'Tom', 'Reyes', true)],
    endusers: [
      person(20, 10, 'Maja Sorel', { custom: { 'No newsletters': true }, otherEmails: ['maja@second.example.com'] }),
      person(21, 10, 'Ivo Dahl', { npsUnsubscribed: true }),
      person(22, 11, 'Rosa Novak', { custom: {} }),
      person(23, 14, 'Lost Person', { custom: { 'No newsletters': true }, npsUnsubscribed: true }),
    ],
    licenses: [
      license(30, 10, { arr: 7200, autoRenews: true, noticePeriod: 30, noticeUnit: 'day' }),
      license(31, 10, { product: 'Chat', arr: 600, toDate: day(plus(200)), renewalDate: day(plus(200)), noticePeriod: 180, noticeUnit: 'day' }),
      license(32, 10, { renewalStatus: 'renewed', toDate: day(plus(-325)) }),
      license(33, 11, { _currency: 'USD', toDate: day(plus(60)), toDateIncluded: true }),
      license(34, 13, { toDate: null, renewalDate: null, fixedPeriod: false }),
      license(35, 14, { renewalStatus: 'lost' }),
    ],
    conversations: [
      { _id: oid(40), type: 'note', companyId: oid(10), date: day(plus(-20), '23:30:00.000Z'), subject: 'Phone only', description: '<p>Maja wants calls &amp; no mail.</p>', users: [{ id: oid(2) }] },
      { _id: oid(41), type: 'email', companyId: oid(10), date: day(plus(-10)), subject: 'Re: hello', description: 'A synced message' },
      { _id: oid(42), type: 'note', companyId: oid(11), date: day(plus(-5)), subject: '', description: '' },
    ],
    tasks: [
      { _id: oid(50), companyId: oid(10), action: 'Call Maja', description: 'Agreed. '.repeat(300), ownerId: oid(1), startTime: day(plus(1)), endTime: day(plus(5)), status: '' },
      { _id: oid(51), companyId: oid(10), action: 'Old call', ownerId: oid(1), startTime: day(plus(-90)), status: 'done', dateDone: day(plus(-90)) },
    ],
    workflows: [{ _id: oid(60), companyId: oid(10), name: 'Renewal 60 days, Ivo Dahl', status: 'ongoing', percentDone: 40, startDate: day(plus(-20)), isArchived: false }],
    churn: [{ _id: oid(70), companyId: oid(14), churnDate: day(plus(-100)) }],
  }
}
