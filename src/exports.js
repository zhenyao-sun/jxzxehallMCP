import { constants } from 'node:fs'
import { copyFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { byId, fail } from './catalog.js'
import { appPage } from './portal.js'
import { clickUI, DIALOGS, findAction, roots } from './ui.js'

const repo = fileURLToPath(new URL('../', import.meta.url))
async function destination(directory) {
  if (!isAbsolute(directory)) fail('INVALID_DIRECTORY', '导出需要已存在的本地绝对目录。')
  let path
  try { path = await realpath(directory); if (!(await stat(path)).isDirectory()) throw new Error() }
  catch { fail('INVALID_DIRECTORY', '导出目录不存在或不是目录。') }
  const diff = relative(repo, path)
  if (!diff || !(diff === '..' || diff.startsWith('..' + sep) || isAbsolute(diff))) fail('INVALID_DIRECTORY', '请选择开源仓库以外的本人教务文件目录。')
  return path
}
export async function exportFile(session, { app, action, directory, rowText }) {
  const allowed = byId.get(app).exports
  if (!allowed.includes(action)) fail('EXPORT_UNAVAILABLE', '该应用未登记此原生导出操作。', { exports: allowed })
  const dir = await destination(directory)
  const page = await appPage(session, app)
  const ctx = page.context()
  const policy = session.policy
  const control = await findAction(page, policy, action, { rowText })
  if (!control) fail('EXPORT_UNAVAILABLE', '当前视图没有所选原生导出控件。')
  let resolveDownload, timer
  const downloadReady = new Promise(resolve => { resolveDownload = resolve })
  const popups = new Set()
  const recordPopup = p => { popups.add(p) }
  const onDownload = d => {
    const originPage = d.page()
    if ((originPage === page || popups.has(originPage)) && policy.trusted(originPage.url())) resolveDownload(d)
  }
  page.on('popup', recordPopup)
  ctx.on('download', onDownload)
  function waitFor(ms) {
    return Promise.race([downloadReady, new Promise(resolve => { timer = setTimeout(() => resolve(null), ms) })])
      .finally(() => clearTimeout(timer))
  }
  let download
  try {
    await clickUI(control, action)
    download = await waitFor(1000)
    if (!download) {
      const dialogs = await roots(page, policy, { selector: DIALOGS })
      if (dialogs.length === 1 && /导出/.test(await dialogs[0].innerText())) {
        for (const label of ['确定导出', '确认导出', '开始导出', '导出']) {
          const confirm = await findAction(page, policy, label, { scopes: dialogs })
          if (confirm) { await clickUI(confirm, label); break }
        }
      }
      download = await waitFor(5000)
    }
  } finally {
    page.off('popup', recordPopup)
    ctx.off('download', onDownload)
    clearTimeout(timer)
  }
  if (!download) fail('DOWNLOAD_UNVERIFIED', '页面未交付可验证的浏览器下载。请检查导出筛选、数据数量和网页提示。')
  const name = basename(download.suggestedFilename()).replace(/[\x00-\x1f\x7f/\\:]/g, '_').replace(/^\.+/, '').trim()
  if (!name) fail('DOWNLOAD_UNVERIFIED', '浏览器未提供可用的下载文件名。')
  const local = await download.path()
  if (!local || (await download.failure()) || !(await stat(local)).size) fail('DOWNLOAD_UNVERIFIED', '浏览器未完整下载有效文件。')
  const path = join(dir, name)
  try { await copyFile(local, path, constants.COPYFILE_EXCL) }
  catch (error) {
    if (error.code === 'EEXIST') fail('FILE_EXISTS', '导出目录已有同名文件，请选择另一个目录。')
    fail('FILE_SAVE_FAILED', '本地导出文件未能保存，请核对目录及写入权限。')
  }
  return { app, action, status: 'downloaded', path, bytes: (await stat(path)).size }
}
