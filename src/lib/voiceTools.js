import { searchText } from '../api.js'
import { todayPoem } from './dailyPoems.js'
import { coupletsFromPlain, coupletText, normalize } from './poem.js'

const limit = 3

function phrase(text) {
  return normalize(text).replace(/[أإآ]/g, 'ا').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function poemResult(id, title, excerpt) {
  if (!Number.isSafeInteger(id) || id < 1 || typeof title !== 'string' || !title.trim()) return null
  return { id, title: title.trim().slice(0, 300), excerpt: excerpt.slice(0, 600) }
}

export function createVoiceTools({ signal, onResults }) {
  async function lookup(read) {
    try {
      signal.throwIfAborted()
      const poems = await read()
      signal.throwIfAborted()
      onResults(poems.map(({ id, title }) => ({ id, title })))
      return JSON.stringify({ poems })
    } catch {
      return JSON.stringify({ error: signal.aborted ? 'call_ended' : 'lookup_unavailable' })
    }
  }

  return {
    async search_poems(params) {
      const term = typeof params?.query === 'string' ? params.query.trim() : ''
      const needle = phrase(term)
      if (!needle || term.length > 200) return JSON.stringify({ error: 'invalid_query' })
      return lookup(async () => {
        const { data } = await searchText(needle, 1, limit, { signal, exactPhrase: true })
        return data.slice(0, limit).map((poem) => {
          const couplets = coupletsFromPlain(typeof poem?.plainText === 'string' ? poem.plainText : '')
          const match = couplets.find((c) => phrase(coupletText(c)).includes(needle))
          return match && poemResult(poem?.id, poem?.fullTitle || poem?.title, coupletText(match))
        }).filter(Boolean)
      })
    },
    get_daily_poem() {
      return lookup(async () => {
        const { id, title, couplet } = await todayPoem()
        if (typeof couplet?.a !== 'string' || !couplet.a.trim() ||
          (couplet.b != null && typeof couplet.b !== 'string')) throw new Error('Invalid daily couplet')
        const poem = poemResult(id, title, coupletText(couplet))
        if (!poem) throw new Error('Invalid daily poem')
        return [poem]
      })
    },
  }
}
