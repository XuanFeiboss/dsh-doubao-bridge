/**
 * 打包在插件里的双端 DSH 技能：豆包云电脑。
 *
 * `protocol.json` 是 DSH 与豆包共用的线路契约；`SKILL.md` 是 DSH 侧的完整正文。
 * 插件只把 name|trigger 这一行摘要发给豆包，正文由 DSH 的 `skill` 工具按需加载，
 * 避免每轮把整篇 SKILL.md 塞进上下文。
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export interface BundledSkill {
  name: string
  description: string
  whenToUse: string
  content: string
  protocol: string
  version: number
  trigger: string
}

const FALLBACK: BundledSkill = {
  name: 'doubao-cloud-computer',
  description: '在豆包云电脑执行自包含任务',
  whenToUse: '用户提到豆包云电脑或云端沙箱时使用。',
  content: '调用 doubao_cloud_task 工具，把运行环境切到豆包工作的云电脑并发送任务。',
  protocol: 'dsh-skill/1',
  version: 1,
  trigger: '云电脑',
}

function readJson(path: URL): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function readFrontmatter(raw: string): { meta: Map<string, string>; content: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (match === null) return { meta: new Map(), content: raw.trim() }
  const meta = new Map<string, string>()
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (pair !== null) meta.set(pair[1] ?? '', (pair[2] ?? '').trim().replace(/^["']|["']$/g, ''))
  }
  return { meta, content: (match[2] ?? '').trim() }
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

function asVersion(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

/** 读取 protocol.json + SKILL.md；任一缺失时退回内置短说明。 */
export function loadBundledSkill(): BundledSkill {
  try {
    const base = new URL('../skills/doubao-cloud-computer/', import.meta.url)
    const raw = readFileSync(fileURLToPath(new URL('SKILL.md', base)), 'utf8')
    const { meta, content } = readFrontmatter(raw)
    const protocol = readJson(new URL('protocol.json', base))
    return {
      name: asString(protocol['name'], meta.get('name') ?? FALLBACK.name),
      description: asString(protocol['description'], meta.get('description') ?? FALLBACK.description),
      whenToUse: asString(protocol['whenToUse'], meta.get('whenToUse') ?? FALLBACK.whenToUse),
      content,
      protocol: asString(protocol['protocol'], meta.get('protocol') ?? FALLBACK.protocol),
      version: asVersion(protocol['version'], FALLBACK.version),
      trigger: asString(protocol['trigger'], meta.get('trigger') ?? FALLBACK.trigger),
    }
  } catch {
    return FALLBACK
  }
}
