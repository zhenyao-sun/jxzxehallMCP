import { apps } from '../src/catalog.js'
import { Session } from '../src/chrome.js'

const hall = 'https://hall.invalid'
const host = 'https://teaching.invalid'
const sso = 'https://sso.invalid'
export const policy = {
  portal: hall + '/new/index.html?browser=no',
  trusted(value) { return [hall, host].includes(new URL(value).origin) },
  dashboard(value) { const u = new URL(value); return u.origin === hall && u.pathname === '/new/index.html' },
  login(value) { return new URL(value).origin === sso },
}
const record = '<table><thead><tr><th>学号</th><th>姓名</th><th>个人成绩</th></tr></thead><tbody><tr><td>DEMO-001</td><td>示例同学甲</td><td>86</td></tr></tbody></table>'
const downloadData = Buffer.from('学号,姓名,个人成绩\nDEMO-001,示例同学甲,86\n').toString('base64')

function dashboard(options) {
  if (options.guest) return '<title>门户</title><body><h2>学生办事</h2><h2>教师办事</h2></body>'
  const cards = apps.map(a => '<h3 tabindex="0" data-id="' + a.id + '">' + a.name + '</h3>').join('')
  const rail = name => '<div class="amp-aside-box-mini-item"><div class="amp-str-cut">' + name + '</div></div>'
  const native = '<aside id="left-mini">' + rail('可用应用') + rail('我的收藏') + '</aside><div id="full" hidden><nav><div class="amp-tab-item amp-left-tab-item" id="catalog"><span>可用应用</span></div><div class="amp-tab-item amp-left-tab-item amp-active" id="favs"><span>我的收藏</span></div></nav><div id="categories" hidden><div class="amp-canUseApp-search"><input placeholder="搜索可用服务"></div><ul><li id="all"><span class="amp-left-aside-canuseapp-name">全部</span> 15</li></ul></div></div><aside id="right-mini">' + rail('未读消息') + '</aside><div id="rt" class="amp-tab-item amp-left-tab-item amp-aside-right-tab-item amp-active" hidden><span>消息</span></div>'
  return '<title>教师门户</title>' + (options.amp ? '<style>body{height:0;margin:0}</style>' : '') + '<body>' + (options.amp ? native : '<nav><button id="catalog">可用应用</button><button id="all">全部 (15)</button><button id="favs">我的收藏</button></nav>')
    + '<main id="cards"' + (options.amp ? ' hidden' : '') + '>' + cards + '</main><section role="tabpanel" class="favorite-list' + (options.amp ? ' amp-personal-asideleft-myfavorite' : '') + '" hidden></section>'
    + '<section class="message-panel"><div class="' + (options.amp ? 'amp-message-header' : '') + '"><h3>消息</h3><a>消息中心 &gt;</a><button id="markAll">全部标记为已读</button></div><div style="min-height:20px" class="' + (options.amp ? 'amp-personal-message' : '') + '"><ul><li><span>模拟教学通知</span><button id="markOne">标记为已读</button></li></ul></div></section>'
    + '<script>const base=' + JSON.stringify(host) + '; const origin=' + JSON.stringify(hall) + ';const opt=' + JSON.stringify(options) + ';(' + portalScript.toString() + ')(base,origin,opt)</script></body>'
}
function portalScript(base, origin, opt) {
  const cards = document.querySelector('#cards')
  const favs = document.querySelector('.favorite-list')
  function list() { return JSON.parse(localStorage.getItem('fav') || '[]') }
  function catalog() { cards.hidden = false; favs.hidden = true; document.querySelector('dialog')?.close() }
  document.querySelector('#catalog').onclick = catalog
  document.querySelector('#all').onclick = catalog
  document.querySelector('#favs').onclick = () => {
    cards.hidden = true; favs.hidden = false; document.querySelector('dialog')?.close()
    favs.textContent = ''
    if (!list().length && opt.settingsOnly) favs.innerHTML = '<button class="amp-myfavorite-set">设置</button>'
    else if (!list().length) favs.textContent = '暂无收藏'
    else for (const id of list()) favs.append(cards.querySelector('[data-id="' + id + '"]').cloneNode(true))
  }
  cards.onclick = event => {
    const id = event.target.dataset.id
    if (!id) return
    const previous = document.querySelector('dialog')
    if (previous) previous.remove()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.innerHTML = '<h2>服务说明</h2><button class="favorite"></button><div><span class="enter">进入服务</span></div><button class="close">关闭</button>'
    dialog.showModal()
    const favorite = dialog.querySelector('.favorite')
    const setLabel = () => favorite.textContent = list().includes(id) ? '取消收藏此应用' : '收藏此应用'
    setLabel()
    favorite.onclick = () => {
      const all = list()
      localStorage.setItem('fav', JSON.stringify(all.includes(id) ? all.filter(k => k !== id) : [...all, id])); setLabel()
    }
    dialog.querySelector('.close').onclick = () => dialog.close()
    dialog.querySelector('.enter').onclick = () => {
      const path = base + '/sys/' + id + '/index.html?gid_=only-fixture'
      dialog.close()
      if (opt.sameTab) location.href = path
      else window.open(path)
    }
  }
  const panel = document.querySelector('.message-panel')
  if (opt.amp) {
    panel.hidden = true
    document.querySelectorAll('#left-mini .amp-aside-box-mini-item').forEach(parent => parent.onmouseenter = () => { document.querySelector('#full').hidden = false })
    const select = chosen => {
      const active = chosen === 'catalog'
      document.querySelector('#catalog').classList.toggle('amp-active', active)
      document.querySelector('#favs').classList.toggle('amp-active', !active)
      document.querySelector('#categories').hidden = !active
      if (active) cards.hidden = true
    }
    document.querySelector('#catalog').onclick = () => select('catalog')
    document.querySelector('#favs').addEventListener('click', () => select('favs'))
    document.querySelector('#right-mini .amp-aside-box-mini-item').onmouseenter = () => { document.querySelector('#rt').hidden = false; panel.hidden = false }
  }
  document.querySelector('#markAll').onclick = () => { panel.querySelector('ul').innerHTML = '<li>暂无未读消息</li>' }
  document.querySelector('#markOne').onclick = e => { e.target.replaceWith(document.createTextNode('已读')) }
  if (opt.empty) document.querySelector('#markAll').click()
  if (opt.headerOnly) panel.querySelector('ul').textContent = ''
}
function appBody(id, options) {
  const app = apps.find(a => a.id === id)
  if (!app) return '<body>无权限</body>'
  const views = app.views.filter(v => v !== '学生名单').map(v => '<button data-view="' + v + '">' + v + '</button>').join('')
  const form = '<div class="form-group"><label>调整理由<textarea></textarea></label></div><label>调整原因<select><option>会务</option><option>其他</option></select></label><label>调课附件<input type="file"></label><button type="button">取消</button>'
    + (options.draft ? '<button type="button" data-draft>保存草稿</button>' : '') + '<button type="button">提交</button>'
  return '<title>' + app.name + '</title><body><h1>' + app.name + '</h1><nav>' + views + '</nav>'
    + '<label>学年学期<select><option>示例学期甲</option><option>示例学期乙</option></select></label><label>教学楼名称<input placeholder="请输入教学楼名称"></label><button id="query">查询</button><p id="result"></p>'
    + '<table><thead><tr><th>教学班</th><th>课程信息</th><th>操作</th></tr></thead><tbody><tr><td>示例教学班甲</td><td>演示课程</td><td>'
    + (id === 'class-rosters' ? '<button data-view="学生名单">学生名单</button>' : '')
    + (id === 'undergrad-changes' ? '<button id="prepare">调课</button>' : '')
    + '</td></tr></tbody></table><button id="next">下一页</button><p id="detail"></p>'
    + (app.exports.length ? '<button id="export">' + app.exports[0] + '</button>' : '')
    + '<form hidden id="change">' + form + '</form><p id="receipt"></p>'
    + (options.extraFrame ? '<iframe src="https://other.invalid/private"></iframe>' : '')
    + '<script>const fixture=' + JSON.stringify({ ...options, record, data: downloadData }) + ';(' + applicationScript.toString() + ')(fixture)</script></body>'
}
function applicationScript(o) {
  const q = s => document.querySelector(s)
  const detail = q('#detail')
  document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => {
    detail.innerHTML = button.dataset.view === '学生名单' ? o.record : '<strong>当前视图 · ' + button.dataset.view + '</strong>'
  })
  q('#query').onclick = () => q('#result').textContent = '查询结果 ' + q('select').selectedOptions[0].textContent + ' ' + q('input').value
  q('#next').onclick = () => { detail.textContent = '第二页教学记录'; q('#next').disabled = true }
  if (q('#prepare')) q('#prepare').onclick = () => q('#change').hidden = false
  if (q('[data-draft]')) q('[data-draft]').onclick = () => { q('#receipt').textContent = o.noReceipt ? '办理中' : '草稿保存成功' }
  q('input[type=file]').onchange = () => { if (o.uploadReceipt) { const receipt = document.createElement('span'); receipt.textContent = '附件上传成功'; q('form').append(receipt) } }
  if (q('#export')) q('#export').onclick = () => {
    const file = document.createElement('a')
    file.download = '示例成绩.csv'; file.href = 'data:text/csv;base64,' + o.data; file.click()
  }
}

export async function fixture(browser, options = {}) {
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
  context.setDefaultTimeout(2200)
  await context.route('**/*', async route => {
    const u = new URL(route.request().url())
    let html
    if (u.origin === hall) html = dashboard(options)
    else if (u.origin === host) html = appBody(u.pathname.split('/')[2], options)
    else if (u.origin === 'https://other.invalid') html = '<body>不应返回的跨站内容</body>'
    else return route.abort()
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
  })
  return new Session({ policy, launch: async () => context })
}
