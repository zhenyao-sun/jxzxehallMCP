import { apps, byId, fail, requireBusiness, sleep } from './catalog.js'
import { clickUI, DIALOGS, findAction, labelPattern, roots, settle } from './ui.js'

export async function openPortal(session) {
  const page = await session.portal()
  await page.bringToFront()
  const state = await portalState(page, session.policy)
  if (state === 'login_required') return { status: state, message: '请在专用 Chrome 窗口中进入教师登录并完成学校认证，再读取服务目录。' }
  return { status: state, message: state === 'portal_open' ? '已看到教师门户业务入口。' : '尚未确认教师门户是否加载完毕，请查看专用 Chrome 后重试。' }
}
async function portalState(page, policy) {
  if (policy.login(page.url())) return 'login_required'
  requireBusiness(page, policy)
  const deadline = Date.now() + 4500
  do {
    if (policy.login(page.url())) return 'login_required'
    for (const frame of page.frames().filter(f => policy.trusted(f.url()))) {
      const state = await frame.evaluate(() => {
        const body = document.body
        if (!body || getComputedStyle(body).display === 'none' || getComputedStyle(body).visibility === 'hidden') return null
        const text = body.innerText
        if (/可用应用|我的北理|搜索可用服务/.test(text)) return 'portal_open'
        if (/教师办事/.test(text) && /学生办事/.test(text)) return 'login_required'
        return null
      }).catch(() => null)
      if (state) return state
    }
    await sleep(160)
  } while (Date.now() < deadline)
  return 'portal_unconfirmed'
}
async function dashboard(session) {
  const page = await session.portal()
  requireBusiness(page, session.policy)
  if (!session.policy.dashboard(page.url())) fail('PORTAL_UNAVAILABLE', '没有定位到教学系统门户。')
  const state = await portalState(page, session.policy)
  if (state === 'login_required') fail('LOGIN_REQUIRED', '当前是门户游客首页，请先在专用 Chrome 中完成学校登录。')
  return page
}
async function serviceHeadings(page, policy) {
  const groups = await roots(page, policy)
  const matches = []
  for (const group of groups) {
    const headings = await group.getByRole('heading').allInnerTexts()
    for (const heading of headings) {
      const app = apps.find(item => labelPattern(item.name).test(heading))
      if (app && !matches.some(item => item.id === app.id) && await group.getByRole('heading', { name: labelPattern(app.name) }).first().isVisible()) matches.push(app)
    }
  }
  return matches
}
// The native AMP dashboard renders both the narrow rail and the full panel into
// the same document; the text on the narrow rail is a child of the hover target.
async function ampButton(page, policy, selector, label) {
  const found = []
  for (const scope of await roots(page, policy)) {
    for (const element of await scope.locator(selector).all()) {
      if (!(await element.isVisible())) continue
      const matches = await element.evaluate((el, wanted) => {
        const norm = s => (s || '').normalize('NFKC').replace(/[\s\uE000-\uF8FF]/g, '').replace(/[（(]?\d+[）)]?$/, '')
        const parts = [el, ...el.querySelectorAll('span,.amp-str-cut,.amp-left-aside-canuseapp-name')]
        return parts.some(part => norm(part.innerText) === norm(wanted))
      }, label)
      if (matches) found.push(element)
    }
  }
  if (found.length > 1) fail('AMBIGUOUS_CONTROL', '门户显示了多个同名可见导航入口。', { label })
  return found[0]
}
export async function revealPortalSection(page, policy, name, { railLabel = name, right = false } = {}) {
  const fullSelector = right ? '.amp-aside-right-tab-item' : '.amp-left-tab-item:not(.amp-aside-right-tab-item)'
  const full = () => ampButton(page, policy, fullSelector, name)
  let tab = await full()
  const rail = await ampButton(page, policy, '.amp-aside-box-mini-item', railLabel)
  if (!tab && !rail) return false
  async function expanded(timeout) {
    const end = Date.now() + timeout
    do {
      const visible = await full()
      if (visible) return visible
      await sleep(100)
    } while (Date.now() < end)
  }
  if (!tab && rail) {
    await rail.hover({ timeout: 2500 })
    tab = await expanded(650)
    if (!tab && await rail.isVisible()) {
      await clickUI(rail, railLabel)
      tab = await expanded(1200)
    }
  }
  if (tab && !(await tab.evaluate(el => el.classList.contains('amp-active') || el.getAttribute('aria-selected') === 'true'))) {
    await clickUI(tab, name)
  }
  return true
}
async function showCatalog(session) {
  const page = await dashboard(session)
  const policy = session.policy
  const launcher = await findAction(page, policy, '进入服务')
  if (launcher) {
    // A modal left open by a previous portal operation obscures the catalog.
    const modal = await roots(page, policy, { selector: DIALOGS })
    const close = modal.length ? await findAction(page, policy, '关闭', { scopes: modal }) : undefined
    if (close) await clickUI(close, '关闭')
    else await page.goto(policy.portal, { waitUntil: 'domcontentloaded' })
  }
  if ((await serviceHeadings(page, policy)).length === apps.length) return page
  if (await revealPortalSection(page, policy, '可用应用')) {
    const deadline = Date.now() + 2300
    do {
      const all = await ampButton(page, policy, 'li:has(> .amp-left-aside-canuseapp-name)', '全部')
      if (all) {
        await clickUI(all, '全部')
        await settle(page, policy)
        return page
      }
      await sleep(130)
    } while (Date.now() < deadline)
  }
  const navigation = await findAction(page, policy, '可用应用', { wait: 2000 })
  let all = await findAction(page, policy, '全部', { allowCount: true })
  if (navigation && !all) {
    await navigation.hover({ timeout: 2500 }).catch(() => {})
    all = await findAction(page, policy, '全部', { allowCount: true, wait: 300 })
    if (!all) {
      await clickUI(navigation, '可用应用')
      all = await findAction(page, policy, '全部', { allowCount: true, wait: 1200 })
    }
  }
  if (all) await clickUI(all, '全部')
  await settle(page, policy)
  return page
}
export async function listServices(session, { query = '' } = {}) {
  const page = await showCatalog(session)
  const seen = await serviceHeadings(page, session.policy)
  // Some layouts use ordinary text for service cards. Only return entries actually on screen.
  const visible = [...seen]
  for (const app of apps) {
    if (!visible.some(item => item.id === app.id) && await findAction(page, session.policy, app.name, { sameService: true })) visible.push(app)
  }
  if (!visible.length) fail('CATALOG_UNAVAILABLE', '当前门户未显示已登记的教师应用。请确认登录状态与可用应用视图。')
  const term = query.normalize('NFKC').toLowerCase().trim()
  const matches = visible.filter(app => (app.name + ' ' + app.id).normalize('NFKC').toLowerCase().includes(term))
  return { visibleCount: visible.length, services: matches.map(({ id, name }) => ({ id, name })) }
}

