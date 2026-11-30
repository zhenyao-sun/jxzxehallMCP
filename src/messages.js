import { fail, requireBusiness, sleep } from './catalog.js'
import { cleanText, clickUI, findAction, settle, trustedFrames } from './ui.js'

import { revealPortalSection } from './portal.js'

const emptyLabels = ['暂无未读消息', '没有未读消息', '暂无消息']
const allLabels = ['全部标记为已读', '全部标为已读']
const containerLabels = [...emptyLabels, ...allLabels]
const messageRows = 'li,tr,[role="row"],.message-item,.msg-item,.amp-message-item,.amp-msg-item'
async function containsMessages(scope) {
  return scope.evaluate((el, { empty, rows }) => {
    if (!el || el.matches('html,body,.amp-message-header')) return false
    if (empty.some(label => el.innerText.includes(label))) return true
    return [...el.querySelectorAll(rows)].some(row => row.getClientRects().length && getComputedStyle(row).visibility !== 'hidden' &&
      !row.closest('.amp-message-header') && row.innerText.trim())
  }, { empty: emptyLabels, rows: messageRows })
}
async function panelAt(page, policy) {
  for (const frame of trustedFrames(page, policy)) {
    for (const header of await frame.locator('.amp-message-header:visible').all()) {
      const panel = header.locator('xpath=parent::*')
      if (await panel.locator(':scope > .amp-personal-message:visible').count() === 1) return panel
      let scope = header
      for (let level = 0; level < 3; level++) {
        scope = scope.locator('xpath=parent::*')
        if (!(await scope.count())) break
        if (await containsMessages(scope)) return scope
      }
    }
  }
  for (const label of containerLabels) {
    const anchor = await findAction(page, policy, label)
    if (!anchor) continue
    const near = anchor.locator('xpath=ancestor::*[self::section or @role="dialog" or @role="region" or contains(@class,"message") or contains(@class,"msg") or contains(@class,"notice")][1]')
    if (await near.count() === 1) {
      const text = await near.innerText()
      if (text.includes('消息') && (text.includes('已读') || text.includes('暂无消息')) && await containsMessages(near)) return near
    }
    // Some portal panels have no region/semantic class. Require the real combination
    // of native panel labels and keep the smallest matching ancestor.
    const common = anchor.locator('xpath=ancestor::*[not(self::body or self::html) and contains(string(.),"消息中心") and (contains(string(.),"已读") or contains(string(.),"暂无消息"))][1]')
    if (await common.count() === 1 && await common.isVisible() && await containsMessages(common)) return common
  }
}
async function getPanel(session) {
  const page = await session.portal()
  const policy = session.policy
  requireBusiness(page, policy)
  let panel = await panelAt(page, policy)
  if (!panel) {
    if (await revealPortalSection(page, policy, '消息', { railLabel: '未读消息', right: true })) {
      await settle(page, policy)
      panel = await panelAt(page, policy)
    }
  }
  if (!panel) {
    for (const label of ['未读消息', '消息通知', '我的消息', '消息']) {
      const entry = await findAction(page, policy, label)
      if (entry) {
        await clickUI(entry, label)
        await settle(page, policy)
        panel = await panelAt(page, policy)
        if (panel) break
      }
    }
  }
  if (!panel) fail('MESSAGES_UNAVAILABLE', '未定位到门户中的独立消息面板。')
  return { page, policy, panel }
}
async function empty(page, policy, panel) {
  for (const label of emptyLabels) if (await findAction(page, policy, label, { scopes: [panel] })) return label
  const visible = await panel.innerText()
  const textMatch = emptyLabels.find(label => visible.includes(label))
  if (textMatch) return textMatch
  return panel.evaluate((el, labels) => {
    for (const node of [el, ...el.querySelectorAll('*')]) {
      if (!node.getClientRects().length || getComputedStyle(node).visibility === 'hidden') continue
      const values = [node.getAttribute('aria-label'), node.getAttribute('alt'), node.getAttribute('title'),
        getComputedStyle(node, '::before').content, getComputedStyle(node, '::after').content]
      for (const label of labels) if (values.some(s => s && s.replace(/^["']|["']$/g,'').trim() === label)) return label
    }
    return null
  }, emptyLabels)
}
async function rowIsRead(page, policy, row) {
  if (await findAction(page, policy, '已读', { scopes: [row] })) return true
  return await row.evaluate(el => Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim() === '已读')).catch(() => false)
}
export async function readMessages(session, { offset = 0, limit = 100 } = {}) {
  const { page, policy, panel } = await getPanel(session)
  const native = panel.locator(':scope > .amp-personal-message:visible')
  const content = await native.count() === 1 ? native : panel
  const lines = (await content.innerText()).split(/\n/).map(cleanText).filter(Boolean)
  const emptyLabel = await empty(page, policy, content)
  const messages = []
  if (!emptyLabel) {
    for (const row of await content.locator(messageRows).all()) {
      if (!(await row.isVisible())) continue
      const text = cleanText(await row.innerText())
      if (text) messages.push(text)
    }
  }
  const status = emptyLabel ? 'empty_confirmed' : messages.length ? 'items_visible' : lines.length ? 'visible_text' : 'no_message_content_visible'
  if (lines.some(line => /^(?:消息)?加载失败|^网络异常/.test(line))) fail('MESSAGES_LOAD_FAILED', '消息内容区域报告加载失败。')
  if (lines.some(line => /^(?:消息)?(?:正在加载|加载中)(?:[.…]+)?$/.test(line))) fail('MESSAGES_LOADING', '消息内容区域仍在加载。')
  return { scope: 'portal_message_panel', status, emptyLabel: emptyLabel || null, offset, total: lines.length,
    lines: lines.slice(offset, offset + limit), messageRows: messages.slice(offset, offset + limit), nextOffset: offset + limit < lines.length ? offset + limit : null }
}
export async function markMessagesRead(session, { target, message }) {
  const { page, policy, panel } = await getPanel(session)
  if (await empty(page, policy, panel)) return { changed: false, status: 'no_unread_messages' }
  let action, label, row
  if (target === 'all') {
    if (!(await panel.locator(messageRows).filter({ visible: true }).count())) fail('MARK_READ_UNAVAILABLE', '当前消息面板尚未读到可核验的消息条目。')
    for (const name of allLabels) {
      action = await findAction(page, policy, name, { scopes: [panel] })
      if (action) { label = name; break }
    }
  } else {
    const candidates = await panel.locator('tr,li,[role="row"],.message-item,.msg-item').filter({ hasText: message }).all()
    const matched = []
    for (const item of candidates) {
      if (await item.isVisible() && await item.getByText(message, { exact: true }).count()) matched.push(item)
    }
    if (matched.length !== 1) fail('MESSAGE_UNAVAILABLE', '消息标题没有唯一对应的可见条目。')
    row = matched[0]
    label = '标记为已读'
    action = await findAction(page, policy, label, { scopes: [row] })
    if (!action && await rowIsRead(page, policy, row)) return { changed: false, status: 'already_read' }
  }
  if (!action) fail('MARK_READ_UNAVAILABLE', '当前消息面板没有对应的标记已读控件。')
  try {
    await clickUI(action, label)
    for (let i = 0; i < 15; i++) {
      if (await empty(page, policy, panel) || (row && await rowIsRead(page, policy, row))) {
        return { changed: true, status: 'read_confirmed', target }
      }
      await sleep(150)
    }
  } catch (error) { if (['UNSUPPORTED_ACTION', 'CONTROL_DISABLED'].includes(error.code)) throw error }
  fail('WRITE_OUTCOME_UNKNOWN', '已尝试标记已读，未能确认消息的新状态。请先读取消息面板。')
}
