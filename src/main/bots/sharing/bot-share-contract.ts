import * as z from 'zod'
import { BOT_SHARE_ERRORS } from '../../../shared/bots/bot-share-errors'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  SKILL_CLOUD_UNCODED_ERROR,
  SkillCloudRequestError
} from '../../skills/cloud/skill-cloud-request-error'

export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
export const Id = lazyZodSchema(() => z.string().regex(ID_PATTERN))

const botCloudVersion = () =>
  z.object({
    packageId: Id,
    versionId: Id,
    name: z.string(),
    description: z.string(),
    packageDigest: z.string(),
    archiveSha256: z.string(),
    compressedBytes: z.number(),
    createdAt: z.string(),
    manifest: z.looseObject({ displayName: z.string() })
  })
export const BotCloudVersionSchema = lazyZodSchema(botCloudVersion)
export type BotCloudVersion = z.infer<typeof BotCloudVersionSchema>

export const BotSharedVersionSchema = lazyZodSchema(() =>
  botCloudVersion().extend({
    publisher: z.object({ displayName: z.string().nullable() }),
    publishedAt: z.string()
  })
)
export type BotSharedVersion = z.infer<typeof BotSharedVersionSchema>

export const BotCloudShareSchema = lazyZodSchema(() =>
  z.object({
    id: Id,
    url: z.string(),
    pinnedVersionId: Id
  })
)
export type BotCloudShare = z.infer<typeof BotCloudShareSchema>

export const BotCloudOwnedShareSchema = lazyZodSchema(() =>
  BotCloudShareSchema.extend({
    packageId: Id,
    name: z.string(),
    createdAt: z.string(),
    canonical: z.boolean(),
    pinnedVersionId: Id.optional()
  })
)
export type BotCloudOwnedShare = z.infer<typeof BotCloudOwnedShareSchema>

export const BOT_SHARE_SIZE_REFUSALS = new Set([
  'skill_package_compressed_size_limit',
  'skill_package_expanded_size_limit',
  'skill_package_total_size_limit',
  'skill_package_storage_quota_exceeded'
])

export type BotShareMoved = { moved: true }

export function botShareCloudRefusal(error: unknown): unknown {
  if (!(error instanceof SkillCloudRequestError)) {
    return error
  }
  if (
    error.code === 'skill_package_bot_sharing_disabled' ||
    (error.statusCode === 404 && error.code === SKILL_CLOUD_UNCODED_ERROR)
  ) {
    return new Error(BOT_SHARE_ERRORS.unavailable)
  }
  if (error.code === 'skill_package_bot_avatar_invalid') {
    return new Error(BOT_SHARE_ERRORS.avatarRefused)
  }
  return BOT_SHARE_SIZE_REFUSALS.has(error.code) ? new Error(BOT_SHARE_ERRORS.tooLarge) : error
}
