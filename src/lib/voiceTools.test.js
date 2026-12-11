import { beforeEach, expect, it, vi } from 'vitest'
import { searchText } from '../api.js'
import { todayPoem } from './dailyPoems.js'
import { createVoiceTools } from './voiceTools.js'

vi.mock('../api.js', () => ({ searchText: vi.fn() }))
vi.mock('./dailyPoems.js', () => ({ todayPoem: vi.fn() }))
beforeEach(() => vi.resetAllMocks())

function session() {
  const controller = new AbortController()
  const onResults = vi.fn()
  return { controller, onResults, tools: createVoiceTools({ signal: controller.signal, onResults }) }
}

it('returns a matching couplet, preserves spelling and shows only valid source links', async () => {
  const { tools, controller, onResults } = session()
  const poem = { id: 8, fullTitle: 'عنوان', plainText: 'الف\nب\nدل من\nیار من' }
  searchText.mockResolvedValue({ data: [poem, { ...poem, id: -1 }, null, poem] })
  expect(JSON.parse(await tools.search_poems({ query: ' يار ' })).poems)
    .toEqual([{ id: 8, title: 'عنوان', excerpt: 'دل من\nیار من' }])
  expect(searchText).toHaveBeenCalledWith('یار', 1, 3, { signal: controller.signal, exactPhrase: true })
  expect(onResults).toHaveBeenCalledWith([{ id: 8, title: 'عنوان' }])
})

it('matches Hafez across spelling and punctuation while omitting scattered-word hits', async () => {
  const { tools } = session()
  const query = 'الا یا ایها الساقی ادر کاسا و ناولها'
  const hafez = { id: 2130, fullTitle: 'حافظ', plainText: 'الا یا ایها الساقی ادر کأسا و ناولها\nکه عشق آسان نمود اول ولی افتاد مشکل ها' }
  searchText.mockResolvedValue({ data: [{ ...hafez, id: 5, plainText: query.split(' ').reverse().join(' ') }, hafez] })
  const result = JSON.parse(await tools.search_poems({ query: '«' + query + '»' }))
  expect(result.poems).toEqual([{ id: 2130, title: 'حافظ', excerpt: hafez.plainText }])
})

it('passes an unquoted phrase to offline library lookup', async () => {
  const { tools, controller } = session()
  searchText.mockResolvedValue({ data: [{ id: 8, title: 'غزل', plainText: 'دل من' }], offline: true })
  expect(JSON.parse(await tools.search_poems({ query: '«دل من»' })).poems).toHaveLength(1)
  expect(searchText).toHaveBeenCalledExactlyOnceWith('دل من', 1, 3, { signal: controller.signal, exactPhrase: true })
})

it('returns the daily couplet and its source', async () => {
  const { tools, onResults } = session()
  todayPoem.mockResolvedValue({ id: 2, title: 'غزل', couplet: { a: 'الف', b: 'ب' } })
  expect(JSON.parse(await tools.get_daily_poem()).poems).toEqual([{ id: 2, title: 'غزل', excerpt: 'الف\nب' }])
  expect(onResults).toHaveBeenCalledWith([{ id: 2, title: 'غزل' }])
})

it('distinguishes an empty search from invalid input and a failed lookup', async () => {
  const { tools, onResults } = session()
  for (const query of ['  ', 'a'.repeat(201), 12]) {
    expect(JSON.parse(await tools.search_poems({ query })).error).toBe('invalid_query')
  }
  expect(searchText).not.toHaveBeenCalled()
  searchText.mockResolvedValue({ data: [] })
  expect(JSON.parse(await tools.search_poems({ query: 'دل' }))).toEqual({ poems: [] })
  todayPoem.mockRejectedValue(new Error('network'))
  expect(JSON.parse(await tools.get_daily_poem()).error).toBe('lookup_unavailable')
  expect(onResults).toHaveBeenCalledTimes(1)
})

it('suppresses results when the call ends during or before lookup', async () => {
  const { tools, controller, onResults } = session()
  searchText.mockImplementation(async () => {
    controller.abort()
    return { data: [] }
  })
  expect(JSON.parse(await tools.search_poems({ query: 'دل' })).error).toBe('call_ended')
  expect(JSON.parse(await tools.get_daily_poem()).error).toBe('call_ended')
  expect(todayPoem).not.toHaveBeenCalled()
  expect(onResults).not.toHaveBeenCalled()
})
