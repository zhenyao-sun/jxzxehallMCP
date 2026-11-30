import { apps, requireBusiness } from './catalog.js'
import { trustedFrames } from './ui.js'

// Return only fixed navigation vocabulary, structural DOM metadata and counts.
// No text excerpts, hrefs, IDs, inputs, query strings or account fields.
export async function portalControls(session) {
  const page = await session.portal()
  requireBusiness(page, session.policy)
  const labels = ['我的北理', '可用应用', '全部', '本科教务运行', '搜索可用服务', '我的收藏', '收藏的应用', '收藏应用', '消息', '消息中心', '进入服务', ...apps.map(app => app.name)]
  const frames = []
  for (const frame of trustedFrames(page, session.policy)) {
    const controls = await frame.evaluate(labels => {
      const norm = raw => (raw || '').normalize('NFKC').replace(/[\s\uE000-\uF8FF]/g, '').replace(/[›>»]+$/, '').replace(/\(?\d+\)?$/, '')
      const known = new Map(labels.map(label => [norm(label), label]))
      const safeClasses = element => Array.from(element?.classList || []).filter(c => /^[a-zA-Z][a-zA-Z0-9_-]{0,43}$/.test(c) && !/\d{4}/.test(c)).slice(0, 5)
      const output = []
      for (const element of document.querySelectorAll('body *:not(script):not(style)')) {
        const own = Array.from(element.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('')
        const attributes = ['aria-label','title','placeholder','alt'].map(k => element.getAttribute(k))
        const label = [own, ...attributes].map(norm).map(s => known.get(s)).find(Boolean)
        if (!label) continue
        const visible = !!element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden'
        output.push({ label, tag: element.localName, classes: safeClasses(element), parentTag: element.parentElement?.localName,
          parentClasses: safeClasses(element.parentElement), visible })
      }
      return output
    }, labels)
    frames.push({ controls })
  }
  return { frames }
}
