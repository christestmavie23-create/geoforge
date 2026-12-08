// Test de bout en bout des outils de la phase 2 (coupe, zones, détroit, subdivisions, eau, sommets).
// Prérequis : Playwright + Chromium, serveur lancé (npm run dev). Usage : node scripts/e2e-phase2.mjs [url]
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')

const APP_URL = process.argv[2] ?? 'http://localhost:5173/'
const OUT = new URL('../e2e-output/', import.meta.url).pathname
await import('node:fs').then((fs) => fs.mkdirSync(OUT, { recursive: true }))
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning' ? errors.push(`${m.type()}: ${m.text()}`) : null))

const step = (s) => console.log('▶', s)
const expect = (cond, msg) => {
  if (!cond) throw new Error('ÉCHEC : ' + msg)
  console.log('  ✓', msg)
}
const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` })
const wait = (ms) => page.waitForTimeout(ms)

await page.goto(APP_URL)
await page.waitForSelector('.map[data-ready="true"]', { timeout: 30000 })
await page.waitForFunction(() => window.__geoforgeMap?.querySourceFeatures('territories').length > 0, null, { timeout: 20000 })
await wait(1000)

const view = (center, zoom) => page.evaluate(([c, z]) => window.__geoforgeMap.jumpTo({ center: c, zoom: z }), [center, zoom])
const px = (lng, lat) =>
  page.evaluate(([lng, lat]) => {
    const p = window.__geoforgeMap.project([lng, lat])
    const r = window.__geoforgeMap.getContainer().getBoundingClientRect()
    return { x: p.x + r.left, y: p.y + r.top }
  }, [lng, lat])
const click = async (lng, lat, shift = false) => {
  const p = await px(lng, lat)
  if (shift) await page.keyboard.down('Shift')
  await page.mouse.click(p.x, p.y)
  if (shift) await page.keyboard.up('Shift')
  await wait(250)
}
/** Trace des points ; un polygone est fermé en recliquant sur le premier point. */
const draw = async (pts, polygon) => {
  for (const [lng, lat] of pts) await click(lng, lat)
  if (polygon) await click(pts[0][0], pts[0][1])
  else await page.keyboard.press('Enter')
  await page.waitForSelector('.dialog', { timeout: 10000 })
  await wait(500)
}
const tool = (id) => page.click(`.toolbox .tool[data-tool="${id}"]`)
const confirm = async () => {
  const err = await page.locator('.dialog .warnings.error').count()
  if (err) throw new Error('ÉCHEC : erreur dans le dialogue : ' + (await page.locator('.dialog .warnings.error').textContent()))
  await page.click('.dialog button[type=submit]')
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 10000 })
  await wait(500)
}
const stat = async (i) => Number(await page.locator('.world-stats b').nth(i).textContent())
const present = () => page.locator('.history li.present').textContent()
const inspectorName = () => page.locator('.inspector .name-field input').first().inputValue()

const initial = await stat(0)

step('Coupe de la France')
await page.fill('.search input', 'France')
await page.waitForSelector('.search-results li')
await page.keyboard.press('Enter')
await wait(1500)
await view([2.5, 46.6], 4.6)
await wait(400)
await tool('split')
expect((await page.locator('.banner').count()) === 1, 'bandeau de tracé affiché')
await shot('p2-01-trace-coupe')
await draw(
  [
    [-6, 47.3],
    [2.5, 46.9],
    [9, 46.5],
  ],
  false,
)
await shot('p2-02-apercu-coupe')
await page.fill('.dialog input[maxlength="80"]', 'Francie du Nord')
await confirm()
expect((await stat(0)) === initial + 1, `un territoire de plus (${initial} → ${await stat(0)})`)
expect((await page.locator('.selection-list li').count()) === 2, 'les deux parties sont sélectionnées')
expect(/Partition/.test(await present()), `historique : ${await present()}`)
await shot('p2-03-coupe')
await page.keyboard.press('Control+z')
await wait(500)
expect((await stat(0)) === initial, 'annulation de la coupe')

step('Zone : l’Alsace fait sécession')
await page.keyboard.press('Escape')
await view([7.7, 48.1], 6)
await wait(400)
await tool('zone')
await draw(
  [
    [7.0, 47.4],
    [8.4, 47.4],
    [8.4, 48.9],
    [7.0, 48.9],
  ],
  true,
)
expect((await page.locator('.choice').count()) === 4, '4 modes proposés')
await page.fill('.dialog input[maxlength="80"]', 'Alsace libre')
await shot('p2-04-zone')
await confirm()
expect((await inspectorName()) === 'Alsace libre', 'nouveau territoire « Alsace libre » sélectionné')
expect((await stat(0)) === initial + 1, 'compte des territoires +1')

step('Zone : annexion par l’Allemagne (choix du mode)')
await page.keyboard.press('Escape')
await tool('zone')
await draw(
  [
    [5.6, 48.6],
    [6.9, 48.6],
    [6.9, 49.4],
    [5.6, 49.4],
  ],
  true,
)
await page.click('.choice:has-text("Annexer")')
await page.selectOption('.dialog select', { label: 'Allemagne' })
await wait(600)
const gain = await page.locator('.merge-stats strong').first().textContent()
expect(/^\+/.test(gain), `gain affiché : ${gain}`)
await confirm()
expect((await inspectorName()) === 'Allemagne', 'Allemagne sélectionnée après annexion')
await shot('p2-05-annexion')

step('Île en plein Atlantique')
await page.keyboard.press('Escape')
await view([-30, 40], 5)
await wait(400)
await tool('island')
await draw(
  [
    [-31, 39.4],
    [-29, 39.3],
    [-28.8, 40.6],
    [-30.6, 40.8],
  ],
  true,
)
expect(await page.locator('.choice.on:has-text("Nouvelle terre")').count(), 'mode « Nouvelle terre » présélectionné')
await page.fill('.dialog input[maxlength="80"]', 'Atlantide')
await confirm()
expect((await inspectorName()) === 'Atlantide', 'Atlantide est née')
await shot('p2-06-ile')

step('Détroit à travers l’isthme de Panama')
await page.keyboard.press('Escape')
await view([-79.8, 9.1], 7)
await wait(500)
await tool('strait')
await draw(
  [
    [-80.25, 9.75],
    [-79.25, 8.55],
  ],
  false,
)
await page.locator('.dialog input[type=range]').fill('10')
await wait(900)
await shot('p2-07-detroit')
const sub = await page.locator('.merge-stats strong').first().textContent()
expect(/km²/.test(sub), `terres submergées : ${sub}`)
await confirm()
expect(/Détroit/.test(await present()), 'détroit dans l’historique')
const panama = await page.evaluate(() => {
  const m = window.__geoforgeMap
  return m.queryRenderedFeatures(m.project([-79.75, 9.15]), { layers: ['territory-fill'] }).length
})
expect(panama === 0, 'le milieu du tracé est désormais en mer')

step('Subdivisions : fusion de deux départements bretons')
await page.keyboard.press('2')
await view([-3.3, 48.2], 6.5)
await page.waitForFunction(() => window.__geoforgeMap.querySourceFeatures('units').length > 50, null, { timeout: 20000 })
await wait(800)
await click(-4.1, 48.25)
const fin = await inspectorName()
expect(/Finist/.test(fin), `département sélectionné : ${fin}`)
await click(-2.85, 48.35, true)
expect((await page.locator('.selection-list li').count()) === 2, '2 subdivisions sélectionnées')
await page.keyboard.press('f')
await page.waitForSelector('.dialog')
await page.fill('.dialog input[maxlength="80"]', 'Basse-Bretagne')
await confirm()
expect((await inspectorName()) === 'Basse-Bretagne', 'subdivision fusionnée sélectionnée')
await shot('p2-08-fusion-subdivisions')

step('Subdivisions : indépendance des Pyrénées-Orientales')
await view([2.5, 42.6], 7)
await wait(600)
await click(2.55, 42.62)
const po = await inspectorName()
expect(/Pyr/.test(po), `sélection : ${po}`)
await page.click('.inspector button:has-text("Indépendance")')
await page.waitForSelector('.dialog')
await wait(400)
await confirm()
expect((await page.locator('.levels button.on').textContent()).includes('Pays'), 'retour au niveau « Pays »')
expect(/Pyr/.test(await inspectorName()), 'le nouveau territoire est sélectionné')
await shot('p2-09-independance')

step('Subdivisions : rattachement du Nord à la Belgique')
await page.keyboard.press('2')
await view([3.4, 50.4], 6.8)
await page.waitForFunction(() => window.__geoforgeMap.querySourceFeatures('units').length > 50, null, { timeout: 20000 })
await wait(600)
await click(3.2, 50.45)
const nord = await inspectorName()
await page.click('.inspector button:has-text("Rattacher")')
expect((await page.locator('.banner').textContent()).includes('Rattacher'), 'bandeau de choix du territoire')
await click(4.6, 50.6)
await page.waitForSelector('.dialog')
await wait(400)
await confirm()
const owner = await page.locator('.inspector .owner').textContent()
expect(/Belgique/.test(owner), `${nord} appartient désormais à : ${owner}`)
await shot('p2-10-rattachement')

step('Subdivisions : regroupement par régions (France)')
await view([2.4, 46.6], 5.2)
await wait(800)
await click(1.7, 47.3)
const before = await page.evaluate(() => window.__geoforgeMap.querySourceFeatures('units').filter((f) => String(f.properties.id).startsWith('FRA')).length)
await page.click('.inspector button:has-text("Regrouper")')
await wait(1500)
const toast = await page.locator('.toast').last().textContent()
expect(/régions formées/.test(toast), toast)
await shot('p2-11-regions')
void before

step('Eau : nouveau lac au Sahara puis rivière')
await page.keyboard.press('3')
await view([6, 26], 5.5)
await wait(400)
await tool('lake')
await draw(
  [
    [5, 25],
    [7, 25],
    [7.3, 26.5],
    [5.2, 27],
  ],
  true,
)
await page.fill('.dialog input[maxlength="80"]', 'Lac du Hoggar')
await confirm()
expect((await inspectorName()) === 'Lac du Hoggar', 'lac créé et sélectionné')
await page.keyboard.press('Escape')
await tool('river')
await draw(
  [
    [6, 25.5],
    [5, 28],
    [3.5, 30],
  ],
  false,
)
await confirm()
expect(/cours d’eau/i.test(await page.locator('.inspector .badge').textContent()), 'rivière créée')
await shot('p2-12-lac-riviere')

step('Eau : Grands Lacs Michigan + Huron reliés')
await page.keyboard.press('Escape')
await view([-84.5, 44.5], 5.2)
await wait(700)
await click(-87.0, 43.8)
const lake1 = await inspectorName()
await click(-82.4, 44.7, true)
expect((await page.locator('.selection-list li').count()) === 2, `2 lacs sélectionnés (${lake1}…)`)
await page.keyboard.press('f')
await page.waitForSelector('.dialog')
await wait(600)
await shot('p2-13-grands-lacs')
await confirm()
expect((await page.locator('.inspector .badge').textContent()).includes('Lac'), 'lac fusionné sélectionné')

step('Contours : déplacer un sommet de la frontière franco-espagnole')
await page.keyboard.press('1')
await view([-1.2, 43.1], 8)
await wait(600)
await click(-1.6, 42.7)
await tool('vertex')
await page.waitForFunction(() => window.__geoforgeMap.querySourceFeatures('handles').length > 10, null, { timeout: 10000 })
await wait(500)
const h = await page.evaluate(() => {
  const m = window.__geoforgeMap
  const r = m.getContainer().getBoundingClientRect()
  const c = m.project(m.getCenter())
  const fs = m.queryRenderedFeatures({ layers: ['handle-vertex'] })
  fs.sort((a, b) => {
    const pa = m.project(a.geometry.coordinates), pb = m.project(b.geometry.coordinates)
    return Math.hypot(pa.x - c.x, pa.y - c.y) - Math.hypot(pb.x - c.x, pb.y - c.y)
  })
  const p = m.project(fs[0].geometry.coordinates)
  return { x: p.x + r.left, y: p.y + r.top }
})
await page.mouse.move(h.x, h.y)
await page.mouse.down()
await page.mouse.move(h.x + 20, h.y + 15, { steps: 5 })
await page.mouse.move(h.x + 40, h.y + 30, { steps: 5 })
await page.mouse.up()
await wait(800)
const label = await present()
expect(/Contour/.test(label), `historique : ${label}`)
await shot('p2-14-sommets')
await page.keyboard.press('Escape')

step('Annulation complète puis rechargement')
await page.waitForSelector('.save-btn.saved', { timeout: 6000 })
await page.reload()
await page.waitForSelector('.map[data-ready="true"]', { timeout: 30000 })
await wait(1500)
expect((await stat(1)) >= 4, `territoires créés retrouvés après rechargement (${await stat(1)})`)
expect((await stat(3)) >= 3, `eaux créées retrouvées (${await stat(3)})`)
await view([0, 35], 2.2)
await wait(1500)
await shot('p2-15-monde')

const relevant = errors.filter((e) => !/GPU stall|WebGL|swiftshader|GroupMarkerNotSet/i.test(e))
console.log(relevant.length ? 'Messages console :\n' + relevant.join('\n') : 'Aucune erreur console.')
await browser.close()
