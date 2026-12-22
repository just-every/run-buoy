/** Unpairing only removes the Business trust bindings, so no store trigger sees
 * it. The first door request without them withdraws what Business still had
 * waiting, so pairing again cannot revive a request. */
export async function withdrawUnpairedHolds(db: D1Database) {
 await db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.withdrawn','approval_authority_lost')
  WHERE state='pending' AND json_extract(saved,'$.withdrawn') IS NULL
   AND json_extract(saved,'$.businessAuthority') IS NOT NULL`).run()
}
