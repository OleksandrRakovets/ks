import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export interface E2EServer {
  readonly baseURL: string
  close(): Promise<void>
}

const repository = resolve(import.meta.dirname, '../../..')

const play = resolve(repository, 'worker/play')

const cf = resolve(import.meta.dirname, '../node_modules/cf/bin/cf')

// Play's own Vite and Cloudflare plugin serve its build, exactly as `bun run preview` does.
const vite = resolve(play, 'node_modules/vite/bin/vite.js')

// `DB` in Play's cloudflare.config.ts. cf keys local D1 state by database ID; preview reads it from Build Output.
const databaseId = '3a4c6631-3b2b-4a87-be37-e1451830ef3d'

const migrations = resolve(repository, 'packages/application/drizzle')

const migrationFiles = `${migrations}/*/migration.sql`

// Applies Application's Drizzle migrations; each server adds its own local store.
const migrate = ['d1', 'migrations', 'apply', databaseId, '--dir', migrations, '--pattern', migrationFiles]

/**
 * Serves Play's Build Output (Turbo builds Play first) with `vite preview`, including D1 adapters,
 * MatchRoom, and WebSockets. Migrations and the server share one fresh OS temp directory (Play's
 * Vite config reads KS_E2E_STATE_PATH), so the developer's `.cloudflare/state` is never read or
 * written, and a private dev registry keeps the server out of any running dev session. Each server is its own process
 * group; closing it stops Vite and its workerd children before deleting their SQLite files.
 */
export async function startServer(): Promise<E2EServer> {
  const statePath = await mkdtemp(resolve(tmpdir(), 'ks-e2e-'))

  const env = {
    ...process.env,
    CI: 'true',
    KS_E2E_STATE_PATH: statePath,
    CLOUDFLARE_DEV_REGISTRY_PATH: resolve(statePath, 'dev-registry'),
  }

  let server: ChildProcess | undefined

  const close = async () => {
    if (server !== undefined) await stop(server)
    await rm(statePath, { recursive: true, force: true })
  }

  try {
    await run(cf, [...migrate, '--local', '--persist-to', statePath], env)
    const port = await freePort()
    const output: Array<string> = []
    // Detached: the group id lets teardown stop workerd children that Vite's Miniflare spawns.
    // Each server has its own store, so Vite's one-preview-per-project lock does not apply.
    const args = ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock']
    server = spawn('node', [vite, ...args], {
      cwd: play,
      detached: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const record = (chunk: Buffer) => {
      output.push(chunk.toString())
    }

    server.stdout?.on('data', record)
    server.stderr?.on('data', record)
    const baseURL = `http://127.0.0.1:${port}`
    await ready(server, baseURL, output)

    return { baseURL, close }
  } catch (error) {
    try {
      await close()
    } catch (cleanupError) {
      // oxlint-disable-next-line preserve-caught-error -- AggregateError keeps both errors.
      throw new AggregateError([error, cleanupError], 'E2E server startup and cleanup failed')
    }

    throw error
  }
}

async function run(command: string, args: Array<string>, env: NodeJS.ProcessEnv) {
  await new Promise<void>((complete, reject) => {
    execFile('node', [command, ...args], { env }, (error, stdout, stderr) => {
      if (error !== null) reject(new Error(`${args.join(' ')} failed: ${stdout}\n${stderr}`, { cause: error }))
      else complete()
    })
  })
}

/** Lets the OS choose a free loopback port. Vite binds it moments later. */
async function freePort() {
  return new Promise<number>((complete, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      // Node exposes a Unix-socket/string alternative; this probe explicitly binds TCP.
      // eslint-disable-next-line anti-slop/no-runtime-typeof
      const port = address !== null && typeof address === 'object' ? address.port : undefined
      probe.close(() =>
        port === undefined ? reject(new Error('Port probe has no TCP address')) : complete(port),
      )
    })
  })
}

/** Waits until the Worker answers a real route, failing early if Vite exits. */
async function ready(server: ChildProcess, baseURL: string, output: ReadonlyArray<string>) {
  const deadline = Date.now() + 60_000

  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null)
      throw new Error(`vite preview exited before serving:\n${output.join('')}`)

    try {
      if ((await fetch(`${baseURL}/en/`)).ok) return
    } catch {
      // Not listening yet.
    }

    await delay(100)
  }

  throw new Error(`vite preview did not serve ${baseURL} within 60s:\n${output.join('')}`)
}

async function stop(server: ChildProcess) {
  if (server.pid === undefined || server.exitCode !== null || server.signalCode !== null) return

  const exited = new Promise<void>((complete) => {
    server.once('exit', () => complete())
  })

  process.kill(-server.pid, 'SIGTERM')

  if (!(await Promise.race([exited.then(() => true), delay(5_000, false)]))) {
    process.kill(-server.pid, 'SIGKILL')
    await exited
  }
}
