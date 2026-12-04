import { describe, it, expect } from 'vitest'
import { getAutomationTemplate, listAutomationTemplates } from './templates'

describe('listAutomationTemplates', () => {
  it('returns all four templates for a given locale', async () => {
    const templates = await listAutomationTemplates('en')
    expect(templates.map((t) => t.slug).sort()).toEqual([
      'follow_up_reminder',
      'lead_qualifier',
      'out_of_office',
      'welcome_message',
    ])
  })

  it('translates name/description per locale', async () => {
    const en = await listAutomationTemplates('en')
    const pt = await listAutomationTemplates('pt')
    const enWelcome = en.find((t) => t.slug === 'welcome_message')!
    const ptWelcome = pt.find((t) => t.slug === 'welcome_message')!
    expect(enWelcome.name).toBe('Welcome Message')
    expect(ptWelcome.name).toBe('Mensagem de boas-vindas')
    expect(enWelcome.name).not.toBe(ptWelcome.name)
  })
})

describe('getAutomationTemplate', () => {
  it('returns null for an unknown slug', async () => {
    expect(await getAutomationTemplate('not_a_real_slug', 'en')).toBeNull()
  })

  it('translates step message bodies per locale', async () => {
    const en = await getAutomationTemplate('welcome_message', 'en')
    const pt = await getAutomationTemplate('welcome_message', 'pt')
    const enText = (en!.steps[0].step_config as { text: string }).text
    const ptText = (pt!.steps[0].step_config as { text: string }).text
    expect(enText).toContain("Thanks for reaching out")
    expect(ptText).toContain('Obrigado por entrar em contato')
    expect(enText).not.toBe(ptText)
  })

  it('keeps step_type / trigger_type / config keys language-neutral', async () => {
    const en = await getAutomationTemplate('lead_qualifier', 'en')
    const pt = await getAutomationTemplate('lead_qualifier', 'pt')
    expect(pt!.steps.map((s) => s.step_type)).toEqual(
      en!.steps.map((s) => s.step_type),
    )
    expect(pt!.trigger_type).toBe(en!.trigger_type)
    const enWait = en!.steps.find((s) => s.step_type === 'wait')!
      .step_config as { amount: number; unit: string }
    const ptWait = pt!.steps.find((s) => s.step_type === 'wait')!
      .step_config as { amount: number; unit: string }
    expect(ptWait.amount).toBe(enWait.amount)
    expect(ptWait.unit).toBe(enWait.unit)
  })

  it('translates lead_qualifier trigger keywords — real customer text, not a structural id', async () => {
    const en = await getAutomationTemplate('lead_qualifier', 'en')
    const pt = await getAutomationTemplate('lead_qualifier', 'pt')
    const enKeywords = (en!.trigger_config as { keywords: string[] }).keywords
    const ptKeywords = (pt!.trigger_config as { keywords: string[] }).keywords
    expect(enKeywords).toContain('pricing')
    expect(ptKeywords).toContain('preço')
    expect(ptKeywords).not.toEqual(enKeywords)
  })

  it('falls back to English for an unsupported locale', async () => {
    // @ts-expect-error — deliberately passing an invalid Locale to
    // exercise the fallback branch.
    const template = await getAutomationTemplate('welcome_message', 'xx')
    expect(template!.name).toBe('Welcome Message')
  })
})
