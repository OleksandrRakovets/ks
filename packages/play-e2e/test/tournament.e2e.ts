import { expect, test } from './browser'

// The built Worker requires a real Cloudflare Access token for /superadmin/, so HTTP fixtures cannot
// create a tournament here until E2E has an Access-compatible fixture path.
test.fixme('mobile bracket camera survives refresh, revalidation and Back', async ({ page, request }) => {
  const created = await request.post('/superadmin/tournaments/new/', {
    form: {
      title: 'Navigation Cup',
      gameKey: 'combined-pyramid-old',
      entrantMode: 'singles',
      bracketFormat: '16-8',
      defaultMatchTargetFrames: 3,
      defaultFrameTargetPoints: 8,
    },
  })

  const admin = new URL(created.url()).pathname
  const path = admin.replace('/superadmin/', '/en/')

  for (let i = 1; i <= 9; i++) {
    await request.post(admin, { form: { intent: 'add-entrant', member1: `Player ${i}` } })
  }

  await request.post(admin, { form: { intent: 'draw', mode: 'seeded', seededCount: 4 } })
  await request.post(admin, { form: { intent: 'start' } })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(path)
  const sheet = page.getByRole('region', { name: 'Tournament bracket' })
  await expect(sheet.getByRole('article', { name: '#2 Round 1' })).toBeVisible()
  const camera = () => sheet.locator(':scope > div').evaluate((e) => e.style.transform)
  const opened = await camera()
  await page.getByRole('navigation', { name: 'Rounds' }).getByRole('button', { name: 'LB1' }).click()
  await expect.poll(() => page.evaluate(() => history.state?.ksBracketCamera !== undefined)).toBe(true)
  const moved = await camera()
  expect(moved).not.toBe(opened)
  await page.reload()
  await expect.poll(camera).toBe(moved)
  const trigger = page.getByRole('button', { name: 'Bracket' })
  await trigger.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.getByRole('menuitem', { name: 'Live' }).click()
  await expect(page).toHaveURL(`${path}live/`)
  await expect(page.getByRole('article', { name: '#2 Round 1' })).toBeVisible()
  await request.post(admin, {
    form: { intent: 'start-live', slot: 2, tableLabel: '1', firstBreakerSeat: 'A' },
  })
  const organizer = await page.context().newPage()
  await organizer.goto(admin)
  await organizer.getByRole('button', { name: 'Ввести рахунок вручну' }).click()
  await organizer.getByLabel('Партій виграла сторона A').fill('3')
  await organizer.getByLabel('Партій виграла сторона B').fill('1')
  await organizer.getByRole('button', { name: 'Зберегти рахунок' }).click()
  await expect(organizer.getByText('Жодного матчу наживо.')).toBeVisible()
  await organizer.close()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('article', { name: '#9 WB1' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'On tables' })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(path)
  await expect.poll(camera).toBe(moved)
  expect((await request.get(`${path}round/LB1/`)).status()).toBe(200)
  expect((await request.get(`${path}round/LB4/`)).status()).toBe(404)
})
