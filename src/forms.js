import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import { byId, fail, sleep } from './catalog.js'
import { appPage } from './portal.js'
import { controlFor, validateValue, changeValue, checkValue } from './fields.js'
import { clickUI, DIALOGS, findAction, roots, settle } from './ui.js'

const knownForm = {
  app: 'undergrad-changes', action: '调课',
  fields: ['上课周次', '上课时间', '上课节次', '教室', '自设教室', '调整原因', '调整理由'],
  files: ['调课附件'], markers: ['调整理由', '调课附件'],
}
const containerSelector = DIALOGS + ',form,.bh-window-content,.bh-form'
const draftLabels = ['保存草稿', '暂存草稿', '暂存']
async function formRoot(page, policy) {
  let eligible = []
  for (const scope of await roots(page, policy, { selector: containerSelector })) {
    if (await scope.evaluate((el, labels) => labels.every(label => el.innerText.includes(label)), knownForm.markers)) eligible.push(scope)
  }
  // jqx/BH commonly nests a genuine form inside a dialog. Use only innermost distinct matches.
  const nested = []
  for (const scope of eligible) {
    if (await scope.evaluate((el, { selector, markers }) => ![...el.querySelectorAll(selector)].some(child =>
      child.getClientRects().length && markers.every(v => child.innerText.includes(v))), { selector: containerSelector, markers: knownForm.markers })) nested.push(scope)
  }
  if (nested.length !== 1) fail('FORM_UNVERIFIED', '未定位到唯一的调课表单及其业务字段。')
  return nested[0]
}
async function getDraft(page, policy, root) {
  for (const label of draftLabels) {
    const control = await findAction(page, policy, label, { scopes: [root] })
    if (control) return { control, label }
  }
}
async function target(session, app, token) {
  const saved = session.formTargets.get(app)
  if (!saved || saved.token !== token) fail('STALE_FORM', '表单标识已失效。请重新定位教学班和表单。')
  const page = await appPage(session, app)
  const scope = await formRoot(page, session.policy)
  const same = await scope.evaluate((el, old) => el === old, saved.handle).catch(() => false)
  if (!same) { session.formTargets.delete(app); fail('STALE_FORM', '页面上的表单已替换，请重新定位目标。') }
  return { page, scope, saved }
}
export async function openForm(session, { app, form, rowText }) {
  if (!byId.get(app).forms.includes(form) || app !== knownForm.app || knownForm.action !== form) {
    fail('FORM_UNAVAILABLE', '此应用尚未登记可安全打开的业务表单。')
  }
  if (session.formTargets.has(app)) {
    const prior = session.formTargets.get(app)
    try {
      const { page, scope } = await target(session, app, prior.token)
      if (prior.rowText === rowText) return await describe(page, session.policy, scope, prior.token, app)
      fail('ACTIVE_FORM', '当前已打开另一教学班的表单，请先在网页结束当前编辑。')
    } catch (error) {
      if (!['STALE_FORM', 'FORM_UNVERIFIED'].includes(error.code)) throw error
      session.formTargets.delete(app)
    }
  }
  const page = await appPage(session, app)
  const link = await findAction(page, session.policy, form, { rowText })
  await clickUI(link, form)
  await settle(page, session.policy)
  const scope = await formRoot(page, session.policy)
  const token = randomUUID()
  session.formTargets.set(app, { token, rowText, handle: await scope.elementHandle(), uploadPending: new Set() })
  return describe(page, session.policy, scope, token, app)
}
async function describe(page, policy, scope, token, app) {
  const fields = []
  for (const name of knownForm.fields) {
    try { await controlFor([scope], name); fields.push(name) }
    catch (error) { if (!['FIELD_UNAVAILABLE', 'FIELD_DISABLED', 'AMBIGUOUS_FIELD'].includes(error.code)) throw error }
  }
  const attachments = []
  for (const name of knownForm.files) {
    try { await controlFor([scope], name, { file: true }); attachments.push(name) }
    catch (error) { if (!['FIELD_UNAVAILABLE', 'FIELD_DISABLED', 'AMBIGUOUS_FIELD'].includes(error.code)) throw error }
  }
  return { app, form: knownForm.action, formToken: token, fields, attachments, draftControl: (await getDraft(page, policy, scope))?.label || null }
}
export async function fillForm(session, { app, formToken, values }) {
  const { scope } = await target(session, app, formToken)
  const plan = []
  for (const { field, value } of values) {
    if (!knownForm.fields.includes(field)) fail('FIELD_UNAVAILABLE', '该字段未列入调课表单可填写范围。', { field })
    const control = await controlFor([scope], field)
    plan.push({ field, value, control, type: await validateValue(control, field, value) })
  }
  const completed = []
  for (const { field, value, control, type } of plan) {
    try {
      await changeValue(control, value, type)
      if (!(await checkValue(control, value, type))) throw new Error()
      completed.push(field)
    } catch { fail('FORM_PARTIALLY_FILLED', '部分字段可能已填入。请回读网页后继续。', { completed, lastAttempt: field }) }
  }
  return { app, formToken, filled: completed, status: 'filled_in_browser' }
}
export async function saveDraft(session, { app, formToken }) {
  const { page, scope, saved } = await target(session, app, formToken)
  const draft = await getDraft(page, session.policy, scope)
  if (!draft) fail('DRAFT_UNAVAILABLE', '此表单当前没有“保存草稿”或“暂存”控件。')
  if (saved.draftAttempted) fail('WRITE_OUTCOME_UNKNOWN', '已尝试暂存此表单。请先在学校网站核验草稿记录。')
  const receipts = ['草稿已保存', '草稿保存成功', '暂存成功', '已暂存']
  const previous = new Set()
  for (const label of receipts) if (await findAction(page, session.policy, label)) previous.add(label)
  saved.draftAttempted = true
  try {
    await clickUI(draft.control, draft.label)
    for (let i = 0; i < 12; i++) {
      for (const label of receipts) {
        if (!previous.has(label) && await findAction(page, session.policy, label)) {
          session.formTargets.delete(app)
          return { app, status: 'draft_saved', receipt: label }
        }
      }
      await sleep(160)
    }
  } catch (error) {
    if (['UNSUPPORTED_ACTION', 'CONTROL_DISABLED'].includes(error.code)) { saved.draftAttempted = false; throw error }
  }
  fail('WRITE_OUTCOME_UNKNOWN', '已尝试暂存，但未见新的草稿回执。请先核验草稿记录。')
}
export async function attachFile(session, { app, formToken, field, path }) {
  const { page, scope, saved } = await target(session, app, formToken)
  if (!knownForm.files.includes(field)) fail('FIELD_UNAVAILABLE', '此表单未登记该附件字段。')
  if (!isAbsolute(path)) fail('INVALID_FILE', '请选择用户指定的本地普通文件并提供绝对路径。')
  let source
  try { source = await realpath(path); if (!(await stat(source)).isFile()) throw new Error() }
  catch { fail('INVALID_FILE', '文件不存在、无法读取或不是普通文件。') }
  const control = await controlFor([scope], field, { file: true })
  if (saved.uploadPending.has(field) || await control.evaluate(el => el.files.length > 0)) {
    fail('ATTACHMENT_PRESENT', '附件字段已有选择或已尝试上传，请先在表单中核验现有附件。')
  }
  const name = basename(source)
  const receipts = ['上传成功', '附件上传成功']
  const previouslyPresent = new Set()
  for (const label of receipts) if (await findAction(page, session.policy, label, { scopes: [scope] })) previouslyPresent.add(label)
  saved.uploadPending.add(field)
  try {
    await control.setInputFiles(source)
    await settle(page, session.policy)
    const selected = await control.evaluate(el => Array.from(el.files, f => f.name)).catch(() => [])
    for (const label of receipts) {
      if (!previouslyPresent.has(label) && await findAction(page, session.policy, label, { scopes: [scope] })) {
        return { app, field, file: name, status: 'page_reported_upload', receipt: label }
      }
    }
    if (selected.includes(name)) return { app, field, file: name, status: 'file_selected', message: '页面已接收文件选择，服务器保存状态待核验。' }
  } catch { /* Selection can start upload immediately. */ }
  fail('WRITE_OUTCOME_UNKNOWN', '已尝试选择附件，未核验结果。请检查表单中的附件，确认后再决定是否重试。')
}
