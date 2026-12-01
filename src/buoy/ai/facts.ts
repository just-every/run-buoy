import {digest} from '../access'

export async function sourceFact<Value>(account: {id: string; name: string; revision: unknown}, field: string, value: Value) {
 const quote = JSON.stringify(value)
 const revision = String(account.revision) + ':' + await digest(quote)
 return {accountId: account.id, accountName: account.name, field, revision, value, quote,
  citation: '/api/buoy/ai/evidence/' + encodeURIComponent(account.id) + '/' + field + '?revision=' + encodeURIComponent(revision)}
}
