/**
 * 打包在插件里的 DSH 技能：豆包云电脑。
 *
 * 技能正文放在 `skills/doubao-cloud-computer/SKILL.md`，npm 包会一起带上；
 * 插件启动时注册成 runtime skill，模型不需要额外安装就能在 skill 列表里看到。
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export interface BundledSkill {
  name: string
  description: string
  whenToUse: string
  content: string
}

const FALLBACK: BundledSkill = {
  name: 'doubao-cloud-computer',
  description: '在豆包工作的云电脑沙箱里执行任务。',
  whenToUse: '用户提到豆包云电脑或需要云端沙箱时使用。',
  content: '调用 doubao_cloud_task 工具，把运行环境切到豆包工作的云电脑并发送任务。',
}

/** 读取并去掉 YAML frontmatter；文件缺失时退回内置短说明。 */
export function loadBundledSkill(): BundledSkill {
  try {
    const path = fileURLToPath(new URL('../skills/doubao-cloud-computer/SKILL.md', import.meta.url))
    const raw = readFileSync(path, 'utf8')
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
    if (match === null) {
      return { ...FALLBACK, content: raw.trim() }
    }
    const meta = new Map<string, string>()
    for (const line of (match[1] ?? '').split(/\r?\n/)) {
      const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
      if (pair !== null) meta.set(pair[1] ?? '', (pair[2] ?? '').trim().replace(/^["']|["']$/g, ''))
    }
    return {
      name: meta.get('name') ?? FALLBACK.name,
      description: meta.get('description') ?? FALLBACK.description,
      whenToUse: meta.get('whenToUse') ?? FALLBACK.whenToUse,
      content: (match[2] ?? '').trim(),
    }
  } catch {
    return FALLBACK
  }
}
