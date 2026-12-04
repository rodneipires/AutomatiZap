import { describe, it, expect } from 'vitest'
import { getFlowTemplate, listFlowTemplates } from './templates'

describe('listFlowTemplates', () => {
  it('returns all three templates for a given locale', async () => {
    const templates = await listFlowTemplates('en')
    expect(templates.map((t) => t.slug).sort()).toEqual([
      'faq_bot',
      'lead_capture',
      'welcome_menu',
    ])
  })

  it('translates name/description per locale', async () => {
    const en = await listFlowTemplates('en')
    const pt = await listFlowTemplates('pt')
    const enWelcome = en.find((t) => t.slug === 'welcome_menu')!
    const ptWelcome = pt.find((t) => t.slug === 'welcome_menu')!
    expect(enWelcome.name).toBe('Welcome menu')
    expect(ptWelcome.name).toBe('Menu de boas-vindas')
    expect(enWelcome.name).not.toBe(ptWelcome.name)
  })
})

describe('getFlowTemplate', () => {
  it('returns null for an unknown slug', async () => {
    expect(await getFlowTemplate('not_a_real_slug', 'en')).toBeNull()
  })

  it('translates node text (buttons, notes) per locale, not just name/description', async () => {
    const en = await getFlowTemplate('welcome_menu', 'en')
    const pt = await getFlowTemplate('welcome_menu', 'pt')
    const enButtons = en!.nodes.find((n) => n.node_key === 'welcome')!
      .config as { buttons: { title: string }[] }
    const ptButtons = pt!.nodes.find((n) => n.node_key === 'welcome')!
      .config as { buttons: { title: string }[] }
    expect(enButtons.buttons[0].title).toBe('Existing customer')
    expect(ptButtons.buttons[0].title).toBe('Já sou cliente')
  })

  it('keeps structural identifiers language-neutral', async () => {
    const en = await getFlowTemplate('lead_capture', 'en')
    const pt = await getFlowTemplate('lead_capture', 'pt')
    // node_key / var_key / next_node_key never change with locale — the
    // flow engine keys edges and stored variables off these.
    expect(pt!.nodes.map((n) => n.node_key)).toEqual(
      en!.nodes.map((n) => n.node_key),
    )
    const enAskEmail = en!.nodes.find((n) => n.node_key === 'perguntar_email')!
      .config as { var_key: string; prompt_text: string }
    const ptAskEmail = pt!.nodes.find((n) => n.node_key === 'perguntar_email')!
      .config as { var_key: string; prompt_text: string }
    expect(ptAskEmail.var_key).toBe(enAskEmail.var_key)
    expect(ptAskEmail.prompt_text).not.toBe(enAskEmail.prompt_text)
    // The flow engine's own {{vars.x}} placeholder must survive
    // translation untouched — it's resolved at send time, not here.
    expect(ptAskEmail.prompt_text).toContain('{{vars.name}}')
  })

  it('translates trigger keywords — the words a real customer types, not a structural id', async () => {
    const en = await getFlowTemplate('welcome_menu', 'en')
    const pt = await getFlowTemplate('welcome_menu', 'pt')
    const enKeywords = (en!.trigger_config as { keywords: string[] }).keywords
    const ptKeywords = (pt!.trigger_config as { keywords: string[] }).keywords
    expect(enKeywords).toContain('hi')
    expect(ptKeywords).toContain('olá')
    expect(ptKeywords).not.toEqual(enKeywords)
  })

  it('falls back to English for an unsupported locale', async () => {
    // @ts-expect-error — deliberately passing an invalid Locale to
    // exercise the fallback branch.
    const template = await getFlowTemplate('welcome_menu', 'xx')
    expect(template!.name).toBe('Welcome menu')
  })
})
