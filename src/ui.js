import { fail, requireBusiness, sleep } from './catalog.js'

export const ROWS = 'tr,[role="row"],.bh-card,.bh-card-mini,.bh-card-default,.bh-l-classCard,.teaching-class'
export const DIALOGS = '[role="dialog"],dialog[open],.bh-dialog,.bh-window,.layui-layer-page,.el-dialog,.modal-dialog'
const escapeRE = value => value.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
export function labelPattern(value, allowCount = false) {
  const label = [...value].map(ch => {
    if ('(（'.includes(ch)) return '[（(]'
    if (')）'.includes(ch)) return '[）)]'
    return escapeRE(ch)
  }).join('\\s*')
  return new RegExp('^[\\s\\uE000-\\uF8FF]*' + label + (allowCount ? '(?:\\s*(?:[（(]\\s*\\d+\\s*[)）]|\\d+))?' : '') + '[\\s\\uE000-\\uF8FF]*$')
}

export function trustedFrames(page, policy) {
  requireBusiness(page, policy)
  return page.frames().filter(frame => {
    if (policy.trusted(frame.url())) return true
    let current = frame
    while (current && /^(about:blank|about:srcdoc)$/.test(current.url())) current = current.parentFrame()
    return !!current && policy.trusted(current.url())
  })
}
export async function roots(page, policy, { rowText, selector } = {}) {
  const found = []
  for (const frame of trustedFrames(page, policy)) {
    if (frame.parentFrame() && !(await (await frame.frameElement()).isVisible())) continue
    let scope = selector ? frame.locator(selector) : frame.locator('body')
    if (rowText) {
      scope = scope.locator(ROWS).filter({ has: frame.getByText(rowText, { exact: true }) })
    }
    for (const element of await scope.all()) {
      // Absolute-positioned full-screen layouts may have a zero-height body even
      // while their descendants are visible and interactive.
      if ((!selector && !rowText) || await element.isVisible()) found.push(element)
    }
  }
  if (rowText && found.length !== 1) {
    fail(found.length ? 'AMBIGUOUS_ROW' : 'ROW_NOT_FOUND', '请提供当前页面中只对应一行的完整单元格文字。')
  }
  return found
}

