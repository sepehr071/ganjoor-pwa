import { coupletText, coupletsFromPlain, groupCouplets } from './poem.js'
import { pilotTokenUrl } from './voiceUrl.js'

export const voiceTokenUrl = import.meta.env.VITE_VOICE_TOKEN_URL && pilotTokenUrl(import.meta.env.VITE_VOICE_TOKEN_URL)

export function voicePoemContext(poem, fromWidget, coupletNumber) {
  const couplets = poem.verses?.length ? groupCouplets(poem.verses) : coupletsFromPlain(poem.plainText)
  let focusIndex
  if (fromWidget) {
    focusIndex = couplets.findIndex(({ a, b }) => a === poem.couplet?.a && (b || '') === (poem.couplet?.b || ''))
  } else if (coupletNumber != null) {
    if (!/^[1-9]\d*$/.test(coupletNumber)) return null
    focusIndex = Number(coupletNumber) - 1
  } else {
    focusIndex = couplets.findIndex((couplet) => couplet.a)
  }
  const focus = fromWidget ? poem.couplet : couplets[focusIndex]
  if (!focus?.a) return null

  const contextStart = Math.max(0, focusIndex - 3)
  const title = poem.fullTitle || poem.title || ''
  return {
    poem_title: title.slice(0, 300),
    poem_text: couplets.slice(contextStart, contextStart + 18).map(coupletText).join('\n\n').slice(0, 3000),
    focus_couplet: coupletText(focus).slice(0, 600),
  }
}
