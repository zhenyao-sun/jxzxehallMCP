import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { apps } from '../src/catalog.js'
import { appPage, listFavorites, listServices, openApp, openPortal, setFavorite } from '../src/portal.js'
import { openView, pageThrough, readApp } from '../src/actions.js'
import { queryService } from '../src/fields.js'
import { attachFile, fillForm, openForm, saveDraft } from '../src/forms.js'
import { exportFile } from '../src/exports.js'
import { markMessagesRead, readMessages } from '../src/messages.js'
import { fixture } from './fixture.js'

let browser
before(async () => { browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true }) })
after(async () => { await browser?.close() })
async function use(t, options) {
  const session = await fixture(browser, options)
  t.after(async () => { await session.close() })
  return session
}
const code = expected => error => error.code === expected
const formArgs = { app: 'undergrad-changes', form: '调课', rowText: '示例教学班甲' }

test('十五个服务各自通过门户弹窗打开并回读，目录按教师账号可见项搜索', async t => {
  const session = await use(t)
  assert.equal((await openPortal(session)).status, 'portal_open')
  const list = await listServices(session)
  assert.equal(list.visibleCount, 15)
  assert.equal((await listServices(session, { query: '教室' })).services[0].id, 'free-classrooms')
  for (const entry of apps) {
    const { app } = await openApp(session, { app: entry.id })
    assert.equal(app, entry.id)
    const screen = await readApp(session, { app, limit: 2 })
    assert.equal(screen.title, entry.name)
    assert.ok(screen.nextOffset)
    const more = await readApp(session, { app, offset: screen.nextOffset, limit: 3 })
    assert.equal(more.offset, 2)
    assert.doesNotMatch(JSON.stringify(screen), /gid_|only-fixture/)
  }
})
test('游客入口清楚报告登录且不尝试打开应用', async t => {
  const session = await use(t, { guest: true })
  assert.equal((await openPortal(session)).status, 'login_required')
  await assert.rejects(listServices(session), code('LOGIN_REQUIRED'))
})
test('AMP 收起侧栏从迷你入口展开：全部十五项、收藏及只读消息面板', async t => {
  const session = await use(t, { amp: true })
  assert.equal((await listServices(session)).visibleCount, 15)
  assert.deepEqual((await listFavorites(session)).services, [])
  assert.ok((await readMessages(session)).messageRows.some(s => s.includes('模拟教学通知')))
})
test('原生收藏设置与无内容的消息面板保留未核验状态', async t => {
  const session = await use(t, { amp: true, settingsOnly: true, headerOnly: true })
  const favorite = await listFavorites(session)
  assert.equal(favorite.status, 'settings_only')
  assert.equal(favorite.emptyConfirmed, false)
  const messages = await readMessages(session)
  assert.equal(messages.status, 'no_message_content_visible')
  assert.equal(messages.emptyLabel, null)
  await assert.rejects(markMessagesRead(session, { target: 'all' }), code('MARK_READ_UNAVAILABLE'))
})
test('同一标签页启动；跨站框架不参与教务数据回读', async t => {
  const session = await use(t, { sameTab: true, extraFrame: true })
  const screen = await readApp(session, { app: 'class-rosters', limit: 100 })
  assert.doesNotMatch(JSON.stringify(screen), /不应返回/)
  assert.equal((await listServices(session)).visibleCount, 15)
  const page = await appPage(session, 'class-rosters')
  await page.goto('https://teaching.invalid/sys/other/index.html')
  await assert.rejects(appPage(session, 'class-rosters'), code('APP_CHANGED'))
})
test('名单明细保留姓名、学号、分数；精确行定位、查询表单和翻页', async t => {
  const session = await use(t)
  const app = 'class-rosters'
  const screen = await openView(session, { app, view: '学生名单', rowText: '示例教学班甲' })
  assert.ok(screen.items.some(item => item.kind === 'row' && item.cells.join('|') === 'DEMO-001|示例同学甲|86'))
  await assert.rejects(openView(session, { app, view: '学生名单', rowText: '不存在的班级' }), code('ROW_NOT_FOUND'))
  await assert.rejects(openView(session, { app, view: '提交' }), code('VIEW_UNAVAILABLE'))
  const queried = await queryService(session, { app: 'free-classrooms', filters: [{ field: '学年学期', value: '示例学期乙' }, { field: '教学楼名称', value: '演示楼' }] })
  assert.ok(queried.items.some(i => i.text?.includes('查询结果 示例学期乙 演示楼')))
  await assert.rejects(queryService(session, { app, filters: [{ field: '学年学期', value: '不存在' }] }), code('OPTION_UNAVAILABLE'))
  const next = await pageThrough(session, { app, direction: 'next' })
  assert.ok(next.items.some(i => i.text === '第二页教学记录'))
  await assert.rejects(pageThrough(session, { app, direction: 'next' }), code('PAGE_BOUNDARY'))
})
test('收藏幂等操作、状态回读与取消收藏', async t => {
  const session = await use(t)
  const app = 'invigilation'
  assert.deepEqual((await listFavorites(session)).services, [])
  assert.equal((await setFavorite(session, { app, favorite: true })).changed, true)
  assert.equal((await setFavorite(session, { app, favorite: true })).changed, false)
  assert.equal((await listFavorites(session)).services[0].id, app)
  assert.equal((await setFavorite(session, { app, favorite: false })).changed, true)
  assert.equal((await listFavorites(session)).emptyConfirmed, true)
})
test('本地模拟消息单条及全部已读回执、空列表', async t => {
  const session = await use(t)
  assert.ok((await readMessages(session)).messageRows.some(s => s.includes('模拟教学通知')))
  assert.equal((await markMessagesRead(session, { target: 'one', message: '模拟教学通知' })).changed, true)
  assert.equal((await markMessagesRead(session, { target: 'all' })).changed, true)
  assert.equal((await readMessages(session)).emptyLabel, '暂无未读消息')
  assert.equal((await markMessagesRead(session, { target: 'all' })).changed, false)
})
test('模拟调课表单只填写已定位字段，缺失草稿可靠回报，附件区分文件选择和学校接收', async t => {
  const session = await use(t)
  const opened = await openForm(session, formArgs)
  assert.deepEqual(opened.fields.sort(), ['调整理由','调整原因'].sort())
  assert.equal(opened.draftControl, null)
  assert.equal((await openForm(session, formArgs)).formToken, opened.formToken)
  const target = { app: formArgs.app, formToken: opened.formToken }
  await assert.rejects(fillForm(session, { ...target, values: [{ field: '调整理由', value: '示例原因' }, { field: '伪造字段', value: '错误' }] }), code('FIELD_UNAVAILABLE'))
  const filled = await fillForm(session, { ...target, values: [{ field: '调整理由', value: '合成调整样例' }, { field: '调整原因', value: '其他' }] })
  assert.equal(filled.status, 'filled_in_browser')
  await assert.rejects(saveDraft(session, target), code('DRAFT_UNAVAILABLE'))
  await assert.rejects(attachFile(session, { ...target, field: '调课附件', path: 'relative.txt' }), code('INVALID_FILE'))
  const dir = await mkdtemp(join(tmpdir(), 'jxzx-fixture-files-'))
  const path = join(dir, '合成附件.txt')
  await writeFile(path, '这是一份本地合成附件。\n')
  assert.equal((await attachFile(session, { ...target, field: '调课附件', path })).status, 'file_selected')
  await assert.rejects(attachFile(session, { ...target, field: '调课附件', path }), code('ATTACHMENT_PRESENT'))
  const page = await appPage(session, formArgs.app)
  await page.locator('form').evaluate(el => el.replaceWith(el.cloneNode(true)))
  await assert.rejects(fillForm(session, { ...target, values: [{ field: '调整理由', value: '测试' }] }), code('STALE_FORM'))
})
test('模拟已回执的草稿与附件；无草稿确认时保持结果未知', async t => {
  const session = await use(t, { draft: true, uploadReceipt: true })
  const { formToken, app } = await openForm(session, formArgs)
  const tmp = await mkdtemp(join(tmpdir(), 'jxzx-fixture-upload-'))
  const path = join(tmp, 'synthetic.txt')
  await writeFile(path, 'synthetic file only\n')
  assert.equal((await attachFile(session, { app, formToken, field: '调课附件', path })).status, 'page_reported_upload')
  assert.equal((await saveDraft(session, { app, formToken })).status, 'draft_saved')
  await assert.rejects(saveDraft(session, { app, formToken }), code('STALE_FORM'))
  const missing = await use(t, { draft: true, noReceipt: true })
  const second = await openForm(missing, formArgs)
  await assert.rejects(saveDraft(missing, second), code('WRITE_OUTCOME_UNKNOWN'))
  await assert.rejects(saveDraft(missing, second), code('WRITE_OUTCOME_UNKNOWN'))
})
test('原生导出真实浏览器下载、文件内容与同名保护', async t => {
  const session = await use(t)
  const dir = await mkdtemp(join(tmpdir(), 'jxzx-fixture-export-'))
  const args = { app: 'graduate-grades', action: '导出', directory: dir }
  const exported = await exportFile(session, args)
  assert.equal(exported.status, 'downloaded')
  assert.match(await readFile(exported.path, 'utf8'), /DEMO-001,示例同学甲,86/)
  await assert.rejects(exportFile(session, args), code('FILE_EXISTS'))
  assert.equal((await stat(exported.path)).size, exported.bytes)
  await assert.rejects(exportFile(session, { ...args, action: '提交' }), code('EXPORT_UNAVAILABLE'))
})