async function matching(scopes, name, { heading = false, allowCount = false } = {}) {
  const pattern = labelPattern(name, allowCount)
  const strategies = []
  if (heading) strategies.push(scope => scope.getByRole('heading', { name: pattern }))
  strategies.push(
    scope => scope.getByRole('button', { name: pattern }).or(scope.getByRole('link', { name: pattern })).or(scope.getByRole('tab', { name: pattern })),
    scope => scope.getByText(pattern),
    scope => scope.getByTitle(pattern).or(scope.getByAltText(pattern)),
  )
  if (!name.includes('"')) strategies.push(scope => scope.locator('xpath=.//*[text()[normalize-space(.)="' + name + '"]]'))
  for (const strategy of strategies) {
    const matches = []
    for (const scope of scopes) {
      for (const candidate of await strategy(scope).all()) if (await candidate.isVisible()) matches.push(candidate)
    }
    if (matches.length) return matches
  }
  return []
}
export async function findAction(page, policy, name, opts = {}) {
  const deadline = Date.now() + (opts.wait || 0)
  do {
    const matches = await matching(opts.scopes || await roots(page, policy, opts), name, opts)
    if (matches.length === 1 || (matches.length && opts.sameService)) return matches[0]
    if (matches.length > 1) fail('AMBIGUOUS_CONTROL', '页面中有多个同名控件。请指定唯一的业务行或在专用浏览器中定位目标。', { label: name })
    if (Date.now() >= deadline) return undefined
    await sleep(150)
  } while (true)
}
export async function clickUI(locator, label) {
  if (!locator) fail('CONTROL_UNAVAILABLE', '当前页面没有显示所需控件。', { label })
  const mechanism = await locator.evaluate(element => {
    const control = element.closest('button,input,a,[role="button"],[role="tab"],[role="link"]') || element
    const text = [control.getAttribute('aria-label'), control.value, control.innerText, control.getAttribute('title')].filter(Boolean)
    const nativeSubmit = control.matches('button,input') && !!control.form && ['submit', 'image'].includes(control.type)
    const final = v => /^(?:确认|正式|立即|保存并)?(?:提交|报送|送审|发布|审核)(?:申请|表单|成绩)?[！!]?$/u.test(v.trim())
    const otherFinal = [...control.querySelectorAll('button,input[type=submit],a,[role=button]')].some(el => final(el.innerText || el.value || el.getAttribute('aria-label') || ''))
    return { nativeSubmit, final: text.some(final) || otherFinal }
  })
  if (mechanism.nativeSubmit || mechanism.final) fail('UNSUPPORTED_ACTION', '当前控件会触发表单提交，请由教师在网页中操作。')
  if (!(await locator.isEnabled())) fail('CONTROL_DISABLED', '当前控件处于禁用状态。', { label })
  await locator.click({ timeout: 5000 })
}
export function cleanText(text) {
  return text.replace(/https?:\/\/[^\s<>"'）】]+/gi, '[网页链接]')
    .replace(/\b(?:gid_|access_token|id_token|refresh_token|ticket|sessionid|jsessionid|authorization)\s*[=:]\s*[^\s&]+/gi, '[会话参数]')
    .replace(/[\uE000-\uF8FF]/g, '').trim()
}

async function frameRecords(frame) {
  return frame.evaluate(() => {
    const shown = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
    const records = []
    const lines = (document.body?.innerText || '').split(/\n+/).map(s => s.trim()).filter(Boolean)
    for (const text of lines) {
      for (let begin = 0; begin < text.length; begin += 1200) records.push({ kind: 'text', text: text.slice(begin, begin + 1200) })
    }
    for (const row of document.querySelectorAll('tr,[role="row"]')) {
      if (!shown(row)) continue
      const cells = [...row.querySelectorAll(':scope > th,:scope > td,:scope > [role="gridcell"],:scope > [role="columnheader"],:scope > [role="cell"]')].filter(shown)
      if (cells.length) records.push({ kind: 'row', cells: cells.map(cell => cell.innerText.trim()) })
    }
    for (const el of document.querySelectorAll('input,select,textarea,[role="combobox"],[contenteditable="true"]')) {
      if (!shown(el) || el.matches('input[type="hidden"],input[type="password"],input[type="file"]')) continue
      const label = (el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder
        || el.closest('.bh-form-group,.form-group,.el-form-item')?.querySelector('label')?.innerText || '').trim()
      const value = el.tagName === 'SELECT' ? [...el.selectedOptions].map(o => o.text).join('、')
        : el.matches('input[type="checkbox"],input[type="radio"]') ? String(el.checked) : (el.value ?? el.innerText ?? '')
      if (label || value) records.push({ kind: 'field', label, value })
    }
    return records
  })
}
export async function snapshot(page, policy, { offset = 0, limit = 100 } = {}) {
  const items = []
  let frameNumber = 0
  for (const frame of trustedFrames(page, policy)) {
    if (frame.parentFrame() && !(await (await frame.frameElement()).isVisible())) continue
    const records = await frameRecords(frame)
    for (const record of records) {
      const cleaned = Object.fromEntries(Object.entries(record).map(([k, v]) => [k, Array.isArray(v) ? v.map(cleanText) : cleanText(v)]))
      items.push({ frame: frameNumber, ...cleaned })
    }
    frameNumber++
  }
  return { title: cleanText(await page.title()), offset, total: items.length, items: items.slice(offset, offset + limit),
    nextOffset: offset + limit < items.length ? offset + limit : null }
}
export async function settle(page, policy) {
  await page.waitForLoadState('domcontentloaded', { timeout: 3500 }).catch(() => {})
  requireBusiness(page, policy)
  // Many of the school applications render the initial tab shell before their data tables.
  // Stop on a short quiet interval, with a finite limit for clocks and animated badges.
  await Promise.all(trustedFrames(page, policy).map(frame => frame.evaluate(() => new Promise(resolve => {
    let quiet
    let deadline
    const finish = () => { observer.disconnect(); clearTimeout(quiet); clearTimeout(deadline); resolve() }
    const reset = () => { clearTimeout(quiet); quiet = setTimeout(finish, 400) }
    const observer = new MutationObserver(reset)
    observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true })
    deadline = setTimeout(finish, 2600)
    reset()
  })).catch(() => {})))
  requireBusiness(page, policy)
}
