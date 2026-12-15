/**
 * Memory's write half rides its capability: `system()`'s capability carries a
 * default-on `capture` preset that fills `answerCompleted`.
 *
 * Why it matters: an app that lists memory and forgets the capture step gets a
 * memory that stays empty, silently. With capture on the capability, listing
 * memory on the block that declares the answer point records each answer, and
 * listing it where nothing declares the point is a build error naming memory
 * and the point, not an empty store.
 */
import { createTestContext, mockGenerator, testFlow } from '@flow-state-dev/testing'
import { defineFlow, generator, handler, sequencer } from '@flow-state-dev/core'
import { answerCompleted } from '@flow-state-dev/core/internal'
import { resolveActivePresets } from '@flow-state-dev/core/capability'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createMemoryCapability, system } from '../src/index.js'

const MODEL = 'openai/gpt-6-luna'
const active = (ref: Parameters<typeof resolveActivePresets>[0]) => resolveActivePresets(ref).map((p) => p.name)

/** One turn: the "answer" is a message, then the sequencer raises `answerCompleted` with it. */
function turnWith(uses: unknown[]) {
  return sequencer({ name: 'turn', inputSchema: z.string(), uses: uses as never })
    .step(
      handler({
        name: 'answer',
        inputSchema: z.any(),
        outputSchema: z.string(),
        execute: (_input, ctx) => {
          ctx.emit.message('Noted: the code is 7Q4.')
          return 'Noted: the code is 7Q4.'
        },
      }),
    )
    .tap(answerCompleted.block)
}

async function observerCalls(uses: unknown[]) {
  const mem = system({ model: MODEL, working: true })
  const flow = defineFlow({
    kind: 'capture-preset-test',
    actions: { say: { block: turnWith(uses.length === 0 ? [] : uses), userMessage: (text: string) => text } },
    resources: { ...mem.sessionResources },
  } as any)()
  const observer = mockGenerator({
    name: 'memory/observe',
    script: [{ when: () => true, then: { structuredOutput: { items: [] } } }],
  })
  const result = await testFlow({
    flow,
    action: 'say',
    input: 'Remember the code 7Q4',
    userId: 'u1',
    sessionId: 's1',
    stores: (await createTestContext()).stores,
    generators: { 'memory/observe': observer },
  })
  return { status: result.status, calls: observer.calls.length }
}

describe("system()'s capability", () => {
  it('has capture on by default; createMemoryCapability has no capture preset', () => {
    expect(active(system({ model: MODEL, working: true }).capability)).toContain('capture')
    expect(active(createMemoryCapability({ model: MODEL, working: true }))).not.toContain('capture')
  })

  it('records each answer through the block that lists it and declares answerCompleted, once', async () => {
    const mem = system({ model: MODEL, working: true })
    const declaring = mem.capability.with({ digest: false, working: false, recall: false })
    const { status, calls } = await observerCalls([declaring])
    expect(status).toBe('completed')
    expect(calls).toBe(1)
  })

  it('records nothing with .with({ capture: false })', async () => {
    const mem = system({ model: MODEL, working: true })
    const off = mem.capability.with({ digest: false, working: false, recall: false, capture: false })
    const { calls } = await observerCalls([off])
    expect(calls).toBe(0)
  })

  it('is refused as the flow is built on a generator that places no answer point, naming memory and answerCompleted', () => {
    const mem = system({ model: MODEL, working: true })
    const answer = generator({ name: 'answer', model: MODEL, prompt: 'p', uses: [mem.capability] })
    expect(() =>
      defineFlow({ kind: 'capture-misplaced', actions: { say: { block: answer } } } as any)(),
    ).toThrow(/capability "memory" \(preset "capture"\).*fills hook "answerCompleted", but "answer" places no "answerCompleted" hook block/)
  })

  it('builds on a generator with .with({ capture: false })', () => {
    const mem = system({ model: MODEL, working: true })
    const answer = generator({ name: 'answer', model: MODEL, prompt: 'p', uses: [mem.capability.with({ capture: false })] })
    expect(() => defineFlow({ kind: 'capture-off', actions: { say: { block: answer } } } as any)()).not.toThrow()
  })
})
