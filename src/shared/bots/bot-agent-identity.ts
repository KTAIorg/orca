import * as z from 'zod'
import type { NativeChatAgent } from '../agent-launch/permissions/agent-chat-permission-support'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Native-chat agents a bot cannot run on yet; each waits on a live check of its preamble delivery. */
export const BOT_HELD_BACK_AGENTS = [] as const

/** Bots run in a native chat; every native-chat agent but the held-back ones. */
export const BOT_AGENTS = [
  'claude',
  'codex',
  'antigravity',
  'grok',
  'opencode',
  'omp',
  'pi',
  'cursor',
  'hermes',
  'copilot',
  'opencode2',
  'kimi',
  'kiro',
  'aug',
  'goose',
  'kilo',
  'mimo-code',
  'gemini',
  'droid',
  'qwen-code',
  'cline',
  'devin',
  'codebuddy',
  'dsh',
  'qoder-cn'
] as const satisfies readonly Exclude<NativeChatAgent, (typeof BOT_HELD_BACK_AGENTS)[number]>[]

/** A new bot's automatic agent, by priority: Antigravity is listed right after Codex for display only. */
export const BOT_NEW_AGENT_PRIORITY: readonly BotAgent[] = BOT_AGENTS.flatMap((agent) =>
  agent === 'antigravity' ? [] : agent === 'pi' ? [agent, 'antigravity' as const] : [agent]
)

export const BOT_NAME_MAX_LENGTH = 64

const BotNameText = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .max(BOT_NAME_MAX_LENGTH)
    // The name is written into the bot's files; a line break would forge their structure.
    .refine((name) => !/\p{Cc}/u.test(name), 'Bot names cannot contain control characters')
)

export const BotNameSchema = lazyZodSchema(() =>
  BotNameText.refine((name) => name.length > 0, 'Missing bot name')
)

/** A new bot's name; empty names it `UNNAMED_BOT_NAME`, numbered past the host's bots that hold it. */
export const NewBotNameSchema = BotNameText

export type BotAgent = (typeof BOT_AGENTS)[number]