async function selectCard(session, page, app) {
  const element = await findAction(page, session.policy, app.name, { heading: true, sameService: true, wait: 2500 })
  if (!element) fail('APP_UNAVAILABLE', '当前账号的可用应用中未找到该应用。', { app: app.id })
  await clickUI(element, app.name)
}
function appIdentity(page) {
  const url = new URL(page.url())
  const module = url.pathname.match(/^(.*?\/sys\/[^/]+)(?:\/|$)/)
  return url.origin + (module?.[1] || url.pathname)
}
async function launchResult(session, home, previous, beforeURL, popups) {
  const relevant = []
  for (const candidate of home.context().pages()) {
    if (previous.has(candidate) || candidate.isClosed() || candidate.url() === 'about:blank') continue
    if (popups.has(candidate) || await candidate.opener() === home) relevant.push(candidate)
  }
  if (relevant.length > 1) fail('AMBIGUOUS_LAUNCH', '门户打开了多个关联窗口，无法确认目标应用。')
  const page = relevant[0]
  if (page) {
    requireBusiness(page, session.policy)
    return page
  }
  if (home.url() !== beforeURL && !session.policy.dashboard(home.url())) {
    requireBusiness(home, session.policy)
    return home
  }
  return undefined
}
export async function openApp(session, { app: id, fromPortal = false }) {
  const app = byId.get(id)
  if (!app) fail('APP_UNKNOWN', '应用不在此次登记的教师服务范围。')
  const active = session.appPages.get(id)
  if (!fromPortal && active && !active.isClosed() && session.policy.trusted(active.url()) && appIdentity(active) === session.appIdentities.get(id)) {
    await active.bringToFront()
    return { app: id, name: app.name, status: 'open' }
  }
  const home = await showCatalog(session)
  const beforeURL = home.url()
  const previous = new Set(home.context().pages())
  const popups = new Set()
  const record = p => popups.add(p)
  home.on('popup', record)
  try {
    await selectCard(session, home, app)
    let entered = false
    const until = Date.now() + 11000
    do {
      const destination = await launchResult(session, home, previous, beforeURL, popups)
      if (destination) {
        await settle(destination, session.policy)
        bindAppPage(session, id, destination)
        if (destination === session.home) session.home = undefined
        await destination.bringToFront()
        return { app: id, name: app.name, status: 'open' }
      }
      if (!entered) {
        const enter = await findAction(home, session.policy, '进入服务')
        if (enter) { await clickUI(enter, '进入服务'); entered = true }
      }
      await sleep(150)
    } while (Date.now() < until)
  } finally { home.off('popup', record) }
  fail('APP_LAUNCH_UNVERIFIED', '未确认应用打开。请查看专用 Chrome 的服务说明、弹窗或权限提示。', { app: id })
}
export function bindAppPage(session, id, page) {
  requireBusiness(page, session.policy)
  session.appPages.set(id, page)
  session.appIdentities.set(id, appIdentity(page))
  session.formTargets.delete(id)
}
export async function appPage(session, id) {
  let page = session.appPages.get(id)
  if (!page || page.isClosed()) {
    await openApp(session, { app: id })
    page = session.appPages.get(id)
  }
  requireBusiness(page, session.policy)
  if (appIdentity(page) !== session.appIdentities.get(id)) {
    session.appPages.delete(id)
    session.formTargets.delete(id)
    fail('APP_CHANGED', '该窗口已离开原应用。请重新打开目标服务。')
  }
  return page
}

