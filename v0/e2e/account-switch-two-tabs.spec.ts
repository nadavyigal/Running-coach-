import { expect, test, type BrowserContext, type Page } from '@playwright/test'

// Two real tabs share one browser profile, with Web Locks removed. The server is
// scripted here and keeps one backup per account; each tab can have its own session.
const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const T0 = '2026-12-01T08:00:00.000Z'

type Server = { session: string | null; backups: Record<string, any>; offline: boolean; authOffline?: boolean; broken?: boolean; puts: Array<{ owner: string; name: string }> }

const account = (id: string) => ({ id, email: `${id.slice(-1)}@example.test` })
const backup = (name: string, firstRunId: number, userId = 1) => ({
  version: 1, capturedAt: `backup-${name}`, plan: null, workouts: [], goals: [], routes: [],
  user: { id: userId, name, goal: 'habit', experience: 'beginner', daysPerWeek: 3, preferredTimes: ['morning'],
    onboardingComplete: true, createdAt: T0, updatedAt: T0 },
  runs: Array.from({ length: 200 }, (_, i) => ({ id: firstRunId + i, userId, type: 'easy', distance: 5, duration: 1800,
    notes: name, completedAt: T0, createdAt: T0 })),
})

async function serve(target: BrowserContext | Page, server: Server) {
  await target.route('**/api/auth/session', (route) =>
    server.authOffline ? route.abort('internetdisconnected') : route.fulfill({ json: { user: server.session ? account(server.session) : null, profileId: null } }))
  await target.route('**/api/auth/logout', (route) => { server.session = null; return route.fulfill({ json: { ok: true } }) })
  await target.route('**/api/auth/login', (route) => {
    server.session = route.request().postDataJSON().email.startsWith('a') ? A : B
    return route.fulfill({ json: { user: account(server.session), profile: null } })
  })
  await target.route('**/api/user-memory', async (route) => {
    if (server.offline) return route.abort('internetdisconnected')
    if (server.broken) return route.fulfill({ status: 500, json: {} })
    const owner = route.request().headers()['x-runsmart-memory-owner'] ?? ''
    if (!server.session) return route.fulfill({ status: 401, json: {} })
    if (owner !== server.session) return route.fulfill({ status: 409, json: {} })
    if (route.request().method() === 'PUT') {
      const { snapshot } = route.request().postDataJSON()
      server.backups[owner] = snapshot
      server.puts.push({ owner, name: snapshot.user.name })
      return route.fulfill({ json: { ok: true } })
    }
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 60))
    return route.fulfill({ json: { snapshot: server.backups[owner] ?? null, profileId: null } })
  })
}

// Reads and writes IndexedDB directly, so the checks do not depend on app code.
const idb = (page: Page, database: string, table: string, put?: unknown) =>
  page.evaluate(async ([name, store, row]) => {
    // Opening a missing database would create it empty, before the app does.
    if (!(await indexedDB.databases()).some((entry) => entry.name === name)) return []
    return new Promise<any[]>((resolve, reject) => {
    const open = indexedDB.open(name as string)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction(store as string, row ? 'readwrite' : 'readonly')
      if (row) tx.objectStore(store as string).put(row)
      const all = tx.objectStore(store as string).getAll()
      tx.oncomplete = () => { open.result.close(); resolve(all.result) }
      tx.onerror = () => reject(tx.error)
    }
    })
  }, [database, table, put ?? null] as const)

const databaseOf = async (page: Page, owner: string): Promise<string | undefined> =>
  (await idb(page, 'RunSmartAccounts', 'databases').catch(() => [])).find((row) => row.owner === owner)?.name

const rowsOf = async (page: Page, owner: string, table: string): Promise<any[]> => {
  const name = await databaseOf(page, owner)
  return name ? idb(page, name, table).catch(() => []) : []
}

const prepare = (context: BrowserContext) =>
  context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', { value: undefined, configurable: true })
    localStorage.setItem('beta_signup_complete', 'true')
    localStorage.setItem('has_seen_welcome_modal', 'true')
  })

test('two tabs restoring two accounts at the same time never mix their rows', async ({ browser }) => {
  for (let round = 0; round < 5; round += 1) {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    await prepare(context)
    const backups = { [A]: backup('A', 1), [B]: backup('B', 1001) }
    const [tabA, tabB] = [await context.newPage(), await context.newPage()]
    await serve(tabA, { session: A, backups, offline: false, puts: [] })
    await serve(tabB, { session: B, backups, offline: false, puts: [] })
    await Promise.all([tabA.goto('/today'), tabB.goto('/today')])

    expect(await tabB.evaluate(() => navigator.locks === undefined)).toBe(true)
    for (const [owner, label] of [[A, 'A'], [B, 'B']] as const) {
      await expect.poll(async () => (await rowsOf(tabB, owner, 'runs')).length).toBe(200)
      // Polled because a tab may be reloading for the other tab's account; a mixed database never becomes clean.
      await expect.poll(async () => [...new Set((await rowsOf(tabB, owner, 'runs')).map((row) => row.notes))]).toEqual([label])
      await expect.poll(async () => (await rowsOf(tabB, owner, 'users')).map((row) => row.name)).toEqual([label])
    }
    expect(await databaseOf(tabB, A)).not.toBe(await databaseOf(tabB, B))
    await context.close()
  }
})

