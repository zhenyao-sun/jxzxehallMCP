import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { Session } from './chrome.js'
import { buildServer } from './server.js'

const session = new Session()
const server = buildServer(session)
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  await session.close().catch(() => {})
  await server.close().catch(() => {})
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
process.stdin.once('end', stop)
try { await server.connect(new StdioServerTransport()) }
catch { process.stderr.write('教务 MCP 标准输入输出连接未能建立。\n'); process.exitCode = 1 }
