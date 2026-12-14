export type KtIdentityModelProbeResult =
  | { status: 'success'; model: string; content: string }
  | {
      status: 'error'
      reason: 'invalid-session' | 'no-model' | 'offline' | 'invalid'
      model?: string
    }