test('sign-in, sign-out and a second account: the other tab follows and data outside the backup returns', async ({ context }) => {
  await prepare(context)
  const server: Server = { session: null, backups: { [B]: backup('B', 1001) }, offline: false, puts: [] }
  await serve(context, server)
  const tab1 = await context.newPage()
  await tab1.goto('/today')
  await expect.poll(async () => (await rowsOf(tab1, 'signed-out', 'users')).length).toBe(1)
  const guestDatabase = (await databaseOf(tab1, 'signed-out'))!
  const [guest] = await idb(tab1, guestDatabase, 'users')
  await idb(tab1, guestDatabase, 'users', { ...guest, name: 'A', onboardingComplete: true })
  await idb(tab1, guestDatabase, 'subjectiveWellness', { userId: guest.id, date: new Date(T0), notes: 'A slept badly' })

  // Sign in as A through the real form.
  await tab1.goto('/profile')
  await tab1.getByRole('button', { name: /^(log ?in|sign ?in)$/i }).first().click()
  await tab1.getByRole('tab', { name: 'Log In' }).click()
  await tab1.locator('#login-email').fill('a@example.test')
  await tab1.locator('#login-password').fill('test-password')
  await tab1.locator('form button[type=submit]').click()
  await expect.poll(() => databaseOf(tab1, A).catch(() => undefined)).toBe(guestDatabase)
  await expect.poll(() => server.puts.length).toBeGreaterThan(0)

  const tab2 = await context.newPage()
  await tab2.goto('/today')
  await tab2.getByRole('button', { name: 'Later' }).click()
  await tab2.getByRole('button', { name: /sync and account/i }).click()

  // Sign out in tab 2: tab 1 must leave A's data too.
  await tab2.evaluate(() => { (window as any).startedAsA = true })
  await tab2.getByRole('button', { name: /sign out/i }).click()
  // The page starts again, so nothing A had in progress can finish in the next data.
  await expect.poll(() => tab2.evaluate(() => (window as any).startedAsA ?? 'new page').catch(() => null)).toBe('new page')
  await expect.poll(() => databaseOf(tab2, 'signed-out')).toBeTruthy()
  for (const tab of [tab1, tab2]) await expect(tab.getByText('What is your main goal?')).toBeVisible()
  expect((await rowsOf(tab2, 'signed-out', 'users')).some((row) => row.name === 'A')).toBe(false)
  await tab1.close()

  // B, then A again.
  server.session = B
  await tab2.goto('/today')
  await expect.poll(async () => (await rowsOf(tab2, B, 'runs')).length).toBe(200)
  expect(await rowsOf(tab2, B, 'subjectiveWellness')).toEqual([])
  server.session = A
  await tab2.goto('/today')
  await expect.poll(() => tab2.evaluate(() => localStorage.getItem('runsmart_memory_owner'))).toBe(A)
  expect((await rowsOf(tab2, A, 'subjectiveWellness')).map((row) => row.notes)).toEqual(['A slept badly'])
  expect((await rowsOf(tab2, A, 'users')).map((row) => row.name)).toEqual(['A'])

  // Whatever was uploaded went under the account it belongs to.
  for (const { owner, name } of server.puts) expect(name).toBe(owner === A ? 'A' : 'B')
})

test('offline start with empty local data creates no user, and reconnecting restores the backup', async ({ context }) => {
  await prepare(context)
  const server: Server = { session: A, backups: { [A]: backup('A', 1) }, offline: false, puts: [] }
  await serve(context, server)
  const page = await context.newPage()
  await page.goto('/today')
  await expect.poll(async () => (await rowsOf(page, A, 'users')).length).toBe(1)
  const database = (await databaseOf(page, A))!
  await page.goto('/robots.txt') // same origin, no app code that could write meanwhile
  await page.evaluate((name) => new Promise<void>((resolve) => {
    const open = indexedDB.open(name)
    open.onsuccess = () => {
      const tx = open.result.transaction('users', 'readwrite')
      tx.objectStore('users').clear()
      tx.oncomplete = () => { open.result.close(); resolve() }
    }
  }), database)

  server.offline = true
  await page.goto('/today')
  await expect(page.getByText('Could not load account data. Retrying.')).toBeVisible()
  await page.waitForTimeout(4000) // past the page's 3 s safety timeout
  expect(await idb(page, database, 'users')).toEqual([])

  server.offline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(async () => (await idb(page, database, 'users')).map((row) => row.name)).toEqual(['A'])
  await expect(page.getByText('Could not load account data. Retrying.')).toHaveCount(0)
})

