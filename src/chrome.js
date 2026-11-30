import { mkdir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { fail, site } from './catalog.js'

const repository = fileURLToPath(new URL('../', import.meta.url))
export const defaultProfile = join(homedir(), 'Library/Application Support/jxzxehallMCP/chrome')
function within(parent, child) {
  const diff = relative(parent, child)
  return diff === '' || (diff !== '..' && !diff.startsWith('..' + sep) && !isAbsolute(diff))
}
function guardProfile(directory) {
  const dailyChrome = join(homedir(), 'Library/Application Support/Google/Chrome')
  if ([repository, dailyChrome].some(path => within(path, directory) || within(directory, path))) {
    fail('INVALID_PROFILE', '请选择仓库外、独立于日常 Chrome 的专用配置目录。')
  }
}
export async function startChrome({ profile = process.env.JXZX_PROFILE_DIR || defaultProfile, headless = false } = {}) {
  if (!isAbsolute(profile)) fail('INVALID_PROFILE', '专用 Chrome 配置需要使用绝对路径。')
  profile = resolve(profile)
  guardProfile(profile)
  await mkdir(dirname(profile), { recursive: true, mode: 0o700 })
  guardProfile(join(await realpath(dirname(profile)), basename(profile)))
  await mkdir(profile, { recursive: true, mode: 0o700 })
  guardProfile(await realpath(profile))
  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chrome', headless, chromiumSandbox: true, viewport: null, acceptDownloads: true,
      args: ['--disable-extensions'],
      ignoreDefaultArgs: ['--disable-client-side-phishing-detection', '--unsafely-disable-devtools-self-xss-warnings'],
      timeout: 20000,
    })
    context.setDefaultTimeout(7000)
    return context
  } catch (error) {
    if (/ProcessSingleton|SingletonLock|profile.*in use/i.test(error.message)) {
      fail('PROFILE_IN_USE', '专用 Chrome 配置正由另一进程使用。请先结束占用该配置的会话。')
    }
    fail('CHROME_START_FAILED', '无法启动专用 Chrome。请检查本机 Google Chrome 和配置目录写入权限。')
  }
}

export class Session {
  constructor({ launch = startChrome, policy = site } = {}) {
    this.launch = launch
    this.policy = policy
    this.appPages = new Map()
    this.appIdentities = new Map()
    this.formTargets = new Map()
    this.queue = Promise.resolve()
  }
  run(fn) {
    const next = this.queue.then(() => fn(this))
    this.queue = next.catch(() => {})
    return next
  }
  async browser() {
    if (this.closed) fail('SESSION_CLOSED', '专用浏览器会话已结束。')
    if (!this.context) {
      this.context = await this.launch()
      this.context.once('close', () => {
        this.context = undefined
        this.home = undefined
        this.appPages.clear()
        this.appIdentities.clear()
        this.formTargets.clear()
      })
    }
    return this.context
  }
  async portal() {
    const context = await this.browser()
    // SSO can finish in a second tab while the previous tab remains on the guest homepage.
    const candidates = context.pages().filter(p => this.policy.dashboard(p.url())).reverse()
    for (const page of candidates) {
      const visible = await page.evaluate(() => !!document.body?.getClientRects().length &&
        /可用应用|我的北理|搜索可用服务/.test(document.body.innerText)).catch(() => false)
      if (visible) { this.home = page; return page }
    }
    if (this.home && !this.home.isClosed() && (this.policy.dashboard(this.home.url()) || this.policy.login(this.home.url()))) return this.home
    this.home = context.pages().find(p => this.policy.dashboard(p.url()) || this.policy.login(p.url()))
      || context.pages().find(p => p.url() === 'about:blank') || await context.newPage()
    if (this.home.url() === 'about:blank') {
      try { await this.home.goto(this.policy.portal, { waitUntil: 'domcontentloaded', timeout: 30000 }) }
      catch { fail('PORTAL_LOAD_FAILED', '门户未能加载，请检查本机网络及学校站点可达性。') }
    }
    return this.home
  }
  async close() {
    this.closed = true
    await this.context?.close()
  }
}
