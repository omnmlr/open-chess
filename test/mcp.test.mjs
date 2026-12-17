import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { previewMcpConfig } from '../src/mcp.mjs'

test('SDK client negotiates, discovers and calls a real child process; errors are bounded', { timeout: 10_000 }, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'openchess mcp test '))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const fixture = join(temp, 'stdio host.mjs')
  const zod = import.meta.resolve('zod')
  const mcp = new URL('../src/mcp.mjs', import.meta.url).href
  await writeFile(fixture, `
    import { z } from ${JSON.stringify(zod)};
    import { startMcp, PublicMcpError } from ${JSON.stringify(mcp)};
    await startMcp({ handlers: {
      doctor: { description: 'Show OpenChess readiness.', schema: z.object({}), run: () => ({ engine: false }) },
      echo: { description: 'Echo a move.', schema: z.strictObject({move: z.string().max(10)}), run: ({move}) => ({move}) },
      fail: { description: 'Simulate a failure.', schema: z.object({}), run: () => { throw Error('internal-secret'); } },
      expected_fail: { description: 'Simulate a known failure.', schema: z.object({}), run: () => { throw new PublicMcpError('Install Stockfish to analyze.'); } },
      large: { description: 'Simulate a large result.', schema: z.object({}), run: () => 'x'.repeat(2200000) }
    }});
  `)
  const transport = new StdioClientTransport({ command: process.execPath, args: [fixture] })
  const client = new Client({ name: 'openchess-protocol-test', version: '0.1.0' })
  t.after(() => client.close())
  await client.connect(transport)
  assert.equal(client.getServerVersion().name, 'openchess')
  const catalog = (await client.listTools()).tools
  assert.deepEqual(catalog.map((tool) => tool.name), ['doctor', 'echo', 'fail', 'expected_fail', 'large'])
  assert.equal(catalog[1].inputSchema.properties.move.maxLength, 10)
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  assert.deepEqual(JSON.parse((await call('doctor')).content[0].text), { engine: false })
  assert.deepEqual(JSON.parse((await call('echo', { move: 'Nf3' })).content[0].text), { move: 'Nf3' })
  assert.equal((await call('echo', { move: 1 })).isError, true)
  assert.equal((await call('echo', { move: 'Nf3', other: 'Qg7' })).isError, true)
  const failure = await call('fail')
  assert.equal(failure.isError, true)
  assert.doesNotMatch(failure.content[0].text, /internal-secret/)
  assert.match((await call('expected_fail')).content[0].text, /Install Stockfish/)
  assert.equal((await call('large')).isError, true)
})

test('MCP config preview preserves paths as arguments and distinguishes OpenCode revisions', () => {
  const args = { node: process.execPath, entry: join(tmpdir(), 'openchess checkout', 'cli.mjs') }
  const v1 = previewMcpConfig({ ...args, client: 'opencode-v1' })
  const v2 = previewMcpConfig({ ...args, client: 'opencode-v2' })
  assert.deepEqual(v1.config.mcp.openchess.command, [args.node, args.entry, 'mcp'])
  assert.deepEqual(v2.config.mcp.servers.openchess, {...v1.config.mcp.openchess,protocol:'legacy'})
  assert.equal(Object.hasOwn(v1.config.mcp.openchess,'protocol'),false)
  const ag = previewMcpConfig({ ...args, client: 'antigravity' })
  assert.deepEqual(ag.config.mcpServers.openchess.args, [args.entry, 'mcp'])
  assert.match(previewMcpConfig({ ...args, client: 'codex' }).config, /^\[mcp_servers\.openchess\]\n/)
  assert.throws(() => previewMcpConfig({ ...args, client: 'opencode' }), /unknown/i)
  assert.throws(() => previewMcpConfig({ ...args, client: 'codex', node: 'node' }), /absolute/i)
  assert.throws(() => previewMcpConfig({ ...args, client: 'codex', entry: args.entry + '\nconfig' }), /absolute/i)
})