test('first start after the update while offline does not show an empty app, and the owner gets the old data', async ({ context }) => {
  await prepare(context)
  const server: Server = { session: null, backups: {}, offline: false, puts: [] }
  await serve(context, server)
  const page = await context.newPage()
  await page.goto('/today')
  await expect.poll(async () => (await rowsOf(page, 'signed-out', 'users')).length).toBe(1)
  const old = (await databaseOf(page, 'signed-out'))!
  await page.goto('/robots.txt') // same origin, no app code
  const [guest] = await idb(page, old, 'users')
  await idb(page, old, 'users', { ...guest, name: 'A', onboardingComplete: true })
  await idb(page, old, 'subjectiveWellness', { userId: guest.id, date: new Date(T0), notes: 'A slept badly' })
  // Back to what the version before the update leaves: sync traces, no owner anywhere.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    localStorage.removeItem('runsmart_memory_owner')
    localStorage.removeItem('runsmart_memory_database')
    localStorage.setItem('last_sync_timestamp', '2026-12-01T08:00:00.000Z')
    const deletion = indexedDB.deleteDatabase('RunSmartAccounts')
    deletion.onsuccess = () => resolve()
    deletion.onerror = () => reject(deletion.error)
  }))

  server.session = A
  server.authOffline = true
  server.offline = true
  await page.goto('/today')
  await expect(page.getByText('Could not verify the account. Please reconnect and reload.')).toBeVisible()
  await page.waitForTimeout(4000) // past the page's 3 s safety timeout
  await expect(page.getByText('What is your main goal?')).toHaveCount(0)
  expect(await databaseOf(page, 'signed-out')).toBeUndefined()

  server.authOffline = false
  server.offline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => databaseOf(page, A).catch(() => undefined)).toBe(old)
  await expect.poll(async () => (await rowsOf(page, A, 'users')).map((row) => row.name)).toEqual(['A'])
  expect((await rowsOf(page, A, 'subjectiveWellness')).map((row) => row.notes)).toEqual(['A slept badly'])
})

test('offline start shows the account data, and neither the connection nor another account stops a run', async ({ context }) => {
  await prepare(context)
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 32.08, longitude: 34.78, accuracy: 5 })
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString()
  const server: Server = { session: A, offline: false, puts: [], backups: { [A]: {
    ...backup('A', 1),
    plan: { id: 1, userId: 1, title: 'Plan of A', isActive: true, planType: 'basic', totalWeeks: 4, startDate: day(-2), endDate: day(26), createdAt: T0, updatedAt: T0 },
    workouts: [{ id: 1, planId: 1, week: 1, day: 'Mon', type: 'easy', distance: 5, completed: false, scheduledDate: day(0), createdAt: T0, updatedAt: T0 }],
  } } }
  await serve(context, server)
  const page = await context.newPage()
  await page.goto('/today')
  await expect.poll(async () => (await rowsOf(page, A, 'plans')).length).toBe(1)
  await expect.poll(() => server.puts.length).toBeGreaterThan(0)

  server.offline = server.authOffline = true
  await page.goto('/today?screen=plan')
  await expect(page.getByText('Plan of A').first()).toBeVisible()
  await expect(page.getByText(/no training plan found/i)).toHaveCount(0)

  await page.goto('/today?screen=record')
  await page.getByRole('button', { name: 'Later' }).click({ timeout: 3000 }).catch(() => undefined)
  await page.getByRole('button', { name: 'Start Run' }).click()
  const pause = page.getByRole('button', { name: /pause/i })
  await expect(pause).toBeVisible()
  await page.evaluate(() => { (window as any).samePage = true })
  server.puts.length = 0

  // The connection returns: the same run goes on, and the backup works again.
  server.offline = server.authOffline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => server.puts.length).toBeGreaterThan(0)
  await expect(pause).toBeVisible()

  // Another tab signs in as B: this tab finishes A's run first.
  server.session = B
  const other = await context.newPage()
  await other.goto('/today')
  await expect.poll(() => other.evaluate(() => localStorage.getItem('runsmart_memory_owner'))).toBe(B)
  await page.waitForTimeout(1500)
  await expect(pause).toBeVisible()
  expect(await page.evaluate(() => (window as any).samePage)).toBe(true)

  await page.getByRole('button', { name: /stop/i }).click()
  await expect.poll(() => page.evaluate(() => (window as any).samePage ?? 'new page').catch(() => null)).toBe('new page')
  expect(await rowsOf(other, B, 'activeRecordingSessions')).toEqual([])
  for (const { owner, name } of server.puts) expect(name).toBe(owner === A ? 'A' : 'New Runner')
})

test('an account whose backup cannot be read, on a phone, can sign out and use the app', async ({ context }) => {
  await prepare(context)
  const server: Server = { session: A, backups: {}, offline: false, broken: true, puts: [] }
  await serve(context, server)
  const page = await context.newPage()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/today')
  await expect(page.getByText('Could not load account data. Retrying.')).toBeVisible()
  const signOut = page.getByRole('button', { name: 'Sign out' })
  await expect(signOut).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: test.info().outputPath('waiting.png') })
  await signOut.click()
  await expect(page.getByText('What is your main goal?')).toBeVisible()
  expect(await databaseOf(page, A)).toBeUndefined()
  expect(server.puts).toEqual([])
})
