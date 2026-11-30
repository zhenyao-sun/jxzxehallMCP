// Labels come from the teacher portal. A label's presence is independent of live acceptance.
const definitions = [
  ['undergrad-changes', '本科课程调停课申请', ['申请记录', '调课申请'], [], ['调课']],
  ['class-rosters', '本科课程学生名单', ['我的教学任务', '学生名单']],
  ['teaching-requests', '教师排课要求(北理工)', []],
  ['free-classrooms', '空闲教室', []],
  ['university-timetable', '全校课表查询（本研）', []],
  ['lab-projects', '实验项目管理（北理工）', ['项目成绩查询', '实验项目申报'], ['导出']],
  ['teacher-timetable', '我的课表（本研）', ['周课表'], ['下载历史课表']],
  ['invigilation', '我的监考安排', ['应监考场次', '所授教学班考试安排', '已完成监考', '未完成监考']],
  ['course-selection', '选课管理应用', []],
  ['graduate-changes', '研究生调停补课管理应用', ['调停补课查询', '调停补课申请']],
  ['graduate-grades', '研究生学生成绩管理', ['学生成绩查询'], ['导出']],
  ['mobile-changes', '移动端调停补应用', ['调停补申请']],
  ['mobile-timetable', '我的课表应用', []],
  ['grade-entry', '成绩录入', ['本科成绩录入', '本科重考补考', '研究生', '实验成绩录入']],
  ['undergrad-rolls', '本科点名册打印', [], ['导出']],
]

export const apps = definitions.map(([id, name, views, exports = [], forms = []]) =>
  Object.freeze({ id, name, views, exports, forms }))
export const byId = new Map(apps.map(app => [app.id, app]))
export const PORTAL = 'https://jxzxehall.bit.edu.cn/new/index.html?browser=no'

export const site = {
  portal: PORTAL,
  trusted(value) {
    try {
      return ['https://jxzxehall.bit.edu.cn', 'https://jxzxehallapp.bit.edu.cn'].includes(new URL(value).origin)
    } catch { return false }
  },
  login(value) {
    try { return new URL(value).origin === 'https://sso.bit.edu.cn' } catch { return false }
  },
  dashboard(value) {
    try {
      const { origin, pathname } = new URL(value)
      return origin === new URL(PORTAL).origin && /^(\/|\/new\/(?:index\.html)?)$/.test(pathname)
    } catch { return false }
  },
}

export class SiteError extends Error {
  constructor(code, message, details = {}) { super(message); this.code = code; this.details = details }
}
export function fail(code, message, details) { throw new SiteError(code, message, details) }
export function publicError(error) {
  if (error instanceof SiteError) return { code: error.code, message: error.message, ...error.details }
  // Browser/OS errors can contain URLs, DOM, private paths or session parameters.
  return { code: 'BROWSER_ERROR', message: '浏览器操作未完成。请查看专用 Chrome 的当前页面，再读取页面状态。' }
}
export function requireBusiness(page, policy = site) {
  if (policy.login(page.url())) fail('LOGIN_REQUIRED', '请在已打开的专用 Chrome 中完成学校登录，再重试。')
  if (!policy.trusted(page.url())) fail('UNEXPECTED_ORIGIN', '当前页面超出已登记的教务系统站点。')
}
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
