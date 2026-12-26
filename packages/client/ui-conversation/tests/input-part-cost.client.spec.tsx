// @vitest-environment jsdom
/**
 * What a panel pays for drawing `conversation.input.part` for a Session nobody opened: list
 * requests (a warm of the skill and command sources is one list request each) and messages.
 * The real trigger service runs with counting stand-ins for the two sources; the specs pin the
 * counts that were measured.
 */
import './control-row-dom.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { ReactNode } from 'react'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ISession } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsRenderSlots, RenderFactorySlot, SessionAreaProps } from '@deepseek-ai/dsh-client-ui-slots'
import {
  SlotTestRuntime, usePinnedBrowserLanguages, stubConfigForm,
} from '@deepseek-ai/dsh-client-test-runtime'
import { apply as applyMenus, inject as injectMenus } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import {
  apply as applyTriggers, inject as injectTriggers,
  type InputTriggerServiceContract, type InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { apply, inject, type ConversationInputPartProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

// jsdom implements no Range geometry (Lexical's scroll-into-view measures the caret with one).
Range.prototype.getBoundingClientRect = () => ({
  top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}),
})

usePinnedBrowserLanguages('zh-CN')

const S1 = 's1' as SessionId
const S2 = 's2' as SessionId

/** jsdom has no ResizeObserver; the composer seat publishes its height through one. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

function AppRoot({ renderSlot }: PropsRenderSlots<'main'>) {
  return (
    <>
      {renderSlot('main', {}, { entryKey: 'conversation' })}
      {renderSlot('main', {}, { entryKey: 'second' })}
    </>
  )
}

interface HostProps {
  renderFactorySlot: RenderFactorySlot
  renderSlot: (key: string, owner: object) => ReactNode
  SessionProvider: (props: SessionAreaProps) => ReactNode
}

type Reference = ReturnType<SlotTestRuntime['sessions']['retain']>

async function bench() {
  const runtime = await SlotTestRuntime.create()
  let mainReference: Reference | undefined
  const openSession = (id: SessionId): void => {
    const next = runtime.sessions.retain(id, { source: 'mainView' })
    mainReference?.release()
    mainReference = next
  }
  runtime.ctx.provide('uiWorkspace', { openWorkspace: vi.fn(), openSession } as never)
  runtime.ctx.provide('configForms', { developerTools: { enabled: createSnapshotStore(true) }, get: () => stubConfigForm().scope } as never)
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('shortcuts', { catalog: createSnapshotStore([]) })
  await runtime.mount({ inject: [...injectMenus], apply: applyMenus })
  const prompt = vi.fn<ISession['prompt']>(async () => ({ ok: true, value: { accepted: true } }))
  for (const id of [S1, S2]) {
    await runtime.sessions.add({
      id,
      summary: { title: id, displayTitle: id, cwd: '/proj' },
      session: { loadOlder: vi.fn<ISession['loadOlder']>(), prompt },
    })
  }
  openSession(S1)
  const warms: Record<'skill' | 'command', SessionId[]> = { skill: [], command: [] }
  await runtime.mount({ inject: [...injectTriggers], apply: applyTriggers })
  const triggers = runtime.ctx.get('inputTriggers') as InputTriggerServiceContract
  for (const name of ['skill', 'command'] as const) {
    const source: InputTriggerSource = {
      trigger: '/',
      name,
      candidates: () => Promise.resolve([]),
      onPick: () => undefined,
      warm: (session) => { warms[name].push(session.sessionId) },
    }
    triggers.registerSource(source)
  }
  await runtime.root.declare({ main: { kind: 'keyed', scope: 'root' } } as const, AppRoot)
  await runtime.mount({ inject: [...inject], apply })
  return { runtime, prompt, warms }
}

/** A panel of another plugin: an entry with a session area around its content. */
function drawPanel(runtime: SlotTestRuntime, reference: Reference, content: (host: HostProps) => ReactNode): () => void {
  const area = 'main.second.area'
  function Host(host: HostProps) {
    return (
      <div data-second-use="second">
        <host.SessionProvider session={reference}>{content(host)}</host.SessionProvider>
      </div>
    )
  }
  return runtime.slots.register({
    name: 'main', key: 'second', children: { [area]: { kind: 'single', scope: 'session' } },
  } as never, Host as never)
}

const drawPart = (runtime: SlotTestRuntime, reference: Reference, part: ConversationInputPartProps) =>
  drawPanel(runtime, reference, ({ renderFactorySlot }) => renderFactorySlot('conversation.input.part', part))

const warmsOf = (warms: Record<'skill' | 'command', SessionId[]>, id: SessionId) =>
  ({ skill: warms.skill.filter(item => item === id).length, command: warms.command.filter(item => item === id).length })

describe('g: showing a part for a session nobody opened', () => {
  it('costs one list request per source and no message', async () => {
    const { runtime, warms, prompt } = await bench()
    const reference = runtime.sessions.retainFor(runtime.ctx, S2)
    runtime.renderRoot()
    await runtime.flush()
    // The stand-in sources count a warm; the real skill and command sources make one list request per warm.
    expect(warmsOf(warms, S1)).toEqual({ skill: 1, command: 1 })
    expect(warmsOf(warms, S2)).toEqual({ skill: 0, command: 0 })

    drawPart(runtime, reference, { part: 'dock' })
    await runtime.flush()
    expect(warmsOf(warms, S2)).toEqual({ skill: 1, command: 1 })
    expect(prompt).not.toHaveBeenCalled()
    expect(warmsOf(warms, S1)).toEqual({ skill: 1, command: 1 })
    await runtime.dispose()
  })

  it('the permission part of the same session costs the same, not more', async () => {
    const { runtime, warms } = await bench()
    const reference = runtime.sessions.retainFor(runtime.ctx, S2)
    drawPart(runtime, reference, { part: 'permission', locked: false })
    runtime.renderRoot()
    await runtime.flush()
    expect(warmsOf(warms, S2)).toEqual({ skill: 1, command: 1 })
    await runtime.dispose()
  })

  it('the cost is that of any session-scoped drawing of that session, not of the part', async () => {
    const { runtime, warms } = await bench()
    const reference = runtime.sessions.retainFor(runtime.ctx, S2)
    const area = 'main.second.area'
    drawPanel(runtime, reference, ({ renderSlot }) => renderSlot(area, {}))
    runtime.slots.register({ name: area } as never, (() => <i data-plain-entry />) as never)
    const view = runtime.renderRoot()
    await runtime.flush()
    expect(view.container.querySelector('[data-plain-entry]')).not.toBeNull()
    expect(warmsOf(warms, S2)).toEqual({ skill: 1, command: 1 })
    await runtime.dispose()
  })

  it('a drawing of the part beside the composer of the same session adds no list request', async () => {
    const { runtime, warms } = await bench()
    const reference = runtime.sessions.retainFor(runtime.ctx, S1)
    runtime.renderRoot()
    await runtime.flush()
    const before = warmsOf(warms, S1)
    drawPart(runtime, reference, { part: 'dock' })
    await runtime.flush()
    expect(warmsOf(warms, S1)).toEqual(before)
    await runtime.dispose()
  })
})
