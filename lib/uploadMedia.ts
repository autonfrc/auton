import { Platform } from 'react-native'
import { supabase } from './supabase'

const MAX_FILES = 4
const MAX_BYTES = 10 * 1024 * 1024  // 10 MB

// Re-draws the image through an offscreen canvas to strip EXIF metadata
// (which can contain GPS coordinates). Web-only.
async function stripExif(file: File): Promise<Blob> {
  const doc = (globalThis as any).document as Document
  const canvas = doc.createElement('canvas') as HTMLCanvasElement
  const img = new Image()
  return new Promise((resolve, reject) => {
    img.onload = () => {
      canvas.width  = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d')!.drawImage(img, 0, 0)
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error('Canvas toBlob failed')),
        'image/jpeg',
        0.92,
      )
    }
    img.onerror = () => reject(new Error('Image load failed'))
    img.src = URL.createObjectURL(file)
  })
}

export type UploadResult = { paths: string[]; error: string | null }

// Uploads up to MAX_FILES images to the post-media bucket.
// Strips EXIF from each file before upload.
//
// Returns STORAGE PATHS (`<team>/<userId>/<uuid>.jpg`) for the media[] column
// — not URLs. The bucket is private (migration 115): there is no public URL to
// store, and a stored signed URL would expire. Readers turn a path into a
// short-lived signed URL on demand (lib/postMedia.ts), and submit-content only
// accepts paths in the uploader's own folder of the post's team.
//
// The team comes first (migration 152) so every upload can be traced to its
// team from the moment it exists: the team wipe finds it by prefix, and an
// upload never attached to a post is deleted by the daily clean-up.
export async function uploadPostMedia(
  files: File[],
  userId: string,
  teamNumber: number | null,
): Promise<UploadResult> {
  if (Platform.OS !== 'web') return { paths: [], error: null }
  if (!teamNumber) return { paths: [], error: 'Photos can only be added to a team post.' }

  const paths: string[] = []

  for (const file of files.slice(0, MAX_FILES)) {
    if (file.size > MAX_BYTES) {
      return { paths, error: `${file.name} exceeds the 10 MB limit.` }
    }

    let blob: Blob
    try {
      blob = await stripExif(file)
    } catch {
      return { paths, error: `Failed to process ${file.name}. Try a JPEG or PNG.` }
    }

    const path = `${teamNumber}/${userId}/${crypto.randomUUID()}.jpg`
    const { data, error } = await supabase.storage
      .from('post-media')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false })

    if (error) return { paths, error: error.message }

    paths.push(data.path)
  }

  return { paths, error: null }
}

// Opens a native file picker (web only) and resolves with selected File objects.
export function pickImageFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    if (Platform.OS !== 'web') { resolve([]); return }
    const doc = (globalThis as any).document as Document
    const input = doc.createElement('input') as HTMLInputElement
    input.type     = 'file'
    input.accept   = 'image/jpeg,image/png,image/webp,image/gif'
    input.multiple = true
    input.onchange = (e: Event) => {
      const files = Array.from((e.target as HTMLInputElement).files ?? []).slice(0, MAX_FILES)
      resolve(files)
    }
    input.oncancel = () => resolve([])
    input.click()
  })
}
