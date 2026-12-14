import { describe, expect, it, vi } from 'vitest'
import type { TextGenerationOperation } from '../../text-generation/source-control-text-generation-types'
import { runOwnedOpenCodeTextTask } from './opencode-owned-text-task'

function run(options: {
  runArgs: string[]
  operation?: TextGenerationOperation
  pluginApi?: 'v1' | 'v2'
  withBuilder?: boolean
}) {
  const spawn = vi.fn(() => {
    throw new Error('must not spawn')
  })
  const buildKtIdentityEnvironment = vi.fn(async ({ env }: { env: NodeJS.ProcessEnv }) => env)
  const result = runOwnedOpenCodeTextTask({
    binary: 'opencode2',
    prefixArgs: [],
    cwd: '/repo',
    env: {},
    prompt: 'Write a commit message.',
    runArgs: options.runArgs,
    operation: options.operation ?? 'commit-message',
    signal: new AbortController().signal,
    spawn,
    stop: async () => {},
    probeVersion: async () => ({
      version: options.pluginApi === 'v1' ? '1.0.0' : '2.0.0',
      pluginApi: options.pluginApi ?? 'v2',
      promptMode: 'unknown',
      v1SessionPolicyFiltersTools: false
    }),
    ...(options.withBuilder ? { buildKtIdentityEnvironment } : {})
  })
  return { result, spawn, buildKtIdentityEnvironment }
}

describe('KT Identity owned OpenCode lifecycle', () => {
  it.each([
    ['continuation', ['--model', 'orca-kt/kimi-k2.5', '--continue']],
    ['fork', ['--model', 'orca-kt/kimi-k2.5', '--session', 'saved', '--fork']],
    ['share', ['--model', 'orca-kt/kimi-k2.5', '--share']],
    ['resume', ['--model', 'orca-kt/kimi-k2.5', '--session', 'saved']],
    ['external server', ['--model', 'orca-kt/kimi-k2.5', '--server', 'http://127.0.0.1:4096']]
  ])('rejects %s before credentials or a process', async (_name, runArgs) => {
    const task = run({ runArgs, withBuilder: true })
    await expect(task.result).rejects.toMatchObject({ stage: 'startup' })
    expect(task.buildKtIdentityEnvironment).not.toHaveBeenCalled()
    expect(task.spawn).not.toHaveBeenCalled()
  })

  it('rejects conversation naming before credentials or a process', async () => {
    const task = run({
      runArgs: ['--model', 'orca-kt/kimi-k2.5'],
      operation: 'conversation-name',
      withBuilder: true
    })
    await expect(task.result).rejects.toMatchObject({ stage: 'startup' })
    expect(task.buildKtIdentityEnvironment).not.toHaveBeenCalled()
    expect(task.spawn).not.toHaveBeenCalled()
  })

  it('rejects WSL, which has no local human-token builder', async () => {
    const task = run({ runArgs: ['--model', 'orca-kt/kimi-k2.5'] })
    await expect(task.result).rejects.toMatchObject({ stage: 'startup' })
    expect(task.spawn).not.toHaveBeenCalled()
  })

  it('rejects OpenCode 1 before invoking the token builder', async () => {
    const task = run({
      runArgs: ['--model', 'orca-kt/kimi-k2.5'],
      pluginApi: 'v1',
      withBuilder: true
    })
    await expect(task.result).rejects.toMatchObject({ stage: 'startup' })
    expect(task.buildKtIdentityEnvironment).not.toHaveBeenCalled()
    expect(task.spawn).not.toHaveBeenCalled()
  })
})
