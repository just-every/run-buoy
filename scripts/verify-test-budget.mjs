import {readFile} from 'node:fs/promises'
import {verificationPlan} from './verify-app.mjs'

const {maxTests} = JSON.parse(await readFile('test-budget.json', 'utf8'))
if (!Number.isSafeInteger(maxTests) || maxTests < 0) throw new Error('Invalid test budget cap')

const {scripts} = JSON.parse(await readFile('package.json', 'utf8'))
const {push, nightly} = await verificationPlan()
const runnerFiles = new Set()
let standalone = 0

for (const shard of [...push, ...nightly]) {
 for (const command of shard.commands) {
  const name = /^pnpm run (\S+)$/.exec(command)?.[1]
  const script = scripts[name]
  const files = script?.match(/\btests\/[\w./-]+\.mjs\b/g)
  if (!files?.length) throw new Error(`Cannot count tests for ${command}`)
  if (script.startsWith('node --test ')) {
   // Several scripts select different cases from the same Node test file.
   for (const file of files) runnerFiles.add(file)
  } else {
   standalone += files.length
  }
 }
}

let cases = 0
for (const file of runnerFiles) {
 const source = await readFile(file, 'utf8')
 cases += [...source.matchAll(/^[ \t]*(?:await[ \t]+)?(?:test|it|t\.test)(?:\.(?:only|skip|todo))?[ \t]*\(/gm)].length
}

const total = cases + standalone
console.log(`Verify test budget: ${total}/${maxTests} (${cases} Node cases, ${standalone} standalone journeys)`)
if (total > maxTests) process.exitCode = 1
