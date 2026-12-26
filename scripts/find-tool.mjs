import { readFileSync } from 'node:fs'
import { registry } from '../src/tools/registry.ts'
import * as schemas from '../src/tools/definitions.ts'

const query = process.argv.slice(2).join(' ').trim().toLowerCase()
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const sources = [...read('src/tools/definitions.ts').matchAll(/from '\.\/(schemas\/\w+\.ts)'/g)]
  .map(([, file]) => 'src/tools/' + file).map(path => ({ path, code: read(path) }))
const reads = read('src/chat/executeReadTool.ts')
for (const { schema, handler, label, group, background } of registry) {
  const name = schema.function.name
  if (!name.includes(query) && !label?.toLowerCase().includes(query)) continue
  const key = Object.keys(schemas).find(key => schemas[key] === schema)
  const source = sources.find(({ code }) => code.includes('const ' + key + ' ='))?.path
  const target = handler ? 'companion/' + handler
    : group === 'vps' ? 'executeVpsTool'
    : reads.includes("case '" + name + "'") ? 'executeReadTool' : 'executeChatTool'
  const front = 'src/chat/' + target + '.ts'
  const back = background === 'worker' ? 'vps/backgroundChatTools.mjs' : background ? front : '未开放'
  console.log([name, label ?? '', source, group, front, back].join('\t'))
}
