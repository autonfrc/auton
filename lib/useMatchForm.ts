// A team's match form for one season (migration 182): the draft (if any) and
// the published versions, newest first, plus save / publish / discard through
// the RPCs. Every RPC answers { ok, error }; nothing here throws.
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { normalizeForm, type FormDef } from './matchForm'

export type FormVersionRow = {
  id: string
  version: number | null
  status: 'draft' | 'published'
  fields: FormDef
  updated_at: string
  published_at: string | null
  /** Who published it (null for a draft or a deleted account). */
  published_by: string | null
}

export type FormRpcResult = { ok: true; id?: string; version?: number; updated_at?: string } | { ok: false; error: string; detail?: string }

const COLS = 'id, version, status, fields, updated_at, published_at, published_by'

export const FORM_ERROR_TEXT: Record<string, string> = {
  forbidden: 'Only mentors, and student leads with the projects and scouting permission, can edit the match form.',
  invalid: 'The form has a problem the server refused.',
  conflict: 'Someone else saved this draft since you opened it. Reload to see their changes.',
  not_allowed: "That text isn't allowed. Change the label or help text and try again.",
  no_draft: 'There is no draft to publish.',
  too_many_versions: 'This season already has 500 versions.',
  network: "Couldn't reach the server. Check your connection and try again.",
}

export function useMatchForm(team: number | null, season: number) {
  const [draft, setDraft] = useState<FormVersionRow | null>(null)
  const [published, setPublished] = useState<FormVersionRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draftRef = useRef<FormVersionRow | null>(null)
  draftRef.current = draft

  const load = useCallback(async () => {
    if (!team) return
    const { data, error: e } = await supabase.from('match_form_versions').select(COLS)
      .eq('team_number', team).eq('season', season)
      .order('version', { ascending: false, nullsFirst: true })
    if (e) { setError(e.message); setLoaded(true); return }
    const rows = ((data ?? []) as FormVersionRow[]).map((r) => ({ ...r, fields: normalizeForm(r.fields) }))
    setDraft(rows.find((r) => r.status === 'draft') ?? null)
    setPublished(rows.filter((r) => r.status === 'published'))
    setError(null)
    setLoaded(true)
  }, [team, season])

  useEffect(() => { setLoaded(false); load() }, [load])

  const rpc = async (fn: string, args: Record<string, unknown>): Promise<FormRpcResult> => {
    try {
      const { data, error: e } = await supabase.rpc(fn, args)
      if (e) return { ok: false, error: /read-only|READ_ONLY/i.test(e.message) ? 'read_only' : 'network', detail: e.message }
      return data as FormRpcResult
    } catch { return { ok: false, error: 'network' } }
  }

  /** Saves the draft (creating it if needed). basedOn* only on the first save. */
  const save = useCallback(async (fields: FormDef, basedOn?: { version?: string; template?: string }): Promise<FormRpcResult> => {
    if (!team) return { ok: false, error: 'forbidden' }
    const r = await rpc('save_form_draft', {
      p_team: team, p_season: season, p_fields: fields,
      p_expected: draftRef.current?.updated_at ?? null,
      p_based_on_version: basedOn?.version ?? null, p_based_on_template: basedOn?.template ?? null,
    })
    if (r.ok && r.id && r.updated_at) {
      const next: FormVersionRow = { id: r.id, version: null, status: 'draft', fields, updated_at: r.updated_at, published_at: null, published_by: null }
      draftRef.current = next
      setDraft(next)
    }
    return r
  }, [team, season])

  const publish = useCallback(async (): Promise<FormRpcResult> => {
    if (!team) return { ok: false, error: 'forbidden' }
    const r = await rpc('publish_form_version', { p_team: team, p_season: season, p_expected: draftRef.current?.updated_at ?? null })
    if (r.ok) await load()
    return r
  }, [team, season, load])

  const discard = useCallback(async (): Promise<FormRpcResult> => {
    if (!team) return { ok: false, error: 'forbidden' }
    const r = await rpc('discard_form_draft', { p_team: team, p_season: season })
    if (r.ok) await load()
    return r
  }, [team, season, load])

  return { draft, published, latest: published[0] ?? null, loaded, error, reload: load, save, publish, discard }
}
