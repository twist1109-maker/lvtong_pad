import type { SessionSnapshot } from './inspectionSessionSync.ts'

const canonical = (source: string) => /^\/api\/(images|temp-images)\//.test(source) ? source.split('?')[0] : source

/** Use only this session's completed image, never a progressive preview or a superseded capture. */
export function completedAiImage(snapshot: SessionSnapshot | null, key: string, displayed: string): string {
  if (!snapshot || snapshot.phase !== 'detecting' || !displayed) return ''
  const photo = snapshot.lcdPhotos?.find(item => item.key === key)
  return photo?.url && canonical(photo.url) === canonical(displayed) ? photo.url : ''
}
