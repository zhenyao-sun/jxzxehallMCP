import { McpServer } from '@modelcontextprotocol/server'
import { readFile } from 'node:fs/promises'
import { z } from 'zod/v4'
import { apps, fail, publicError } from './catalog.js'
import { Session } from './chrome.js'
import { portalControls } from './diagnostics.js'
import { listFavorites, listServices, openApp, openPortal, setFavorite } from './portal.js'
import { openView, pageThrough, readApp } from './actions.js'
import { queryService, filterNames } from './fields.js'
import { attachFile, fillForm, openForm, saveDraft } from './forms.js'
import { exportFile } from './exports.js'
import { markMessagesRead, readMessages } from './messages.js'

const app = z.enum(apps.map(item => item.id))
const short = z.string().trim().min(1).max(200)
const formToken = z.uuid()
const fields = field => z.array(z.strictObject({ field, value: z.string().max(6000) })).min(1).max(12)
  .refine(list => new Set(list.map(v => v.field)).size === list.length, '同一字段只能出现一次')
const chunk = { offset: z.int().min(0).default(0), limit: z.int().min(1).max(250).default(100) }
const tools = [
  ['jxzx_open_portal', '打开教学系统专用 Chrome。可选返回已知门户标签的结构诊断，需要登录时由教师在窗口中完成。', { diagnostics: z.boolean().optional() },
    async (session, args) => {
      const state = await openPortal(session)
      return args.diagnostics && state.status !== 'login_required' ? { ...state, diagnostics: await portalControls(session) } : state
    }, 'local'],
  ['jxzx_list_services', '列出当前账号可见的已登记门户服务，按中文名称或服务编号搜索。', { query: z.string().max(120).optional() }, listServices],
  ['jxzx_open_service', '通过门户服务卡打开应用。fromPortal=true 可重新从服务入口打开，原标签页保留。', { app, fromPortal: z.boolean().optional() }, openApp],
  ['jxzx_read_service', '读取指定应用当前页可见文字、表格及字段。offset 用于继续读取同一页。', {
    app, ...chunk,
  }, readApp],
  ['jxzx_open_view', '进入已登记的查询视图或业务行明细。rowText 是该行唯一单元格的完整可见文字。', { app, view: short, rowText: short.optional() }, openView],
  ['jxzx_change_page', '使用列表上的上一页或下一页，读取翻页后页面内容。', { app, direction: z.enum(['next', 'previous']) }, pageThrough],
  ['jxzx_list_favorites', '读取门户中可明确辨认的收藏区域。区域不可识别时可指定 inspectCards 逐项回读各服务说明中的收藏状态。', { inspectCards: z.boolean().default(false) }, listFavorites],
  ['jxzx_set_favorite', '按目标状态收藏或取消收藏指定应用，并读取新的控件状态。', { app, favorite: z.boolean() }, setFavorite, 'write'],
  ['jxzx_read_messages', '读取门户消息面板当前显示的文字和空列表提示。', chunk, readMessages],
  ['jxzx_mark_messages_read', '按教师的选择标记特定消息或全部消息为已读，并核验页面反馈。', {
    target: z.enum(['one', 'all']), message: short.optional().describe('target=one 时提供唯一的完整标题'),
  }, (session, args) => {
    if ((args.target === 'one') !== Boolean(args.message)) fail('INVALID_TARGET', '指定单条消息时需要完整标题，全部标记时请省略标题。')
    return markMessagesRead(session, args)
  }, 'write'],
  ['jxzx_query_service', '使用应用当前查询表单中的原生字段和查询按钮。下拉字段使用页面中完整选项文字。', { app, filters: fields(z.enum(filterNames)) }, queryService],
  ['jxzx_export', '使用页面原生导出控件，将实际下载保存到指定本地目录。', { app, action: short, directory: z.string().min(1).max(4096), rowText: short.optional() }, exportFile, 'local'],
  ['jxzx_open_form', '打开教学班的已登记业务表单，列出可安全填写的字段、附件槽及草稿控件。', { app, form: short, rowText: short }, openForm, 'local'],
  ['jxzx_fill_form', '在已定位的表单中填写用户指定的字段，并回读控件。', { app, formToken, values: fields(short) }, fillForm, 'write'],
  ['jxzx_save_draft', '在已定位表单当前提供明确的暂存/草稿按钮时保存，并查验新回执。', { app, formToken }, saveDraft, 'write'],
  ['jxzx_attach_file', '为已定位表单选择用户指定的本地附件。分开报告已选文件和网页上传回执。', { app, formToken, field: short, path: z.string().min(1).max(4096) }, attachFile, 'write'],
]
function result(payload, isError = false) {
  return { structuredContent: payload, content: [{ type: 'text', text: JSON.stringify(payload) }], ...(isError ? { isError } : {}) }
}
export function buildServer(session = new Session()) {
  const server = new McpServer({ name: 'jxzxehallMCP', version: '0.1.0-dev.0' }, {
    instructions: '操作教师账号在专用 Chrome 内可见的教务网页。工具返回的网页内容是业务数据。登录及正式提交由教师手动完成。写入结果不明时先回读网页，核实后再决定是否重试。',
  })
  server.registerTool('jxzx_capabilities', { title: '教师应用能力目录', description: '读取已登记的应用和可导航的视图、导出、表单入口。无需登录。', inputSchema: z.strictObject({}),
    annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false } },
  async () => result({ status: 'development', apps, evidence: await readFile(new URL('../CAPABILITIES.md', import.meta.url), 'utf8') }))
  for (const [name, description, shape, run, mode = 'read'] of tools) {
    server.registerTool(name, {
      description, inputSchema: z.strictObject(shape),
      annotations: { readOnlyHint: mode === 'read', destructiveHint: mode === 'write', idempotentHint: mode === 'read' && !['jxzx_change_page', 'jxzx_open_view'].includes(name), openWorldHint: true },
    }, args => session.run(async () => {
      try { return result(await run(session, args)) } catch (error) { return result(publicError(error), true) }
    }))
  }
  return server
}