async function favoriteControl(page, policy) {
  const onLabels = ['取消收藏', '取消收藏此应用', '取消收藏应用', '已收藏']
  const offLabels = ['收藏此应用', '收藏应用']
  if (!(await findAction(page, policy, '进入服务'))) return undefined
  const modal = await roots(page, policy, { selector: DIALOGS })
  const scopes = modal.length ? modal : await roots(page, policy)
  const states = []
  for (const [value, labels] of [[false, offLabels], [true, onLabels]]) {
    for (const label of labels) {
      const element = await findAction(page, policy, label, { scopes })
      if (element) { states.push({ value, element, label }); break }
    }
  }
  if (states.length === 1) return states[0]
}
export async function setFavorite(session, { app: id, favorite }) {
  const app = byId.get(id)
  const page = await showCatalog(session)
  await selectCard(session, page, app)
  const policy = session.policy
  const before = await favoriteControl(page, policy)
  if (!before) fail('FAVORITE_UNAVAILABLE', '没有读取到该应用说明中的收藏状态，未执行变更。')
  if (before.value === favorite) return { app: id, favorite, changed: false }
  try {
    await clickUI(before.element, before.label)
    for (let attempt = 0; attempt < 10; attempt++) {
      const current = await favoriteControl(page, policy)
      if (current?.value === favorite) return { app: id, favorite, changed: true }
      await sleep(180)
    }
  } catch (error) { if (['UNSUPPORTED_ACTION', 'CONTROL_DISABLED'].includes(error.code)) throw error }
  fail('WRITE_OUTCOME_UNKNOWN', '已尝试更改收藏，未核验新的状态。请先读取收藏列表。')
}

export async function listFavorites(session, { inspectCards = false } = {}) {
  const page = await showCatalog(session)
  const policy = session.policy
  const native = await revealPortalSection(page, policy, '我的收藏')
  if (native) await settle(page, policy)
  if (native) {
    const regions = await roots(page, policy, { selector: '.amp-personal-asideleft-myfavorite' })
    if (regions.length === 1) {
      const region = regions[0]
      const visible = await region.innerText()
      const services = []
      for (const app of apps) if (await findAction(page, policy, app.name, { scopes: [region], sameService: true })) services.push({ id: app.id, name: app.name })
      if (services.length) return { source: 'native_favorites', status: 'items_visible', services, emptyConfirmed: false }
      if (/暂无(?:任何)?收藏|(?:没有|尚未|还未)收藏(?:任何)?(?:应用|服务)|还没有收藏/.test(visible)) {
        return { source: 'native_favorites', status: 'empty_confirmed', services, emptyConfirmed: true }
      }
      if (/加载失败|网络异常/.test(visible)) fail('FAVORITES_LOAD_FAILED', '收藏区域报告加载失败。')
      if (/加载中|正在加载/.test(visible) || await region.locator('[aria-busy="true"]:visible,.amp-loading:visible').count()) {
        fail('FAVORITES_LOADING', '收藏区域仍在加载，请稍后重试。')
      }
      if (!inspectCards) {
        const settings = await region.locator('.amp-myfavorite-set:visible').count()
        return { source: 'native_favorites', status: settings ? 'settings_only' : 'no_items_visible', services, emptyConfirmed: false }
      }
    }
  }
  for (const label of ['我的收藏', '已收藏应用', '收藏的应用', '收藏应用']) {
    const entry = native && label === '我的收藏' ? undefined : await findAction(page, policy, label)
    if (entry || (native && label === '我的收藏')) {
      if (entry) await clickUI(entry, label)
      await settle(page, policy)
      for (const empty of ['暂无收藏', '暂无收藏应用', '您还没有收藏应用', '暂无收藏服务', '您还没有收藏服务', '您还未收藏任何应用']) {
        if (await findAction(page, policy, empty)) return { services: [], emptyConfirmed: true }
      }
      const panels = await roots(page, policy, { selector: '[class*="collect" i],[class*="favorite" i]' })
      const dedicated = panels.length ? panels : await roots(page, policy, { selector: '[role="tabpanel"]:not([hidden])' })
      const scope = panels.length || dedicated.length === 1 ? dedicated : []
      const content = []
      for (const app of apps) if (scope.length && await findAction(page, policy, app.name, { scopes: scope, sameService: true })) content.push({ id: app.id, name: app.name })
      if (content.length) return { services: content, emptyConfirmed: false }
      break
    }
  }
  if (inspectCards) {
    const { services } = await listServices(session)
    const favorites = [], unverified = []
    for (const app of services) {
      const catalog = await showCatalog(session)
      await selectCard(session, catalog, app)
      const state = await favoriteControl(catalog, policy)
      if (!state) unverified.push(app.id)
      else if (state.value) favorites.push(app)
    }
    return { source: 'service_cards', services: favorites, unverified, emptyConfirmed: !unverified.length && !favorites.length }
  }
  fail('FAVORITES_UNVERIFIED', '未能将单独的收藏区域或明确的空状态与门户其他应用列表区分。')
}
