// What the owner reads before approving a plan: customers by name, and one line
// for a field that many customers share.
export const label = key => key.replace(/([A-Z])/g, ' $1').replace(/^./, letter => letter.toUpperCase())
export function summarize(value) {
  return value !== null && typeof value === 'object' ? Object.entries(value).map(([key, item]) => `${key}: ${summarize(item)}`).join(', ') : String(value)
}
function line(text) { const li = document.createElement('li'); li.textContent = text; return li }

export function differences(host, plan) {
  const names = plan.sourceReview?.customers || {}
  host.replaceChildren(...Object.entries(plan.differences).map(([key, values]) => {
    const entry = line(`${label(key)}: ${values.length}`)
    if (!values.length) return entry
    const details = document.createElement('details'), title = document.createElement('summary'), list = document.createElement('ul')
    title.textContent = 'Show each one'
    details.open = values.length <= 20
    list.append(...values.map(value => {
      try { const [kind, id] = JSON.parse(value); return line(names[id] ?? `${kind}: ${id}`) } catch { return line(String(value)) }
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
const kinds = new Map([['customer-account', 'Customers'], ['migration-carried', 'People, work and notes'], ['migration-rejected', 'Rows left out']])

export const rejections = rows => rows.map(({ reason, sourceId }) => `${said(reason)} (${sourceId})`)

export function diagnostics(rows) {
  const groups = Map.groupBy(rows, ({ code, field, kind, message }) => JSON.stringify([code, field, kind, message]))
  return [...groups.values()].map(group => {
    const [{ kind, field, message }] = group
    if (kind === 'migration-carried') return `${field}: ${message}`
    if (plain.has(message)) return `${kinds.get(kind) ?? kind} (${group.length}): ${said(message)}`
    return group.length === 1 ? summarize(group[0]) : `${field ?? kind} (${group.length} records): ${message}`
  })
}
