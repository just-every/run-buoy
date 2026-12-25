// What the owner reads before approving a plan: customers by name, and one line
// for a field that many customers share.
export const label = key => key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase())
export function summarize(value) {
  return value !== null && typeof value === 'object' ? Object.entries(value).map(([key, item]) => `${key}: ${summarize(item)}`).join(', ') : String(value)
}
const kinds = new Map([['customer-account', 'Customers'], ['migration-carried', 'People, work and notes'], ['migration-rejected', 'Rows left out']])
function line(text) { const li = document.createElement('li'); li.textContent = text; return li }

const groups = new Map([['additions', 'Customers added'], ['replacements', 'Customers changed'], ['unchanged', 'Staying as they are'],
  ['gone', 'No longer in this export, kept here'], ['conflicts', 'Left out, or worked on here since']])

export function differences(host, plan) {
  const names = plan.sourceReview?.customers || {}
  host.replaceChildren(...Object.entries(plan.differences).map(([key, values]) => {
    const entry = line(`${groups.get(key) ?? label(key)}: ${values.length}`)
    if (!values.length) return entry
    const details = document.createElement('details'), title = document.createElement('summary'), list = document.createElement('ul')
    title.textContent = 'Show each one'
    details.open = values.length <= 20
    list.append(...values.map(value => {
      try { const [kind, id] = JSON.parse(value); return line(names[id] ?? `${kinds.get(kind) ?? kind}: ${id}`) } catch { return line(String(value)) }
    }))
    details.append(title, list); entry.append(details)
    return entry
  }))
}

// The import kit's own words for a customer it leaves alone, as an owner would say them.
const plain = new Map([
  ['Native edit conflict; previous imported targets preserved.', 'Worked on here since the import, so this customer keeps what is here.'],
  ['Unchanged source; previous imported targets retained.', 'The same as in the earlier import.'],
])
const said = message => plain.get(message) ?? message
/** What this approval does to customers, and what it leaves out. The kit's own bookkeeping of records and effects is not a decision. */
export const counts = plan => {
  const { created, updated, unchanged, gone } = plan.summary
  return [['Customers added', created], ['Customers changed', updated], ['Customers and rows that stay as they are', unchanged],
    ['No longer in this export, kept here', gone], ['Rows left out, each with its reason below', plan.rejected?.length ?? 0]]
}

export const rejections = rows => rows.map(({ reason, sourceId }) => `${said(reason)} (${sourceId})`)

export function diagnostics(rows) {
  const alike = Map.groupBy(rows, ({ code, field, kind, message }) => JSON.stringify([code, field, kind, message]))
  return [...alike.values()].map(group => {
    const [{ kind, field, message }] = group
    if (kind === 'migration-carried') return `${field}: ${message}`
    if (plain.has(message)) return `${kinds.get(kind) ?? kind} (${group.length}): ${said(message)}`
    return `${field ?? kinds.get(kind) ?? kind} (${group.length === 1 ? group[0].sourceId ?? '1 record' : group.length + ' records'}): ${message}`
  })
}
