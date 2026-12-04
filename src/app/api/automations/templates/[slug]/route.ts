import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAutomationTemplate } from '@/lib/automations/templates'
import { getServerLocale } from '@/i18n/server-locale'

/**
 * GET /api/automations/templates/[slug]
 *
 * Full template definition (trigger + steps), used by the "new
 * automation" page to prefill the builder form when the user picked
 * a template card. Unlike Flows (instant clone via POST), Automations
 * lets the user edit the prefilled draft before it's ever saved, so
 * the client needs the whole body, not just the gallery summary.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const template = await getAutomationTemplate(slug, await getServerLocale())
  if (!template) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return NextResponse.json({ template })
}
