import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { apps, publicError, site } from '../src/catalog.js'
import { cleanText } from '../src/ui.js'

test('标准 MCP 握手、工具目录、结构化响应及标注', async () => {
  const client = new Client({ name: 'fixture-client', version: '1' })
  try {
    const main = fileURLToPath(new URL('../src/main.js', import.meta.url))
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [main] }))
    const { tools } = await client.listTools()
    const names = tools.map(t => t.name)
    for (const name of ['jxzx_query_service','jxzx_export','jxzx_read_messages','jxzx_save_draft','jxzx_attach_file','jxzx_fill_form','jxzx_list_services']) assert.ok(names.includes(name))
    assert.ok(!names.some(name => /submit|publish|evaluate|click|http/i.test(name)))
    assert.equal(tools.find(t => t.name === 'jxzx_read_service').annotations.readOnlyHint, true)
    assert.equal(tools.find(t => t.name === 'jxzx_attach_file').annotations.readOnlyHint, false)
    const response = await client.callTool({ name: 'jxzx_capabilities', arguments: {} })
    assert.equal(response.structuredContent.apps.length, 15)
    assert.equal(new Set(apps.map(a => a.name)).size, 15)
  } finally { await client.close() }
})
test('生产来源、可见会话参数和错误清理', () => {
  assert.ok(site.dashboard('https://jxzxehall.bit.edu.cn/new/index.html?browser=no'))
  assert.ok(!site.trusted('https://example.invalid/jxzxehall.bit.edu.cn'))
  assert.ok(!site.trusted('http://jxzxehallapp.bit.edu.cn/example'))
  assert.ok(!site.trusted('https://jxzxehall.bit.edu.cn.example.invalid/'))
  assert.equal(cleanText('示例同学甲 DEMO-001 86'), '示例同学甲 DEMO-001 86')
  assert.doesNotMatch(cleanText('示例 https://teaching.invalid/data?gid_=fixture gid_=fixture'), /fixture/)
  assert.doesNotMatch(JSON.stringify(publicError(new Error('private-SAMPLE'))), /private-SAMPLE/)
})
