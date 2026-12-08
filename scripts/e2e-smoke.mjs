// Test de bout en bout de GeoForge (parcours de la phase 1) dans Chromium.
// Prérequis : Playwright installé (npm i -D playwright && npx playwright install chromium),
// serveur lancé (npm run dev). Usage : node scripts/e2e-smoke.mjs [url]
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
page.on('console', (m) => m.type() === 'error' || m.type() === 'warning' ? errors.push(`${m.type()}: ${m.text()}`) : null)

const step = (s) => console.log('▶', s)
const expect = (cond, msg) => {
  if (!cond) throw new Error('ÉCHEC : ' + msg)
  console.log('  ✓', msg)
}

await page.goto(APP_URL)
await page.waitForSelector('.map[data-ready="true"]', { timeout: 30000 })
await page.waitForFunction(() => window.__geoforgeMap?.querySourceFeatures('territories').length > 0, null, { timeout: 20000 })
await page.waitForTimeout(1500)
await page.screenshot({ path: `${OUT}01-accueil.png` })

const clickLngLat = async (lng, lat, shift = false) => {
  await page.evaluate(([lng, lat]) => window.__geoforgeMap.jumpTo({ center: [lng, lat] }), [lng, lat]).catch(() => {})
  await page.waitForTimeout(300)
  const pt = await page.evaluate(([lng, lat]) => {
    const p = window.__geoforgeMap.project([lng, lat])
    const r = window.__geoforgeMap.getContainer().getBoundingClientRect()
    return { x: p.x + r.left, y: p.y + r.top }
  }, [lng, lat])
  if (shift) await page.keyboard.down('Shift')
  await page.mouse.click(pt.x, pt.y)
  if (shift) await page.keyboard.up('Shift')
  await page.waitForTimeout(250)
}
const statCount = async (i) => Number(await page.locator('.world-stats b').nth(i).textContent())

step('Recherche « espa »')
await page.fill('.search input', 'espa')
await page.waitForSelector('.search-results li')
const first = await page.locator('.search-results li .label').first().textContent()
expect(first === 'Espagne', `premier résultat = Espagne (${first})`)
await page.keyboard.press('Enter')
await page.waitForTimeout(1500)
expect((await page.locator('.name-field input').inputValue()) === 'Espagne', 'Espagne sélectionnée et affichée')
const area = await page.locator('.stat-value').first().textContent()
expect(/km²/.test(area), `superficie affichée : ${area}`)
await page.screenshot({ path: `${OUT}02-espagne.png` })

const initial = await statCount(0)
step('Sélection multiple Espagne + Maj-clic France + Maj-clic Portugal')
await page.evaluate(() => window.__geoforgeMap.jumpTo({ zoom: 3.6 }))
await clickLngLat(2.5, 46.5, true)
await clickLngLat(-8.0, 39.6, true)
const selCount = await page.locator('.selection-list li').count()
expect(selCount === 3, `3 territoires sélectionnés (${selCount})`)
await page.screenshot({ path: `${OUT}03-selection.png` })

step('Fusion')
await page.keyboard.press('f')
await page.waitForSelector('.dialog')
await page.waitForTimeout(600)
const border = await page.locator('.merge-stats strong').nth(1).textContent()
expect(parseInt(border.replace(/\D/g, '')) > 500, `frontières supprimées : ${border}`)
await page.screenshot({ path: `${OUT}04-apercu-fusion.png` })
const proposed = await page.inputValue('.dialog input[maxlength="80"]')
expect(proposed.startsWith('Union'), `nom proposé : ${proposed}`)
await page.fill('.dialog input[maxlength="80"]', 'Ibérie-Gaule')
await page.click('.dialog .swatch[title="#f472b6"]')
await page.click('.dialog button[type=submit]')
await page.waitForTimeout(800)
expect((await page.locator('.name-field input').inputValue()) === 'Ibérie-Gaule', 'nouveau territoire sélectionné')
expect((await statCount(0)) === initial - 2, `nombre de territoires ${initial} → ${initial - 2}`)
const features = await page.evaluate(() =>
  window.__geoforgeMap.querySourceFeatures('territories').filter((f) => f.properties.id.startsWith('c-')).length,
)
expect(features > 0, 'géométrie fusionnée présente dans la source de la carte')
const hasFra = await page.evaluate(() => window.__geoforgeMap.querySourceFeatures('territories').some((f) => f.properties.id === 'FRA'))
expect(!hasFra, 'la France d’origine n’est plus affichée séparément')
await page.waitForTimeout(900)
await page.screenshot({ path: `${OUT}05-fusion.png` })

step('Annuler / rétablir')
await page.keyboard.press('Control+z')
await page.waitForTimeout(400)
expect((await statCount(0)) === initial, 'annulation : territoires d’origine restaurés')
await page.keyboard.press('Control+Shift+z')
await page.waitForTimeout(400)
expect((await statCount(0)) === initial - 2, 'rétablissement : fusion réappliquée')

step('Renommer + recolorer')
await clickLngLat(2.5, 46.5)
await page.fill('.name-field input', 'Hespérie')
await page.keyboard.press('Enter')
await page.click('.inspector .swatch[title="#4ade80"]')
await page.waitForTimeout(300)
const label = await page.locator('.history li.present').textContent()
expect(/Couleur/.test(label), `historique : ${label}`)

step('Dissocier puis refaire')
await page.click('.toolbox .tool:has-text("Dissocier")')
await page.waitForTimeout(400)
expect((await statCount(0)) === initial, 'dissociation : 3 territoires rétablis')
await page.keyboard.press('Control+z')
await page.waitForTimeout(400)

step('Persistance après rechargement')
await page.waitForSelector('.save-btn.saved', { timeout: 5000 })
await page.reload()
await page.waitForSelector('.map[data-ready="true"]', { timeout: 30000 })
await page.waitForTimeout(1200)
expect((await statCount(1)) === 1, 'le territoire créé est retrouvé après rechargement')
await page.fill('.search input', 'hesp')
await page.waitForSelector('.search-results li')
await page.keyboard.press('Enter')
await page.waitForTimeout(1600)
expect((await page.locator('.name-field input').inputValue()) === 'Hespérie', 'nom conservé : Hespérie')
await page.screenshot({ path: `${OUT}06-apres-rechargement.png` })

step('Mode plan + palette')
await page.click('.segmented button:has-text("Plan")')
await page.click('.palette:has-text("Atlas")')
await page.keyboard.press('Escape')
await page.evaluate(() => window.__geoforgeMap.jumpTo({ center: [10, 30], zoom: 1.4 }))
await page.waitForTimeout(1500)
await page.screenshot({ path: `${OUT}07-plan-atlas.png` })

const relevant = errors.filter((e) => !/GPU stall|WebGL|swiftshader|GroupMarkerNotSet/i.test(e))
console.log(relevant.length ? 'Messages console :\n' + relevant.join('\n') : 'Aucune erreur console.')
await browser.close()
