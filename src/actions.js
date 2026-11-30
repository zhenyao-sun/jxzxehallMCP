import { byId, fail, requireBusiness, sleep } from './catalog.js'
import { appPage, bindAppPage } from './portal.js'
import { clickUI, findAction, roots, settle, snapshot, trustedFrames } from './ui.js'

export async function readApp(session, { app, offset, limit }) {
  const page = await appPage(session, app)
  await settle(page, session.policy)
  return { app, ...await snapshot(page, session.policy, { offset, limit }) }
}

export async function openView(session, { app, view, rowText }) {
  const allowed = byId.get(app).views
  if (!allowed.includes(view)) fail('VIEW_UNAVAILABLE', '此应用未登记该只读视图。', { views: allowed })
  const page = await appPage(session, app)
  const selected = await findAction(page, session.policy, view, { rowText, allowCount: true, wait: 1500 })
  if (!selected) fail('CONTROL_UNAVAILABLE', '当前页面没有显示所选视图。', { label: view })
  if (['调课申请', '实验项目申报', '调停补课申请', '调停补申请'].includes(view)) {
    const navigation = await selected.evaluate(el => !!el.closest('nav,[role="tab"],[role="tablist"],.bh-tabs,.bh-nav,.jqx-tabs-header,.el-tabs__nav,.mint-navbar'))
    if (!navigation) fail('VIEW_UNVERIFIED', '当前申请入口未识别为导航页签，请在网页核实其作用。')
  }
  const active = await selected.evaluate(el => !!el.closest('[aria-selected="true"],[aria-current="page"],.active,.bh-active,.jqx-tabs-title-selected-top'))
  const signature = p => Promise.all(trustedFrames(p, session.policy).map(f => f.locator('body').innerText().catch(() => '')))
  const before = await signature(page)
  const popups = new Set()
  const record = popup => popups.add(popup)
  page.on('popup', record)
  try {
    await clickUI(selected, view)
    await settle(page, session.policy)
    if (!popups.size && !active && JSON.stringify(before) === JSON.stringify(await signature(page))) await sleep(450)
    if (popups.size > 1) fail('AMBIGUOUS_LAUNCH', '查询入口打开了多个窗口，无法确认哪个是所选视图。')
    const destination = [...popups][0] || page
    if (destination !== page) {
      await destination.waitForLoadState('domcontentloaded', { timeout: 4500 }).catch(() => {})
      requireBusiness(destination, session.policy)
      await settle(destination, session.policy)
      bindAppPage(session, app, destination)
    }
    const changed = destination !== page || JSON.stringify(before) !== JSON.stringify(await signature(page))
    if (changed) session.formTargets.delete(app)
    return { app, view, status: changed ? 'view_changed' : active ? 'already_active' : 'view_activation_unverified',
      ...await snapshot(destination, session.policy, { limit: 50 }) }
  } finally { page.off('popup', record) }
}

export async function pageThrough(session, { app, direction }) {
  const page = await appPage(session, app)
  const label = direction === 'next' ? '下一页' : '上一页'
  const scopes = await roots(page, session.policy)
  let control = await findAction(page, session.policy, label, { scopes })
  if (!control) {
    const candidates = []
    for (const scope of scopes) {
      for (const candidate of await scope.locator('[title="' + label + '"],[aria-label="' + label + '"]').all()) {
        if (await candidate.isVisible()) candidates.push(candidate)
      }
    }
    if (candidates.length === 1) control = candidates[0]
  }
  if (!control || await control.evaluate(el => !!el.closest('[disabled],[aria-disabled="true"],.disabled,.jqx-fill-state-disabled'))) {
    fail('PAGE_BOUNDARY', '当前页面没有可用的翻页控件。', { label })
  }
  await clickUI(control, label)
  await settle(page, session.policy)
  return { app, ...await snapshot(page, session.policy, { limit: 50 }) }
}
