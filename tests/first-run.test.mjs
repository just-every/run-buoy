import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { startWorker } from './worker.mjs'

const root = resolve('.')
const cli = join(root, 'node_modules/@runeditrun/rer/bin/rer.mjs')
const exec = promisify(execFile)
const excluded = new Set(['.git', '.cache', '.rer', '.seed', '.tanstack', '.wrangler', 'exports', 'node_modules', 'test-results'])
const contact = 'success@cedarline.example'
const initial = {
 name: 'Cedarline Systems',
 about: 'Meter inspection and reporting for field teams.',
 offers: [{ name: 'Inspection Workspace', price: 99 }],
 email: contact,
 phone: '+1 312 555 0140',
 address: '31 Cedarline Back Office',
 timeZone: 'America/Chicago',
}

async function command(cwd, ...args) {
 const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_INCLUDE_PROCESS_ENV: 'false' }
 delete env.RER_LOCAL_OPERATION
 delete env.RER_ONBOARDING_PROCESS_OWNER
 try {
  const { stdout } = await exec(process.execPath, [cli, ...args, '--json'], { cwd, env, timeout: 240_000, maxBuffer: 8 * 1024 * 1024 })
  return stdout
 } catch (error) {
  const code = /"event":"error","code":"([a-z_]+)"/.exec(error.stdout ?? '')?.[1]
  throw new Error(`rer ${args[0]} failed (${code ?? error.code ?? error.signal})`)
 }
}

async function copy(parent, name) {
 const target = join(parent, name)
 await cp(root, target, { recursive: true, filter(path) {
  const first = path.slice(root.length + 1).split('/')[0]
  return !excluded.has(first) && !first.startsWith('.env') && !first.startsWith('.dev.vars')
 } })
 await symlink(join(root, 'node_modules'), join(target, 'node_modules'), 'dir')
 return target
}

async function setup(cwd, company, port) {
 const answers = '.rer/local/company-test-answers.json'
 await mkdir(join(cwd, '.rer/local'), { recursive: true, mode: 0o700 })
 await writeFile(join(cwd, answers), JSON.stringify({ OWNER_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'development', company }), { mode: 0o600 })
 await command(cwd, 'setup', '--answers', answers, '--non-interactive', '--port', String(port))
}

async function installedHome(cwd) {
 const output = await command(cwd, 'preview', '--detach')
 try {
  const origin = /"event":"ready","url":"(http:\/\/127\.0\.0\.1:\d+)"/.exec(output)?.[1]
  assert.ok(origin, 'Preview published a local HTTP address')
  const response = await fetch(origin)
  assert.equal(response.status, 200)
  return await response.text()
 } finally {
  await command(cwd, 'preview', '--stop')
 }
}

test('Company setup serves the current installation’s content without transferring it in a backup', async t => {
 const parent = await mkdtemp(join(tmpdir(), 'buoy-first-run-'))
 try {
  const source = await copy(parent, 'source')
  const destination = await copy(parent, 'destination')
  const socket = createServer()
  await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  await setup(source, initial, port)

  await t.test('public JavaScript contains branding only, without company contact details', async () => {
   const assets = join(source, 'dist/client/assets')
   const scripts = await Promise.all((await readdir(assets)).filter(file => file.endsWith('.js'))
    .map(file => readFile(join(assets, file), 'utf8')))
   assert.ok(scripts.some(script => script.includes(initial.name)), 'The client receives the configured name')
   assert.ok(!scripts.some(script => [contact, initial.phone, initial.address].some(value => script.includes(value))),
    'Company contact details stay out of downloadable JavaScript')
  })

  await t.test('fresh setup opens customer and staff routes with their existing access controls', async () => {
   const worker = await startWorker({ root: source, completeSetup: false })
   try {
    const home = await worker.request('/')
    assert.equal(home.status, 200)
    const html = await home.text()
    assert.ok(html.includes(`href="mailto:${contact}"`))
    assert.ok(html.includes(initial.offers[0].name))
    assert.ok(html.includes('href="/portal"'))
    assert.equal((await worker.request('/portal')).headers.get('location'), '/signin?returnTo=%2Fportal')
    assert.equal((await worker.request('/app')).headers.get('location'), '/signin?returnTo=%2Fapp')
    const staff = await worker.request('/app', { cookie: worker.cookie })
    assert.equal(staff.status, 200)
    assert.ok((await staff.text()).includes(initial.about))
    assert.equal((await worker.request('/setup', { cookie: worker.cookie })).headers.get('location'), '/app')
    const state = await (await worker.request('/api/buoy/state', { cookie: worker.cookie })).json()
    assert.equal(state.settings.tasks.timeZone, 'America/Chicago')
    assert.deepEqual(state.accounts, [])
   } finally {
    await worker.close()
   }
  })

  await t.test('an archive leaves the destination’s lobby and owner setup in place', async () => {
   const archive = join(parent, 'company.rer')
   await command(source, 'export', '--output', archive)
   await command(destination, 'import', '--input', archive, '--yes')
   const worker = await startWorker({
    root: destination, persistenceDirectory: join(destination, '.wrangler/state'), completeSetup: false,
   })
   try {
    const home = await worker.request('/')
    assert.equal(home.headers.get('x-rer-document'), 'lobby')
    assert.ok(!(await home.text()).includes(contact))
    assert.equal((await worker.request('/app', { cookie: worker.cookie })).headers.get('location'), '/setup')
    assert.ok(!(await readFile(archive, 'utf8')).includes(contact), 'The archive omits the public profile')
   } finally {
    await worker.close()
   }
  })

  await t.test('rerunning setup updates the published contact and removes omitted details', async () => {
   const updated = 'help@cedarline.example'
   await setup(source, { ...initial, email: updated, phone: undefined }, port)
   const html = await installedHome(source)
   assert.ok(html.includes(`href="mailto:${updated}"`), 'The public link uses the corrected mailbox')
   assert.ok(!html.includes(contact), 'The old mailbox has been withdrawn')
   assert.ok(!html.includes(initial.phone), 'The omitted phone number has been withdrawn')
  })
 } finally {
  await rm(parent, { recursive: true, force: true })
 }
})
