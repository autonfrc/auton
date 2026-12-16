import { useState } from 'react'
import { Platform } from 'react-native'
import { supabase } from './supabase'
import type { TeamFile } from './teamFiles'

type UploadState = {
  uploading: boolean
  progress: number  // 0-100; 0-90 = transfer, 90-95 = verifying, 95-100 = registering
  error: string | null
}

// Two-phase upload for team files:
//   1. upload-file  → validates + returns signed upload URL
//   2. XHR PUT      → transfers bytes directly to Supabase Storage (avoids Deno body limit)
//   3. register-file → verifies object exists + inserts team_files row
//
// Progress is reported via xhr.upload events (0-90%) then completing to 100 after registration.
// Web-only for now (XHR + File API). Native callers get a clear error.

export function useFileUpload() {
  const [state, setState] = useState<UploadState>({
    uploading: false,
    progress:  0,
    error:     null,
  })

  async function upload(
    file:      File,
    teamNumber: number,
    context    = 'files',
    contextId?: string,
    title?:     string,
  ): Promise<TeamFile> {
    if (Platform.OS !== 'web') {
      throw new Error('File upload is web-only in this version')
    }

    setState({ uploading: true, progress: 0, error: null })

    try {
      // ── Step 1: Get signed upload URL ───────────────────────────────────────
      const { data: uploadMeta, error: fnErr } = await supabase.functions.invoke('upload-file', {
        body: {
          team_number: teamNumber,
          filename:    file.name,
          mime_type:   file.type || 'application/octet-stream',
          size_bytes:  file.size,
          context,
          context_id:  contextId ?? null,
        },
      })

      if (fnErr || !uploadMeta?.signed_url) {
        const msg = uploadMeta?.error ?? fnErr?.message ?? 'Failed to get upload URL'
        setState({ uploading: false, progress: 0, error: msg })
        throw new Error(msg)
      }

      // ── Step 2: XHR PUT to signed URL with progress ──────────────────────────
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('PUT', uploadMeta.signed_url as string)
        xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
        // Chat files: stored as no-cache, so a browser re-checks before using a copy.
        if (context === 'chat') xhr.setRequestHeader('Cache-Control', 'no-cache')

        xhr.upload.addEventListener('progress', (e) => {
          if (e.lengthComputable) {
            // Reserve 10% for the register step
            setState((s) => ({ ...s, progress: Math.round((e.loaded / e.total) * 90) }))
          }
        })

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve()
          } else {
            reject(new Error(`Upload failed: HTTP ${xhr.status}`))
          }
        }
        xhr.onerror = () => reject(new Error('Network error during upload'))
        xhr.send(file)
      })

      setState((s) => ({ ...s, progress: 95 }))

      // ── Step 3: Register metadata row ────────────────────────────────────────
      const { data: registered, error: regErr } = await supabase.functions.invoke('register-file', {
        body: {
          team_number:  teamNumber,
          filename:     file.name,
          mime_type:    file.type || 'application/octet-stream',
          size_bytes:   file.size,
          storage_path: uploadMeta.storage_path as string,
          context,
          context_id:   contextId ?? null,
          title:        title ?? null,
        },
      })

      if (regErr || !registered?.file) {
        const msg = registered?.error ?? regErr?.message ?? 'Failed to register file'
        setState({ uploading: false, progress: 0, error: msg })
        throw new Error(msg)
      }

      setState({ uploading: false, progress: 100, error: null })
      return registered.file as TeamFile

    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload failed'
      setState({ uploading: false, progress: 0, error: msg })
      throw err
    }
  }

  function reset() {
    setState({ uploading: false, progress: 0, error: null })
  }

  return {
    upload,
    reset,
    uploading: state.uploading,
    progress:  state.progress,
    error:     state.error,
  }
}
