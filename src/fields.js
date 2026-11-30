import { fail } from './catalog.js'
import { clickUI, findAction, roots, settle, snapshot } from './ui.js'
import { appPage } from './portal.js'

export async function controlFor(scopes, label, { file = false } = {}) {
  const matches = []
  for (const scope of scopes) {
    const selector = file ? 'input[type="file"]' : 'input:not([type]),input[type="text"],input[type="search"],input[type="number"],input[type="date"],textarea,select'
    for (const control of await scope.locator(selector).all()) {
      if (!file && !(await control.isVisible())) continue
      const names = await control.evaluate(el => {
        const group = el.closest('.form-group,.bh-form-group,.el-form-item,.ivu-form-item,[data-field]')
        const cell = el.closest('td,dd')
        const labelText = node => {
          if (!node) return ''
          const copy = node.cloneNode(true)
          for (const item of copy.querySelectorAll('select,input,textarea,button')) item.remove()
          return copy.textContent
        }
        const sameFrameLabel = el.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)?.innerText || '').join(' ')
        return [...(el.labels || [])].map(labelText).concat([
          sameFrameLabel, el.getAttribute('aria-label'), el.placeholder, el.title,
          labelText(group?.querySelector('label,.bh-form-label,.control-label,.el-form-item__label')),
          cell?.previousElementSibling?.innerText,
          el.parentElement?.previousElementSibling?.matches('label,dt') ? el.parentElement.previousElementSibling.innerText : '',
        ]).filter(Boolean)
      })
      const normalize = s => s.normalize('NFKC').replace(/[\s*:]/g, '').replace(/^(?:请输入|请选择)/, '')
      if (names.some(name => normalize(name) === normalize(label))) matches.push(control)
    }
  }
  if (matches.length !== 1) fail(matches.length ? 'AMBIGUOUS_FIELD' : 'FIELD_UNAVAILABLE', '未能唯一定位页面上对应的业务字段。', { field: label })
  if (!(await matches[0].isEnabled())) fail('FIELD_DISABLED', '该业务字段当前处于禁用状态。', { field: label })
  return matches[0]
}

export async function validateValue(control, field, value) {
  const type = await control.evaluate(el => el.tagName)
  if (type === 'SELECT') {
    const options = await control.locator('option').evaluateAll(options => options.filter(o => !o.disabled).map(o => o.label))
    if (!options.includes(value)) fail('OPTION_UNAVAILABLE', '请使用下拉框中可选项目的完整文字。', { field })
  } else if (!(await control.isEditable())) fail('FIELD_DISABLED', '该业务字段当前不可编辑。', { field })
  return type
}
export async function changeValue(control, value, type) {
  if (type === 'SELECT') await control.selectOption({ label: value })
  else await control.fill(value)
}
export async function checkValue(control, value, type) {
  return type === 'SELECT' ? await control.locator('option:checked').innerText() === value : await control.inputValue() === value
}

export const filterNames = ['学年学期', '学期', '课程名称', '课程代码', '课程号', '教学班号', '教学班', '教学班名称', '开课单位', '校区', '教学楼名称', '教学楼代码', '教室名称', '学生姓名', '姓名', '学号', '班级名称', '任课教师', '成绩状态', '课程信息', '查询条件', '关键字', '关键字搜索']
export async function queryService(session, { app, filters }) {
  const page = await appPage(session, app)
  if (session.formTargets.has(app)) fail('ACTIVE_FORM', '当前应用正在填写表单，请先返回查询视图。')
  const scopes = await roots(page, session.policy)
  const actions = ['查询', '搜索', '检索']
  let action, name
  for (const label of actions) {
    action = await findAction(page, session.policy, label, { scopes })
    if (action) { name = label; break }
  }
  if (!action) fail('QUERY_UNAVAILABLE', '当前页面没有唯一可见的查询或搜索控件。')
  const plan = []
  for (const { field, value } of filters) {
    if (!filterNames.includes(field)) fail('FIELD_UNAVAILABLE', '未登记此查询字段。')
    const control = await controlFor(scopes, field)
    plan.push({ control, value, type: await validateValue(control, field, value) })
  }
  for (const { control, value, type } of plan) await changeValue(control, value, type)
  await clickUI(action, name)
  await settle(page, session.policy)
  return { app, ...await snapshot(page, session.policy, { limit: 80 }) }
}
