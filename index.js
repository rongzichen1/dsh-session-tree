// Host half of dsh-session-tree.
//
// Keeps a small durable graph of "this session continued from that one",
// merges it with lineage the Host already knows (fork parents), and serves
// the result to two callers:
//   - the browser half at /session-tree/{data,apply}
//   - the `conversation_tree` tool, so the agent can group sessions after
//     reading what they were about.
//
// The graph lives in $DSH_HOME/session-tree/graph.json — plugin data, not
// profile configuration, so the user's cordis.patch.yml is never rewritten.
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

export const name = 'session-tree'
export const inject = ['webServer']

const ROUTE = '/session-tree'
const GRAPH_VERSION = 1
const MAX_TREE_DEPTH = 64
const MAX_TITLE = 120
const MAX_NOTE = 600
const MAX_PREVIEW = 240
const PREVIEW_LIMIT = 40
const LIST_LIMIT = 30
const TREE_SINGLES = 15
const BODY_LIMIT = 256 * 1024
const REFS_VERSION = 2
const REFS_FILE = 'refs.json'
const REFS_SCAN_LIMIT = 4
const REFS_MIN_WEIGHT = 2
const REFS_LOOKUP_WEIGHT = 3
const REFS_MAX_TARGETS = 4
const REFS_MAX_TEXT = 20000
const RELATED_DEFAULT_LIMIT = 15
const RELATED_MAX_LIMIT = 40
const RELATED_NEAR_MS = 3 * 24 * 60 * 60 * 1000
const RELATED_MIN_SCORE = 3
const SEARCH_DEFAULT_LIMIT = 15
const SEARCH_MAX_LIMIT = 50
const SEARCH_MAX_KEYWORDS = 8
const SEARCH_MAX_TERM = 80
const SEARCH_SNIPPET_CHARS = 180
const SEARCH_LOAD_CONCURRENCY = 4
const SEARCH_FIELDS = ['title', 'question', 'answer']
const SEARCH_FIELD_LABELS = { title: '标题', question: '提问', answer: '回答' }

// ---------------------------------------------------------------- helpers

function homeRoot(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'session-tree')
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

function nowIso() {
  return new Date().toISOString()
}

function deadline(ms) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  if (typeof timer.unref === 'function') timer.unref()
  return { signal: controller.signal, cancel: () => clearTimeout(timer) }
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

function cleanPreview(value) {
  return String(value ?? '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
    .replace(/\uFEFF/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// The harness appends synthetic user rows (runtime-context snapshots, time
// samples, policy notices). They say nothing about what the session was about,
// so previews and reads skip them.
const SYNTHETIC_HEAD = [
  'Current runtime context',
  'Time sampled while preparing turn',
  'The following information describes your current session',
  'This snapshot supersedes',
  'The approval policy changed',
  'The user changed the approval policy',
]

function isSyntheticUserText(text) {
  if (text === '') return true
  const head = text.slice(0, 90)
  if (SYNTHETIC_HEAD.some((prefix) => head.startsWith(prefix))) return true
  if (/approval policy (changed|from)/i.test(head)) return true
  return head.includes('runtime context') || (text.includes('DSH file policy') && text.includes('Approval policy'))
}

function shortId(id) {
  return String(id ?? '').replace(/^session-/, '').slice(0, 8)
}

function stamp(ts) {
  const value = Number(ts)
  if (!Number.isFinite(value) || value <= 0) return '--'
  const date = new Date(value)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// ------------------------------------------------------------------ graph

function emptyGraph() {
  return { version: GRAPH_VERSION, nodes: {}, groupTitles: {}, updatedAt: null }
}

function normalizeGraph(input) {
  const graph = emptyGraph()
  if (!input || typeof input !== 'object') return graph
  const nodes = input.nodes && typeof input.nodes === 'object' ? input.nodes : {}
  for (const [id, value] of Object.entries(nodes)) {
    if (!value || typeof value !== 'object') continue
    const parent = typeof value.parent === 'string' && value.parent !== '' ? value.parent : null
    if (parent === null || parent === id) continue
    graph.nodes[id] = { parent, note: cleanText(value.note, MAX_NOTE) }
  }
  const titles = input.groupTitles && typeof input.groupTitles === 'object' ? input.groupTitles : {}
  for (const [id, value] of Object.entries(titles)) {
    const title = cleanText(value, MAX_TITLE)
    if (title !== '') graph.groupTitles[id] = title
  }
  if (typeof input.updatedAt === 'string') graph.updatedAt = input.updatedAt
  return graph
}

async function readGraph(root, log) {
  const file = join(root, 'graph.json')
  let text
  try {
    text = await fsp.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code !== 'ENOENT') throw error
    return emptyGraph()
  }
  try {
    return normalizeGraph(JSON.parse(text))
  } catch (error) {
    // A corrupt file must not take the panel down: move it aside once, then
    // start clean. The user keeps the damaged bytes for inspection.
    const backup = `${file}.corrupt-${Date.now()}`
    await fsp.rename(file, backup).catch(() => {})
    log?.warn?.(`[session-tree] graph.json unreadable, moved to ${backup}: ${String(error)}`)
    return emptyGraph()
  }
}

let writeChain = Promise.resolve()

function enqueueWrite(task) {
  const next = writeChain.then(task, task)
  writeChain = next.then(() => undefined, () => undefined)
  return next
}

function writeGraph(root, graph) {
  const file = join(root, 'graph.json')
  const body = `${JSON.stringify({ ...graph, version: GRAPH_VERSION, updatedAt: nowIso() }, null, 2)}\n`
  return enqueueWrite(async () => {
    await fsp.mkdir(root, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    await fsp.writeFile(tmp, body, 'utf8')
    await fsp.rename(tmp, file)
  })
}

// --------------------------------------------------------------- sessions

// Reading titles is the one expensive step (~5s for ~280 sessions: each title
// folds a corpus observation). Two caches keep the drawer responsive: the
// session list in memory for half an hour, and titles on disk so a restart or a
// remount opens instantly and refreshes in the background.
const SESSION_CACHE_MS = 30 * 60 * 1000
const sessionCache = { at: 0, value: null }
const TITLE_TTL_MS = 10 * 60 * 1000
let titleMap = null
let titleAt = 0
let titleLoaded = false
let titleRefresh = null

async function loadTitles(deps) {
  if (titleLoaded) return
  titleLoaded = true
  titleMap = new Map()
  try {
    const text = await fsp.readFile(join(deps.root, 'titles.json'), 'utf8')
    const parsed = JSON.parse(text)
    for (const [id, value] of Object.entries(parsed?.items ?? {})) {
      const title = typeof value?.title === 'string' ? value.title.trim() : ''
      if (title !== '') titleMap.set(String(id), { text: title, updatedAt: Number(value?.updatedAt ?? 0) })
    }
    titleAt = Number(parsed?.at ?? 0)
  } catch (error) {
    if (error?.code !== 'ENOENT') deps.log?.warn?.(`[session-tree] titles.json unreadable: ${String(error)}`)
    titleAt = 0
  }
}

async function saveTitles(deps) {
  const items = {}
  for (const [id, value] of titleMap) items[id] = { title: value.text, updatedAt: value.updatedAt }
  const body = `${JSON.stringify({ version: 1, at: titleAt, items })}\n`
  try {
    await fsp.mkdir(deps.root, { recursive: true })
    await fsp.writeFile(join(deps.root, 'titles.json'), body, 'utf8')
  } catch (error) {
    deps.log?.warn?.(`[session-tree] titles.json write failed: ${String(error)}`)
  }
  // Titles changed: let the next request rebuild its payload from them.
  sessionCache.at = 0
}

function readTitles(deps, ids) {
  if (titleRefresh !== null) return titleRefresh.run
  const run = (async () => {
    const query = deps.ctx.get('sessionQuery')
    if (!query || typeof query.readTitleSnapshots !== 'function' || ids.length === 0) return
    const slot = deadline(30000)
    try {
      const results = await query.readTitleSnapshots(ids, slot.signal)
      for (const result of results ?? []) {
        if (result?.status !== 'fulfilled') continue
        const title = result.value?.title
        const text = typeof title?.title === 'string' ? title.title.trim() : ''
        if (text === '') continue
        titleMap.set(String(result.sessionId), { text, updatedAt: Number(title.updatedAt ?? 0) })
      }
      titleAt = Date.now()
      await saveTitles(deps)
    } catch (error) {
      deps.log?.warn?.(`[session-tree] titles unavailable: ${String(error)}`)
    } finally {
      slot.cancel()
    }
  })()
  const entry = { run, ids: new Set(ids) }
  titleRefresh = entry
  const clear = () => { if (titleRefresh === entry) titleRefresh = null }
  run.then(clear, clear)
  return run
}

async function collectSessions(deps, options = {}) {
  const fresh = options.fresh === true
  if (!fresh && sessionCache.value !== null && Date.now() - sessionCache.at < SESSION_CACHE_MS) {
    return sessionCache.value
  }

  const timings = { agents: 0, records: 0, titles: 0 }
  const query = deps.ctx.get('sessionQuery')
  if (!query || typeof query.listSessions !== 'function') {
    return { available: false, sessions: [], timings }
  }

  let mark = Date.now()
  const summaries = new Map()
  let summariesLoaded = false
  const controller = deps.ctx.get('sessionController')
  if (controller && typeof controller.list === 'function') {
    const slot = deadline(20000)
    try {
      const value = await controller.list({}, slot.signal)
      for (const item of value?.items ?? []) {
        const id = String(item?.sessionId ?? '')
        if (id !== '') summaries.set(id, item)
      }
      summariesLoaded = true
    } catch (error) {
      deps.log?.warn?.(`[session-tree] session list unavailable: ${String(error)}`)
    } finally {
      slot.cancel()
    }
  }
  timings.agents = Date.now() - mark
  mark = Date.now()

  const rows = []
  for (const record of (await query.listSessions()) ?? []) {
    const header = record?.header
    if (!header || typeof header.id !== 'string' || header.id === '') continue
    if (header.origin === 'subagent') continue
    const summary = summaries.get(header.id)
    if (summary && summary.blank === true) continue
    rows.push({ header, summary })
  }
  rows.sort((a, b) => Number(b.header.createdAt ?? 0) - Number(a.header.createdAt ?? 0))
  timings.records = Date.now() - mark
  mark = Date.now()

  await loadTitles(deps)
  const ids = rows.map((row) => row.header.id)
  const stale = titleAt === 0 || Date.now() - titleAt > TITLE_TTL_MS
  const missing = ids.some((id) => !titleMap.has(id))
  if (titleAt === 0 || (fresh && options.refreshTitles !== false)) {
    // First run in this process with nothing on disk, or an explicit refresh:
    // wait for real titles once. Every other request reads the cache.
    await readTitles(deps, ids)
  } else if (stale || missing) {
    readTitles(deps, ids).catch(() => undefined)
  }
  timings.titles = Date.now() - mark

  const sessions = rows.map(({ header, summary }) => {
    const title = titleMap?.get(header.id)
    const cwd = typeof header.cwd === 'string' ? header.cwd : ''
    return {
      id: header.id,
      title: title?.text ?? '',
      cwd,
      cwdLabel: cwd === '' ? '' : (cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''),
      createdAt: Number(header.createdAt ?? 0),
      updatedAt: Number(summary?.updatedAt ?? title?.updatedAt ?? header.createdAt ?? 0),
      running: summary?.running === true,
      forceReload: !summariesLoaded || summary === undefined,
      isSeeded: header.isSeeded === true,
      forkParent: typeof header.parentSession === 'string' ? header.parentSession : '',
    }
  })
  const value = { available: true, sessions, timings }
  sessionCache.value = value
  sessionCache.at = Date.now()
  return value
}

async function attachPreviews(ctx, sessions, limit) {
  const query = ctx.get('sessionQuery')
  if (!query || typeof query.readSession !== 'function') return sessions
  for (const session of sessions.slice(0, limit)) {
    try {
      const snapshot = await query.readSession(session.id)
      let preview = ''
      for (const event of snapshot?.events ?? []) {
        if (event?.type !== 'user/message') continue
        const text = cleanPreview(textOf(event.data?.content))
        if (isSyntheticUserText(text)) continue
        preview = text.slice(0, MAX_PREVIEW)
        break
      }
      session.preview = preview
    } catch (error) {
      session.preview = ''
    }
  }
  return sessions
}

// --------------------------------------------------------------- search

// Extracted dialogue text stays in memory only. A session's updatedAt is the
// cache key; changing sessions are re-read, removed sessions are dropped.
const searchCache = new Map()
const searchLoads = new Map()

function normalizeSearchText(value) {
  return String(value ?? '')
    .replace(/\uFEFF/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseSearchTerms(input) {
  if (!Array.isArray(input) && typeof input !== 'string') {
    throw new Error('请输入字符串关键词；多个关键词用空格分隔。')
  }
  const fromArray = Array.isArray(input)
  const rawItems = fromArray ? input : [input]
  const terms = []
  const seen = new Set()
  for (const raw of rawItems) {
    if (typeof raw !== 'string') {
      if (raw === undefined || raw === null) continue
      throw new Error('关键词必须是文本。')
    }
    const pieces = fromArray ? [raw] : raw.split(/\s+/u)
    for (const piece of pieces) {
      const term = normalizeSearchText(piece)
      if (term === '') continue
      if (Array.from(term).length > SEARCH_MAX_TERM) {
        throw new Error(`单个关键词太长了（最多 ${SEARCH_MAX_TERM} 个字符）。`)
      }
      const key = term.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      terms.push(term)
    }
  }
  if (terms.length === 0) {
    throw new Error('请输入至少一个关键词；多个关键词用空格分隔，必须全部命中。')
  }
  if (terms.length > SEARCH_MAX_KEYWORDS) {
    throw new Error(`关键词太多了：一次最多 ${SEARCH_MAX_KEYWORDS} 个。`)
  }
  return terms
}

function parseSearchFields(input) {
  if (input === undefined || input === null) return [...SEARCH_FIELDS]
  const rawItems = Array.isArray(input) ? input : String(input).split(/[,\s]+/u)
  const fields = []
  for (const raw of rawItems) {
    if (typeof raw !== 'string') {
      throw new Error('搜索范围必须是 title（标题）、question（提问）、answer（回答）之一。')
    }
    const key = raw.trim().toLowerCase()
    if (key === '') continue
    if (!SEARCH_FIELDS.includes(key)) {
      throw new Error(`不认识的搜索范围「${raw}」：只能选 title（标题）、question（提问）、answer（回答）。`)
    }
    if (!fields.includes(key)) fields.push(key)
  }
  if (fields.length === 0) {
    throw new Error('至少选择一个搜索范围：title（标题）、question（提问）、answer（回答）。')
  }
  return SEARCH_FIELDS.filter((field) => fields.includes(field))
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function countSearchMatches(text, pattern) {
  pattern.lastIndex = 0
  let count = 0
  let match
  while ((match = pattern.exec(text)) !== null) {
    count++
    if (match[0].length === 0) pattern.lastIndex++
  }
  return count
}

function firstSearchMatch(text, patterns) {
  let first = -1
  for (const pattern of patterns) {
    pattern.lastIndex = 0
    const match = pattern.exec(text)
    if (match && (first < 0 || match.index < first)) first = match.index
  }
  return first
}

function searchSnippet(text, patterns) {
  const matchAt = firstSearchMatch(text, patterns)
  if (matchAt < 0) return text.slice(0, SEARCH_SNIPPET_CHARS)
  let start = Math.max(0, matchAt - 60)
  let end = Math.min(text.length, start + SEARCH_SNIPPET_CHARS)
  if (end - start < SEARCH_SNIPPET_CHARS) start = Math.max(0, end - SEARCH_SNIPPET_CHARS)
  if (start > 0 && text.charCodeAt(start) >= 0xDC00 && text.charCodeAt(start) <= 0xDFFF) start--
  if (end < text.length && text.charCodeAt(end - 1) >= 0xD800 && text.charCodeAt(end - 1) <= 0xDBFF) end++
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

async function refreshSearchSessions(deps, includeTitle = false) {
  const collected = await collectSessions(deps, { fresh: true, refreshTitles: false })
  if (!collected.available || !includeTitle) return collected
  let sessions = collected.sessions
  const stale = titleAt === 0 || Date.now() - titleAt > TITLE_TTL_MS
  const missing = sessions.some((session) => !titleMap?.has(session.id))
  const ids = sessions.map((session) => session.id)
  const activeRefresh = titleRefresh
  if (stale || missing) {
    try {
      if (activeRefresh !== null) {
        await activeRefresh.run
        const uncovered = ids.filter((id) => !activeRefresh.ids.has(id) && !titleMap?.has(id))
        if (uncovered.length > 0) await readTitles(deps, uncovered)
      } else {
        await readTitles(deps, ids)
      }
    } catch (error) {
      deps.log?.warn?.(`[session-tree] search title refresh failed: ${String(error)}`)
    }
  }
  if (titleMap) {
    sessions = sessions.map((session) => ({
      ...session,
      title: titleMap.get(session.id)?.text ?? session.title,
    }))
  }
  return { ...collected, sessions }
}

async function readSearchEntry(deps, session) {
  const query = deps.ctx.get('sessionQuery')
  if (!query || typeof query.readSession !== 'function') throw new Error('readSession 不可用')
  const forceReload = session.forceReload === true
  const cached = forceReload ? undefined : searchCache.get(session.id)
  if (cached && cached.updatedAt === session.updatedAt) return cached
  const pending = searchLoads.get(session.id)
  if (pending && pending.updatedAt === session.updatedAt) return pending.promise
  const load = (async () => {
    const snapshot = await query.readSession(session.id)
    const messages = []
    for (const event of snapshot?.events ?? []) {
      const view = referenceView(event)
      if (view?.kind === 'user') {
        const text = cleanPreview(view.text)
        if (text === '' || isSyntheticUserText(text)) continue
        messages.push({ role: 'user', text })
      } else if (view?.kind === 'assistant') {
        const text = normalizeSearchText(view.text)
        if (text !== '') messages.push({ role: 'assistant', text })
      }
    }
    const entry = { updatedAt: session.updatedAt, messages }
    const current = searchCache.get(session.id)
    if (!current || current.updatedAt <= session.updatedAt) searchCache.set(session.id, entry)
    return entry
  })()
  searchLoads.set(session.id, { updatedAt: session.updatedAt, promise: load })
  try {
    return await load
  } finally {
    if (searchLoads.get(session.id)?.promise === load) searchLoads.delete(session.id)
  }
}

async function loadSearchEntries(deps, sessions) {
  const queue = [...sessions]
  const loaded = []
  let failed = 0
  const worker = async () => {
    while (queue.length > 0) {
      const session = queue.shift()
      try {
        loaded.push({ session, entry: await readSearchEntry(deps, session) })
      } catch (error) {
        failed++
        deps.log?.warn?.(`[session-tree] search read failed for ${shortId(session.id)}: ${String(error)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(SEARCH_LOAD_CONCURRENCY, queue.length) }, () => worker()))
  return { loaded, failed }
}

function scoreSearchSession(session, entry, terms, patterns, fields) {
  const termHits = terms.map(() => 0)
  const fieldHits = { title: 0, question: 0, answer: 0 }
  let best = null
  let total = 0
  const consider = (text, field, priority) => {
    const counts = patterns.map((pattern) => countSearchMatches(text, pattern))
    const sum = counts.reduce((left, right) => left + right, 0)
    if (sum === 0) return
    for (let index = 0; index < counts.length; index++) termHits[index] += counts[index]
    fieldHits[field] += sum
    total += sum
    const distinct = counts.filter((count) => count > 0).length
    if (best === null || distinct > best.distinct ||
      (distinct === best.distinct && sum > best.sum) ||
      (distinct === best.distinct && sum === best.sum && priority > best.priority)) {
      best = { text, field, distinct, sum, priority }
    }
  }
  if (fields.includes('title')) {
    const titleText = normalizeSearchText(session.title)
    if (titleText !== '') consider(titleText, 'title', 0)
  }
  for (const message of entry.messages) {
    if (message.role === 'user' && fields.includes('question')) consider(message.text, 'question', 2)
    else if (message.role === 'assistant' && fields.includes('answer')) consider(message.text, 'answer', 1)
  }
  if (termHits.some((count) => count === 0) || best === null) return null
  return {
    id: session.id,
    title: session.title || '',
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    cwd: session.cwd,
    cwdLabel: session.cwdLabel || '',
    running: session.running === true,
    hits: total,
    fieldHits,
    termHits,
    snippet: searchSnippet(best.text, patterns),
    snippetField: best.field,
  }
}

async function searchConversations(deps, options = {}) {
  const terms = parseSearchTerms(options.input)
  const fields = parseSearchFields(options.fields)
  const query = deps.ctx.get('sessionQuery')
  if (!query || typeof query.readSession !== 'function') {
    throw new Error('读不到会话内容（sessionQuery 不可用）。')
  }
  const collected = await refreshSearchSessions(deps, fields.includes('title'))
  if (!collected.available) throw new Error('读不到会话列表（sessionQuery 不可用）。')
  const sessions = collected.sessions
  const wanted = new Set(sessions.map((session) => session.id))
  for (const id of searchCache.keys()) if (!wanted.has(id)) searchCache.delete(id)
  const patterns = terms.map((term) => new RegExp(escapeRegExp(term), 'giu'))
  const titleOnly = fields.length === 1 && fields[0] === 'title'
  let loaded
  let failed = 0
  if (titleOnly) {
    loaded = sessions.map((session) => ({ session, entry: { updatedAt: session.updatedAt, messages: [] } }))
  } else {
    ({ loaded, failed } = await loadSearchEntries(deps, sessions))
  }
  const results = []
  for (const { session, entry } of loaded) {
    const hit = scoreSearchSession(session, entry, terms, patterns, fields)
    if (hit !== null) results.push(hit)
  }
  results.sort((left, right) => right.hits - left.hits || right.updatedAt - left.updatedAt)
  const rawLimit = Number(options.limit)
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.max(Math.floor(rawLimit), 1), SEARCH_MAX_LIMIT)
    : SEARCH_DEFAULT_LIMIT
  return {
    keywords: terms,
    fields,
    total: results.length,
    results: results.slice(0, limit),
    scanned: sessions.length,
    failed,
  }
}

function resolveSessionId(input, sessions) {
  const value = String(input ?? '').trim()
  if (value === '') return null
  if (sessions.some((session) => session.id === value)) return value
  const bare = value.replace(/^session-/, '')
  const matches = sessions.filter((session) => session.id.replace(/^session-/, '').startsWith(bare))
  if (matches.length === 1) return matches[0].id
  if (matches.length === 0) return null
  throw new Error(`前缀「${value}」匹配到 ${matches.length} 个会话，请写长一点`)
}

// ------------------------------------------------------------ tree shaping

function resolveEdges(sessions, graph) {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const parent = new Map()
  const manual = new Set()
  for (const session of sessions) {
    const record = graph.nodes[session.id]
    if (record && record.parent && record.parent !== session.id && byId.has(record.parent)) {
      parent.set(session.id, record.parent)
      manual.add(session.id)
      continue
    }
    if (session.forkParent && session.forkParent !== session.id && byId.has(session.forkParent)) {
      parent.set(session.id, session.forkParent)
    }
  }
  // Break cycles defensively: a corrupt or hand-edited file must not hang.
  for (const id of [...parent.keys()]) {
    let cursor = parent.get(id)
    let steps = 0
    while (cursor !== undefined && steps <= MAX_TREE_DEPTH + 1) {
      if (cursor === id) {
        parent.delete(id)
        manual.delete(id)
        break
      }
      cursor = parent.get(cursor)
      steps += 1
    }
  }
  return { byId, parent, manual }
}

function rootOf(parentMap, id) {
  let cursor = id
  let steps = 0
  while (parentMap.has(cursor) && steps <= MAX_TREE_DEPTH + 1) {
    cursor = parentMap.get(cursor)
    steps += 1
  }
  return cursor
}

function wouldCycle(parentMap, child, parent) {
  let cursor = parent
  let steps = 0
  while (cursor !== undefined && steps <= MAX_TREE_DEPTH + 1) {
    if (cursor === child) return true
    cursor = parentMap.get(cursor)
    steps += 1
  }
  return false
}

function buildTree(sessions, graph) {
  const { byId, parent, manual } = resolveEdges(sessions, graph)
  const children = new Map()
  for (const [id, parentId] of parent) {
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId).push(id)
  }
  for (const list of children.values()) {
    list.sort((a, b) => Number(byId.get(a)?.createdAt ?? 0) - Number(byId.get(b)?.createdAt ?? 0))
  }

  let newest = 0
  const makeNode = (id, depth) => {
    const session = byId.get(id)
    if (!session) return null
    const record = graph.nodes[id]
    const childIds = depth >= MAX_TREE_DEPTH ? [] : (children.get(id) ?? [])
    const node = {
      id: session.id,
      title: session.title === '' ? '' : session.title,
      cwd: session.cwd,
      cwdLabel: session.cwdLabel,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      running: session.running,
      forkParent: session.forkParent,
      parent: parent.get(id) ?? null,
      manual: manual.has(id),
      note: manual.has(id) ? (record?.note ?? '') : '',
      depth,
      children: [],
    }
    newest = Math.max(newest, node.updatedAt)
    for (const childId of childIds) {
      const child = makeNode(childId, depth + 1)
      if (child) node.children.push(child)
    }
    return node
  }

  const roots = sessions
    .filter((session) => !parent.has(session.id))
    .sort((a, b) => b.updatedAt - a.updatedAt)

  const groups = []
  const singles = []
  for (const root of roots) {
    const node = makeNode(root.id, 0)
    if (!node) continue
    if (node.children.length === 0) {
      singles.push(node)
      continue
    }
    let size = 0
    let latest = 0
    const walk = (item) => {
      size += 1
      latest = Math.max(latest, item.updatedAt)
      for (const child of item.children) walk(child)
    }
    walk(node)
    groups.push({
      rootId: root.id,
      title: graph.groupTitles[root.id] ?? '',
      root: node,
      size,
      updatedAt: latest,
    })
  }
  groups.sort((a, b) => b.updatedAt - a.updatedAt)

  return { groups, singles, newest }
}

function assembleFrom(sessions, graph, refs = new Map()) {
  const tree = attachRefs(buildTree(sessions, graph), refs)
  const linked = tree.groups.reduce((total, group) => total + group.size, 0)
  const byId = new Map(sessions.map((session) => [session.id, session]))
  return {
    ok: true,
    available: true,
    groups: tree.groups,
    singles: tree.singles,
    stats: { sessions: sessions.length, groups: tree.groups.length, linked },
    suggestions: collectSuggestions(tree, refs, byId),
    updatedAt: graph.updatedAt,
    now: Date.now(),
  }
}

async function assemble(deps, options = {}) {
  const collected = await collectSessions(deps, { fresh: options.fresh === true })
  if (!collected.available) {
    return { ok: true, available: false, groups: [], singles: [], suggestions: [], stats: { sessions: 0, groups: 0, linked: 0 } }
  }
  const graph = await readGraph(deps.root, deps.log)
  const refs = await loadRefs(deps)
  const payload = assembleFrom(collected.sessions, graph, refs)
  if (options.debug === true) payload.timings = collected.timings
  void scanRefs(deps, collected.sessions, options.scanLimit).catch(() => undefined)
  return payload
}

// ------------------------------------------------------------ references
//
// Sessions point at each other in plain text (a dummy example: 会话「示例标题」（session-01234567）
// or a quoted title). Those mentions are a weighted hint, not an edge: a user
// mention counts 3, the agent's own mention 1. The scanner never writes the
// graph — it only feeds suggestions the user accepts.

const REF_ID_RX = /session-([0-9a-f]{8})/g
const REF_QUOTE_RX = /「([^」]{4,80})」/g
const refsCache = { loaded: false, scanning: false, sessions: new Map() }

function refsPath(root) {
  return join(root, REFS_FILE)
}

async function loadRefs(deps) {
  if (refsCache.loaded) return refsCache.sessions
  refsCache.loaded = true
  refsCache.sessions = new Map()
  try {
    const parsed = JSON.parse(await fsp.readFile(refsPath(deps.root), 'utf8'))
    if (parsed?.version === REFS_VERSION && parsed.sessions && typeof parsed.sessions === 'object') {
      for (const [id, record] of Object.entries(parsed.sessions)) {
        if (!Array.isArray(record?.edges)) continue
        refsCache.sessions.set(id, {
          updatedAt: Number(record.updatedAt ?? 0),
          at: Number(record.at ?? 0),
          edges: record.edges
            .filter((edge) => typeof edge?.to === 'string' && Number.isFinite(Number(edge?.w)))
            .map((edge) => ({
              to: edge.to,
              w: Number(edge.w),
              kind: edge.kind === 'both' || edge.kind === 'lookup' ? edge.kind : 'mention',
            })),
        })
      }
    }
  } catch {
    // first run: no cache yet
  }
  return refsCache.sessions
}

async function saveRefs(deps) {
  const payload = {
    version: REFS_VERSION,
    at: Date.now(),
    sessions: Object.fromEntries(refsCache.sessions),
  }
  const path = refsPath(deps.root)
  await fsp.mkdir(deps.root, { recursive: true })
  const tmp = `${path}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(payload), 'utf8')
  await fsp.rename(tmp, path)
}

function referenceView(event) {
  const type = event?.type
  if (type === 'user/message' || type === 'assistant/message') {
    const content = event.data?.message?.content ?? event.data?.content
    return { kind: type === 'user/message' ? 'user' : 'assistant', text: textOf(content) }
  }
  // a tool call that names another session is a deliberate lookup ("在 X 里查了 Y"),
  // worth less than a sentence the user wrote, and never worth quoting a result.
  if (type === 'tool/call') {
    return { kind: 'tool', text: JSON.stringify(event.data ?? {}) }
  }
  return null
}

function referenceKinds(user, tool) {
  if (user > 0 && tool > 0) return 'both'
  return user > 0 ? 'mention' : 'lookup'
}

async function scanRefs(deps, sessions, limit = REFS_SCAN_LIMIT) {
  if (refsCache.scanning) return 0
  const query = deps.ctx.get('sessionQuery')
  if (!query || typeof query.readSession !== 'function') return 0
  refsCache.scanning = true
  try {
    const refs = await loadRefs(deps)
    const byShort = new Map()
    const titleToId = new Map()
    for (const session of sessions) {
      byShort.set(shortId(session.id), session.id)
      const title = String(session.title ?? '').trim()
      if (title.length >= 4 && !titleToId.has(title)) titleToId.set(title, session.id)
    }
    const now = Date.now()
    const pending = sessions
      .filter((session) => {
        const record = refs.get(session.id)
        if (!record) return true
        if (Number(session.updatedAt) <= record.updatedAt) return false
        // a running session keeps moving its updatedAt; rescan it at most once per TTL
        return !session.running || now - record.at > TITLE_TTL_MS
      })
      .sort((a, b) => Number(a.updatedAt) - Number(b.updatedAt))
      .slice(0, Math.max(1, limit))
    if (pending.length === 0) return 0

    let scanned = 0
    for (const session of pending) {
      const edges = new Map()
      const add = (target, user, tool) => {
        const current = edges.get(target) ?? { user: 0, tool: 0 }
        current.user += user
        current.tool += tool
        edges.set(target, current)
      }
      try {
        const snapshot = await query.readSession(session.id)
        for (const event of snapshot?.events ?? []) {
          const view = referenceView(event)
          if (!view || view.text === '' || view.text.length > REFS_MAX_TEXT) continue
          const ids = new Map()
          REF_ID_RX.lastIndex = 0
          for (let match = REF_ID_RX.exec(view.text); match !== null; match = REF_ID_RX.exec(view.text)) {
            const target = byShort.get(match[1])
            if (target && target !== session.id) ids.set(target, (ids.get(target) ?? 0) + 1)
          }
          REF_QUOTE_RX.lastIndex = 0
          for (let match = REF_QUOTE_RX.exec(view.text); match !== null; match = REF_QUOTE_RX.exec(view.text)) {
            const target = titleToId.get(match[1].trim())
            if (target && target !== session.id) ids.set(target, (ids.get(target) ?? 0) + 1)
          }
          if (ids.size === 0) continue
          // a message or call that names many sessions is a listing, not a reference
          if (ids.size > (view.kind === 'tool' ? 3 : REFS_MAX_TARGETS)) continue
          for (const target of ids.keys()) {
            if (view.kind === 'tool') add(target, 0, 1)
            else if (view.kind === 'user') add(target, 3, 0)
            else add(target, 1, 0)
          }
        }
        scanned += 1
      } catch (error) {
        deps.log?.debug?.(`[session-tree] cannot read ${session.id} for refs: ${String(error)}`)
      }
      refs.set(session.id, {
        updatedAt: Number(session.updatedAt),
        at: now,
        edges: [...edges.entries()]
          .map(([to, kinds]) => ({
            to,
            w: Math.min(kinds.user + kinds.tool, 12),
            kind: referenceKinds(kinds.user, kinds.tool),
          }))
          .sort((a, b) => b.w - a.w)
          .slice(0, 8),
      })
    }
    if (scanned > 0) {
      await saveRefs(deps).catch((error) => {
        deps.log?.warn?.(`[session-tree] cannot save refs: ${String(error)}`)
      })
    }
    return scanned
  } finally {
    refsCache.scanning = false
  }
}

function attachRefs(tree, refs) {
  const applyTo = (node) => {
    const edges = refs.get(node.id)?.edges ?? []
    if (edges.length > 0) node.refs = edges.slice(0, 3)
    for (const child of node.children) applyTo(child)
  }
  for (const group of tree.groups) applyTo(group.root)
  for (const node of tree.singles) applyTo(node)
  return tree
}

function collectSuggestions(tree, refs, byId, limit = 8) {
  const groupOf = new Map()
  for (const group of tree.groups) {
    const walk = (node) => {
      groupOf.set(node.id, group.rootId)
      for (const child of node.children) walk(child)
    }
    walk(group.root)
  }
  const seen = new Set()
  const out = []
  for (const [from, record] of refs) {
    const fromSession = byId.get(from)
    if (!fromSession) continue
    for (const edge of record.edges) {
      const kind = edge.kind === 'lookup' || edge.kind === 'both' ? edge.kind : 'mention'
      // a lookup needs repetition to be worth a look; one sentence by the user does not
      if (edge.w < (kind === 'lookup' ? REFS_LOOKUP_WEIGHT : REFS_MIN_WEIGHT)) continue
      const toSession = byId.get(edge.to)
      if (!toSession) continue
      // the later session is the follow-up, so it becomes the child
      if (fromSession.createdAt < toSession.createdAt) continue
      const fromGroup = groupOf.get(from) ?? null
      const toGroup = groupOf.get(edge.to) ?? null
      if (fromGroup !== null && fromGroup === toGroup) continue
      const key = from < edge.to ? `${from}|${edge.to}` : `${edge.to}|${from}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ from, fromTitle: fromSession.title, to: edge.to, toTitle: toSession.title, w: edge.w, kind })
    }
  }
  out.sort((a, b) => b.w - a.w)
  return out.slice(0, limit)
}

// ------------------------------------------------------- related candidates
//
// `related` is intentionally wider than the drawer's suggestions: the drawer
// keeps the conservative view (already-linked groups plus strong mentions),
// while "what else is about this session" may also include a shared title word,
// a nearby date in the same workspace, or two sessions that cite the same third
// session. A weak candidate is cheap to check; a missing one is not. The graph
// itself is never written here.

function titleTokens(text) {
  const tokens = new Set()
  const lower = String(text ?? '').toLowerCase()
  for (const match of lower.match(/[a-z0-9][a-z0-9_+#.-]*/g) ?? []) {
    if (match.length >= 3) tokens.add(match)
  }
  const han = lower.replace(/[^\u4e00-\u9fff]+/g, ' ')
  for (const chunk of han.split(/\s+/)) {
    if (chunk.length < 2) continue
    for (let index = 0; index + 1 < chunk.length; index += 1) tokens.add(chunk.slice(index, index + 2))
  }
  return tokens
}

function titleDocumentFreq(sessions) {
  const df = new Map()
  for (const session of sessions) {
    for (const token of titleTokens(session.title)) df.set(token, (df.get(token) ?? 0) + 1)
  }
  return df
}

const TITLE_WORD_STOP = new Set('的了与和及或在是有这那我你他她它们就都也还很把被让给对从到个一二三四五六七八九十怎什么为何如否可以会能要不没说看用做上下中内外前后'.split(''))

function titleOverlap(left, right, df, total) {
  let common = 0
  let weight = 0
  const words = []
  for (const token of left) {
    if (!right.has(token)) continue
    const freq = df.get(token) ?? 1
    // a token that appears in a large share of all titles says nothing about this pair
    if (freq > Math.max(8, total * 0.06)) continue
    common += 1
    weight += Math.log(1 + total / freq)
    // show only readable bigrams; the score still counts every shared token
    if (words.length < 6 && ![...token].some((char) => TITLE_WORD_STOP.has(char))) words.push(token)
  }
  return { common, weight, words }
}

function groupRootIndex(tree) {
  const index = new Map()
  const mark = (node, rootId) => {
    index.set(node.id, rootId)
    for (const child of node.children) mark(child, rootId)
  }
  for (const group of tree.groups) mark(group.root, group.rootId)
  return index
}

function collectRelatedCandidates(sessions, tree, refs, targetId, limit) {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const target = byId.get(targetId)
  if (!target) return []
  const groupOf = groupRootIndex(tree)
  const df = titleDocumentFreq(sessions)
  const total = Math.max(2, sessions.length)
  const targetTokens = titleTokens(target.title)
  const refMaps = new Map()
  for (const [from, record] of refs) {
    const map = new Map()
    for (const edge of record.edges ?? []) map.set(edge.to, edge)
    refMaps.set(from, map)
  }
  const targetRefs = refMaps.get(targetId) ?? new Map()
  const targetGroup = groupOf.get(targetId) ?? null
  const out = []

  for (const candidate of sessions) {
    if (candidate.id === targetId) continue
    const reasons = []
    let score = 0
    const outgoing = targetRefs.get(candidate.id)
    const incoming = refMaps.get(candidate.id)?.get(targetId)

    if (outgoing) {
      score += 3 + Math.min(outgoing.w, 12)
      reasons.push(outgoing.kind === 'lookup' ? `本会话查过它 ${outgoing.w} 次` : `本会话提到它 ${outgoing.w} 分`)
    }
    if (incoming) {
      score += 2.5 + Math.min(incoming.w, 12)
      reasons.push(incoming.kind === 'lookup' ? `它里查过本会话 ${incoming.w} 次` : `它提到本会话 ${incoming.w} 分`)
    }
    if (outgoing && incoming) score += 4

    const sameGroup = targetGroup !== null && groupOf.get(candidate.id) === targetGroup
    if (sameGroup) {
      score += 22
      reasons.push('已在同一组')
    }
    if (target.forkParent === candidate.id) {
      score += 18
      reasons.push('本会话从它派生')
    } else if (candidate.forkParent === targetId) {
      score += 18
      reasons.push('它从本会话派生')
    }

    if (target.title !== '' && candidate.title !== '') {
      const overlap = titleOverlap(targetTokens, titleTokens(candidate.title), df, total)
      if ((overlap.common >= 2 && overlap.weight >= 2.5) || (overlap.common >= 1 && overlap.weight >= 4.5)) {
        score += Math.min(18, overlap.weight * 1.4)
        reasons.push(overlap.words.length > 0 ? `标题相近（${overlap.words.join('、')}）` : '标题用词重合')
      }
    }

    const gap = Math.abs(Number(target.updatedAt) - Number(candidate.updatedAt))
    const sameCwd = target.cwd !== '' && target.cwd === candidate.cwd
    if (sameCwd && gap < RELATED_NEAR_MS) {
      score += 3.5
      reasons.push('同一工作区，时间接近')
    }

    if (targetRefs.size > 0) {
      const otherRefs = refMaps.get(candidate.id) ?? new Map()
      const shared = []
      for (const [to] of targetRefs) {
        if (to === candidate.id) continue
        if (otherRefs.has(to)) {
          shared.push(byId.get(to)?.title || shortId(to))
          if (shared.length >= 3) break
        }
      }
      if (shared.length > 0) {
        score += 3 + Math.min(6, shared.length * 2)
        reasons.push(`都提到「${shared.slice(0, 2).join('」「')}」`)
      }
    }

    if (reasons.length === 0) continue
    // a small recency nudge keeps two equally-scored candidates in date order
    score += Math.max(0, 1 - gap / (30 * 24 * 60 * 60 * 1000))
    if (score < RELATED_MIN_SCORE) continue
    out.push({
      id: candidate.id,
      title: candidate.title,
      cwdLabel: candidate.cwdLabel,
      updatedAt: candidate.updatedAt,
      running: candidate.running,
      linked: sameGroup,
      score,
      reasons,
    })
  }

  out.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
  return out.slice(0, limit)
}

async function relatedPayload(deps, rawSession, rawLimit) {
  const { available, sessions } = await collectSessions(deps)
  if (!available) throw new Error('读不到会话列表（sessionQuery 不可用）')
  const requested = String(rawSession ?? '').trim()
  let id = null
  if (requested === '' || requested === 'current') {
    id = [...sessions].sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt))[0]?.id ?? null
  } else {
    id = resolveSessionId(requested, sessions)
  }
  if (!id) throw new Error('找不到这个会话')
  const limit = Math.min(Math.max(Number(rawLimit) || RELATED_DEFAULT_LIMIT, 3), RELATED_MAX_LIMIT)
  const tree = buildTree(sessions, await readGraph(deps.root, deps.log))
  const refs = await loadRefs(deps)
  const candidates = collectRelatedCandidates(sessions, tree, refs, id, limit)
  const target = sessions.find((session) => session.id === id)
  return {
    ok: true,
    sessionId: id,
    title: target?.title ?? '',
    updatedAt: target?.updatedAt ?? 0,
    candidates,
  }
}

// -------------------------------------------------------------- mutations

async function applyOp(deps, body) {
  const op = String(body?.op ?? '')
  const { available, sessions } = await collectSessions(deps)
  if (!available) throw new Error('读不到会话列表（sessionQuery 不可用）')
  const graph = await readGraph(deps.root, deps.log)
  const edges = resolveEdges(sessions, graph)

  if (op === 'link') {
    const child = resolveSessionId(body?.child, sessions)
    const parent = resolveSessionId(body?.parent, sessions)
    if (!child) throw new Error('找不到要接的会话')
    if (!parent) throw new Error('找不到作为前因的会话')
    if (child === parent) throw new Error('不能把一个会话接到它自己后面')
    if (wouldCycle(edges.parent, child, parent)) throw new Error('会形成环：所选前因已经在这条链的下游')
    const oldRoot = rootOf(edges.parent, child)
    graph.nodes[child] = { parent, note: cleanText(body?.note, MAX_NOTE) }
    const newRoot = rootOf(resolveEdges(sessions, graph).parent, child)
    if (oldRoot !== newRoot && graph.groupTitles[oldRoot] && !graph.groupTitles[newRoot]) {
      graph.groupTitles[newRoot] = graph.groupTitles[oldRoot]
      delete graph.groupTitles[oldRoot]
    }
    const title = cleanText(body?.groupTitle, MAX_TITLE)
    if (title !== '') graph.groupTitles[newRoot] = title
  } else if (op === 'unlink') {
    const child = resolveSessionId(body?.child, sessions)
    if (!child) throw new Error('找不到要断开的会话')
    if (!graph.nodes[child]) throw new Error('这个会话本来就没有手动关联')
    delete graph.nodes[child]
  } else if (op === 'note') {
    const child = resolveSessionId(body?.child, sessions)
    if (!child) throw new Error('找不到会话')
    if (!graph.nodes[child]) throw new Error('这个会话还没有关联，先接一个前因')
    graph.nodes[child].note = cleanText(body?.note, MAX_NOTE)
  } else if (op === 'group') {
    const target = resolveSessionId(body?.id, sessions)
    if (!target) throw new Error('找不到会话')
    const rootId = rootOf(edges.parent, target)
    const title = cleanText(body?.title, MAX_TITLE)
    if (title === '') delete graph.groupTitles[rootId]
    else graph.groupTitles[rootId] = title
  } else {
    throw new Error(`不支持的操作：${op || '(空)'}`)
  }

  await writeGraph(deps.root, graph)
  return assembleFrom(sessions, graph, await loadRefs(deps))
}

// ------------------------------------------------------------------- tool

function describeTree(groups, singles, mark = '') {
  const lines = []
  if (groups.length === 0) lines.push('（还没有归类的对话）')
  for (const group of groups) {
    lines.push(`「${group.title || '(未命名组)'}」${group.size} 个`)
    const walk = (node, depth) => {
      const pad = '  '.repeat(depth + 1)
      const markGlyph = depth === 0 ? '·' : '└'
      const extra = []
      if (node.id === mark) extra.push('★当前')
      if (node.note) extra.push(`← ${node.note}`)
      else if (!node.manual && node.parent) extra.push('← 派生')
      if (node.running) extra.push('[运行中]')
      lines.push(
        `${pad}${markGlyph} ${shortId(node.id)}  ${stamp(node.updatedAt)}  ${node.title || '(未命名)'}` +
        `${node.cwdLabel ? `  [${node.cwdLabel}]` : ''}${extra.length ? `  ${extra.join('  ')}` : ''}`,
      )
      for (const child of node.children) walk(child, depth + 1)
    }
    walk(group.root, 0)
  }
  if (singles.length > 0) {
    lines.push('')
    lines.push(`未归类（${singles.length}）`)
    for (const node of singles.slice(0, TREE_SINGLES)) {
      lines.push(`  · ${shortId(node.id)}  ${stamp(node.updatedAt)}  ${node.title || '(未命名)'}${node.cwdLabel ? `  [${node.cwdLabel}]` : ''}`)
    }
    if (singles.length > TREE_SINGLES) lines.push(`  …还有 ${singles.length - TREE_SINGLES} 个未归类会话，按时间倒序，用 list 的 limit 或 read 逐个看。`)
  }
  return lines.join('\n')
}

function findInTree(tree, id) {
  const search = (node) => {
    if (node.id === id) return node
    for (const child of node.children) {
      const hit = search(child)
      if (hit) return hit
    }
    return null
  }
  for (const group of tree.groups) {
    const node = search(group.root)
    if (node) return { group, node }
  }
  for (const node of tree.singles) {
    if (node.id === id) return { group: null, node }
  }
  return null
}

function nodeMatches(node, needle) {
  const hay = `${node.title || ''} ${node.note || ''} ${node.cwd || ''} ${node.cwdLabel || ''}`.toLowerCase()
  return hay.includes(needle)
}

function groupMatches(group, needle) {
  if (`${group.title || ''}`.toLowerCase().includes(needle)) return true
  const search = (node) => nodeMatches(node, needle) || node.children.some(search)
  return search(group.root)
}

function countNodes(node) {
  return 1 + node.children.reduce((total, child) => total + countNodes(child), 0)
}

function depthOf(node, id, depth = 0) {
  if (node.id === id) return depth
  for (const child of node.children) {
    const found = depthOf(child, id, depth + 1)
    if (found >= 0) return found
  }
  return -1
}

function makeTreeTool(deps) {
  const pick = (args, keys) => {
    for (const key of keys) {
      if (typeof args?.[key] === 'string' && args[key].trim() !== '') return args[key]
    }
    return ''
  }

  return {
    name: 'conversation_tree',
    description:
      '会话树：把流程上相关的对话串成一棵树（标注前后关系与说明），侧栏「对话树」面板按这棵树展示。' +
      '按关键词找对话用 search：默认同时搜会话标题、用户提问和助手回答的文字消息，可用 fields 选 title/question/answer；多个关键词用空格分隔（或传 keywords 数组），每个都必须出现才算命中，不区分大小写；返回命中的会话、标题/提问/回答各自命中数、各关键词命中数、摘录及所在字段，按命中处数、最近活跃排序。' +
      'find 只按组名/标题/说明找（不读正文）；chain 看某个会话属于哪一组、上面几个、下面几个、每条关系写了什么。' +
      'related 找某个会话的相关对话，标准比面板宽松：正文引用（提到/查过）、同组/派生、标题用词相近、同工作区时间接近、共同引用同一会话都算候选；' +
      '缺省 session 时按最近活跃会话推断，limit 默认 15（最多 40），候选多但每条带理由，自己判断哪几条真是同一条线。' +
      'action=list 列出全部会话与当前树；read 读一个会话开头的用户消息（判断话题够不够）；' +
      'link 把 child 接到 parent 后面（note 用一句话写清前后关系）；unlink 断开；note 改说明；group 给整组命名。' +
      '会话 id 用列表里显示的前 8 位即可。只在确实属于同一条工作线时才 link，不要为了凑热闹把无关对话硬串起来。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'read', 'search', 'chain', 'find', 'related', 'link', 'unlink', 'note', 'group'],
          description: '要执行的动作',
        },
        child: { type: 'string', description: 'link/unlink/note：后发生的那个会话（id 或前缀）' },
        parent: { type: 'string', description: 'link：作为前因的会话（id 或前缀）' },
        session: { type: 'string', description: 'read/chain/related：要看的会话（id 或前缀）；related 省略时取最近活跃会话' },
        id: { type: 'string', description: 'group：组内任意一个会话（id 或前缀）' },
        query: { type: 'string', description: 'find：关键词，匹配组名/会话标题/连线说明（不读正文）；search：要搜的关键词，多个用空格分隔，全部命中；也可改用 keywords 数组（每个元素是一个必须命中的词组）' },
        keywords: { type: 'array', items: { type: 'string' }, description: 'search：关键词数组，每个元素都必须命中；与 query 二选一' },
        fields: { type: 'array', items: { type: 'string', enum: ['title', 'question', 'answer'] }, description: 'search：搜索范围，title=会话标题，question=用户提问，answer=助手回答；默认三个全选' },
        note: { type: 'string', description: '前后关系说明，一句话' },
        title: { type: 'string', description: 'group 的组名；link 时也可顺带给新组命名' },
        preview: { type: 'boolean', description: 'list 时附带每个会话的第一条用户消息（更慢但更准）' },
        limit: { type: 'number', description: 'list 最多列出多少个会话（默认 30）；related 最多返回多少个候选（默认 15，最多 40）；search 最多返回多少个会话（默认 15，最多 50）' },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    async execute(args) {
      const action = String(args?.action ?? '')
      const query = deps.ctx.get('sessionQuery')

      if (action === 'list') {
        const { available, sessions } = await collectSessions(deps)
        if (!available) return { text: '读不到会话列表（sessionQuery 不可用）。' }
        const limit = Math.min(Math.max(Number(args?.limit) || LIST_LIMIT, 1), 300)
        const picked = sessions.slice(0, limit)
        if (args?.preview === true) await attachPreviews(deps.ctx, picked, PREVIEW_LIMIT)
        const graph = await readGraph(deps.root, deps.log)
        const tree = buildTree(sessions, graph)
        const header = [
          `会话 ${sessions.length} 个（子代理与空会话已排除），列出最近 ${picked.length} 个：`,
        ]
        const rows = picked.map((session) => {
          const parts = [
            `· ${shortId(session.id)}  ${stamp(session.updatedAt)}  ${session.title || '(未命名)'}`,
            session.cwdLabel ? `[${session.cwdLabel}]` : '',
            session.running ? '[运行中]' : '',
          ]
          const line = parts.filter(Boolean).join('  ')
          return session.preview ? `${line}\n    ${session.preview}` : line
        })
        return {
          text: [header.join('\n'), rows.join('\n'), '', '当前树：', describeTree(tree.groups, tree.singles)].join('\n'),
        }
      }

      if (action === 'read') {
        const { available, sessions } = await collectSessions(deps)
        if (!available) return { text: '读不到会话列表（sessionQuery 不可用）。' }
        const id = resolveSessionId(pick(args, ['session', 'id', 'child']), sessions)
        if (!id) return { text: '找不到这个会话。先用 action=list 看 id。' }
        if (!query || typeof query.readSession !== 'function') return { text: 'readSession 不可用。' }
        const session = sessions.find((item) => item.id === id)
        const snapshot = await query.readSession(id)
        const parts = [`「${session?.title || '(未命名)'}」 ${shortId(id)}`, stamp(session?.updatedAt)]
        const messages = []
        for (const event of snapshot?.events ?? []) {
          if (event?.type !== 'user/message') continue
          const text = cleanPreview(textOf(event.data?.content))
          if (isSyntheticUserText(text)) continue
          messages.push(text.slice(0, 500))
          if (messages.length >= 3) break
        }
        if (messages.length === 0) parts.push('', '（没有用户消息）')
        else parts.push('', ...messages.map((text, index) => `${index + 1}. ${text}`))
        return { text: parts.join('\n') }
      }

      if (action === 'search') {
        const queryText = typeof args?.query === 'string'
          ? args.query
          : (typeof args?.q === 'string' ? args.q : '')
        const keywordInput = args?.keywords
        const hasKeywords = Array.isArray(keywordInput) && keywordInput.length > 0
        if (hasKeywords && queryText.trim() !== '') {
          return { text: 'search 的 query 和 keywords 只能传一个：多个关键词用空格分隔的 query，或用 keywords 数组表示多个词组。' }
        }
        const raw = hasKeywords ? keywordInput : queryText
        let terms
        try {
          terms = parseSearchTerms(raw)
        } catch (error) {
          return { text: `${String(error?.message ?? error)} 例：action=search query="FlClash 安全"（两个词都要出现）。` }
        }
        let payload
        try {
          payload = await searchConversations(deps, { input: raw, fields: args?.fields, limit: args?.limit })
        } catch (error) {
          return { text: `关键词搜索失败：${String(error?.message ?? error)}` }
        }
        const fieldSelection = payload.fields.map((field) => SEARCH_FIELD_LABELS[field]).join(' + ')
        const lines = [
          `关键词搜索 ${terms.map((term) => `「${term}」`).join(' + ')}：同时命中 ${payload.total} 个会话` +
          `${payload.failed > 0 ? `（${payload.failed} 个会话读取失败）` : ''}；搜索范围：${fieldSelection}；扫描 ${payload.scanned} 个会话。`,
          '标题来自会话标题；提问只算用户的文字消息（系统提示不算），回答只算助手的文字消息；每个关键词都必须在同一个会话的所选范围里出现，不要求相邻。',
        ]
        if (payload.total === 0) {
          lines.push('', '没有找到同时包含这些关键词的会话。可以换更短的关键词，或放宽 fields（title=标题、question=提问、answer=回答）。')
          return { text: lines.join('\n') }
        }
        for (const [index, item] of payload.results.entries()) {
          const meta = [
            stamp(item.updatedAt),
            item.cwdLabel ? `[${item.cwdLabel}]` : '',
            item.running ? '[运行中]' : '',
          ].filter(Boolean).join('  ')
          lines.push(
            '',
            `${index + 1}. ${shortId(item.id)}  ${meta}  「${item.title || '(未命名)'}」`,
            `   命中 ${item.hits} 处（${payload.fields.map((field) => `${SEARCH_FIELD_LABELS[field]}×${item.fieldHits[field]}`).join('，')}；${item.termHits.map((count, termIndex) => `${terms[termIndex]}×${count}`).join('，')}）`,
            `   〔${SEARCH_FIELD_LABELS[item.snippetField]}〕${item.snippet}`,
          )
        }
        if (payload.total > payload.results.length) {
          lines.push('', `…还有 ${payload.total - payload.results.length} 个会话未列出（增加 limit 可多看，最多 ${SEARCH_MAX_LIMIT}）。`)
        }
        lines.push('', '要看某个会话在树里的位置用 chain；要读正文用会话查询工具或打开会话。')
        return { text: lines.join('\n') }
      }

      if (action === 'chain' || action === 'find') {
        const { available, sessions } = await collectSessions(deps)
        if (!available) return { text: '读不到会话列表（sessionQuery 不可用）。' }
        const graph = await readGraph(deps.root, deps.log)
        const tree = buildTree(sessions, graph)

        if (action === 'find') {
          const needle = String(args?.query ?? args?.q ?? '').trim().toLowerCase()
          if (needle === '') return { text: 'find 需要 query：按组名、会话标题、连线说明匹配（不读正文）。' }
          const matchedGroups = tree.groups.filter((group) => groupMatches(group, needle))
          const matchedSingles = tree.singles.filter((node) => nodeMatches(node, needle))
          if (matchedGroups.length === 0 && matchedSingles.length === 0) {
            return { text: `组名、标题和说明里都没有「${needle}」。find 不读正文；关键词搜标题/正文用 action=search query="关键词1 关键词2"（可用 fields 只搜 title、question 或 answer）。` }
          }
          const lines = [
            `匹配「${needle}」：${matchedGroups.length} 组、${matchedSingles.length} 个未归类会话（只查标题/组名/说明，不读正文）`,
          ]
          const shownGroups = matchedGroups.slice(0, 8)
          if (shownGroups.length > 0) lines.push('', describeTree(shownGroups, []))
          if (matchedGroups.length > shownGroups.length) lines.push(`…还有 ${matchedGroups.length - shownGroups.length} 组`)
          const shownSingles = matchedSingles.slice(0, 15)
          if (shownSingles.length > 0) {
            lines.push('', `未归类命中（${shownSingles.length}/${matchedSingles.length}）：`)
            for (const node of shownSingles) {
              lines.push(`  · ${shortId(node.id)}  ${stamp(node.updatedAt)}  ${node.title || '(未命名)'}${node.cwdLabel ? `  [${node.cwdLabel}]` : ''}`)
            }
          }
          lines.push('', '要看正文：用 action=search 按关键词搜，或先 chain 确认这条线再用会话查询工具读。')
          return { text: lines.join('\n') }
        }

        const id = resolveSessionId(pick(args, ['session', 'id', 'child', 'parent']), sessions)
        if (!id) return { text: '找不到这个会话。先用 list 或 find 拿 id。' }
        const session = sessions.find((item) => item.id === id)
        const head = [
          `「${session?.title || '(未命名)'}」 ${shortId(id)}  ${stamp(session?.updatedAt)}${session?.cwdLabel ? `  [${session.cwdLabel}]` : ''}`,
        ]
        const hit = findInTree(tree, id)
        const refs = await loadRefs(deps)
        const refEdges = (refs.get(id)?.edges ?? [])
          .filter((edge) => (edge.kind === 'lookup' ? edge.w >= REFS_LOOKUP_WEIGHT : edge.w >= REFS_MIN_WEIGHT))
          .slice(0, 3)
        let refLine = ''
        if (refEdges.length > 0) {
          const byId = new Map(sessions.map((session) => [session.id, session]))
          const parts = refEdges.map((edge) => {
            const title = byId.get(edge.to)?.title || shortId(edge.to)
            return `「${title}」${edge.kind === 'lookup' ? `查过 ${edge.w} 次` : `提到 ${edge.w} 分`}`
          })
          refLine = `引用线索：${parts.join(' / ')}（related 看细节）`
        }
        if (!hit || hit.group === null) {
          head.push('', '还没归类：这一组只有它自己。要接前因用 link child=… parent=…，位置在说明里写清。')
          if (refLine !== '') head.push('', refLine)
          return { text: head.join('\n') }
        }
        const group = hit.group
        const depth = depthOf(group.root, id)
        const below = countNodes(hit.node) - 1
        head.push(
          `组「${group.title || '(未命名组)'}」 ${group.size} 个；它在第 ${depth + 1} 层，上面 ${depth} 个，下面 ${below} 个`,
        )
        head.push('', describeTree([group], [], id))
        if (refLine !== '') head.push('', refLine)
        head.push('', '同组会话不必全读：按说明挑真正相关的那 1–2 个，正文用会话检索工具读。')
        return { text: head.join('\n') }
      }

      if (action === 'related') {
        const { available, sessions } = await collectSessions(deps)
        if (!available) return { text: '读不到会话列表（sessionQuery 不可用）。' }
        const requested = pick(args, ['session', 'id', 'child'])
        let id = null
        let inferred = false
        if (requested === '' || /^(current|this|当前)$/i.test(requested)) {
          const latest = [...sessions].sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt))[0]
          id = latest?.id ?? null
          inferred = true
        } else {
          id = resolveSessionId(requested, sessions)
        }
        if (!id) return { text: '找不到这个会话。先用 list 或 find 拿 id。' }
        const limit = Math.min(Math.max(Number(args?.limit) || RELATED_DEFAULT_LIMIT, 3), RELATED_MAX_LIMIT)
        const refs = await loadRefs(deps)
        const tree = buildTree(sessions, await readGraph(deps.root, deps.log))
        const target = sessions.find((session) => session.id === id)
        const candidates = collectRelatedCandidates(sessions, tree, refs, id, limit)
        const lines = []
        if (inferred) lines.push('（没指定 session，按最近活跃的会话推断；不对就显式传 session=…）')
        lines.push(`「${target?.title || '(未命名)'}」${shortId(id)} 的相关对话：${candidates.length} 个`)
        lines.push('标准比面板宽松：正文引用、同组/派生、标题用词相近、同工作区时间接近、共同引用都算。')
        if (refs.size === 0) lines.push('引用线索还没扫过（打开一次面板会在后台扫），现在只有标题和时间线索。')
        if (candidates.length === 0) {
          lines.push('', '没找到候选。可以先用 list 看看最近的会话，或者用 read 看某个会话开头的几条用户消息。')
          return { text: lines.join('\n') }
        }
        for (const [index, item] of candidates.entries()) {
          const meta = [stamp(item.updatedAt), item.cwdLabel ? `[${item.cwdLabel}]` : '', item.running ? '[运行中]' : '']
            .filter(Boolean)
            .join('  ')
          lines.push('')
          lines.push(`${index + 1}. ${shortId(item.id)}  ${meta}  「${item.title || '(未命名)'}」`)
          lines.push(`   为什么：${item.reasons.join('；')}`)
        }
        lines.push('')
        lines.push('接上只接确实同一条线的：link child=<后发生的> parent=<先发生的>，note 写一句前后关系；')
        lines.push('不确定就先 read 看开头几条用户消息。面板里仍是保守分类，这些候选不会自动出现。')
        return { text: lines.join('\n') }
      }

      if (action === 'link' || action === 'unlink' || action === 'note' || action === 'group') {
        const sessions = (await collectSessions(deps)).sessions
        await applyOp(deps, {
          op: action,
          child: args?.child,
          parent: args?.parent,
          id: args?.id ?? args?.session ?? args?.child,
          note: args?.note,
          title: args?.title ?? args?.groupTitle,
          groupTitle: args?.title ?? args?.groupTitle,
        })
        const tree = buildTree(sessions, await readGraph(deps.root, deps.log))
        const lines = []
        if (action === 'link') lines.push(`已接上：「${args?.child ?? ''}」←「${args?.parent ?? ''}」`)
        else if (action === 'unlink') lines.push('已断开。')
        else if (action === 'note') lines.push('说明已更新。')
        else lines.push('组名已更新。')
        let focus = null
        try {
          focus = resolveSessionId(args?.child ?? args?.id ?? args?.session, sessions)
        } catch (error) {
          focus = null
        }
        const hit = focus === null ? null : findInTree(tree, focus)
        if (hit && hit.group) lines.push('', describeTree([hit.group], [], focus))
        else if (focus !== null) lines.push('', '它现在没有关联，是单独一条。')
        return { text: lines.join('\n') }
      }

      return { text: `未知 action：${action}` }
    },
  }
}

// ------------------------------------------------------------------- HTTP

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > BODY_LIMIT) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  return JSON.parse(text)
}

function makeHandler(deps, action) {
  return async (req, res) => {
    const send = (code, payload) => {
      res.statusCode = code
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(payload))
    }
    try {
      if (action === 'data') {
        if (req.method !== 'GET') return send(405, { ok: false, error: 'method not allowed' })
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const scanRaw = Number(url.searchParams.get('scan'))
        const scanLimit = Number.isFinite(scanRaw) && scanRaw > 0 ? Math.min(Math.floor(scanRaw), 400) : REFS_SCAN_LIMIT
        return send(200, await assemble(deps, {
          fresh: url.searchParams.get('fresh') === '1',
          debug: url.searchParams.get('debug') === '1',
          scanLimit,
        }))
      }
      if (action === 'related') {
        if (req.method !== 'GET') return send(405, { ok: false, error: 'method not allowed' })
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        return send(200, await relatedPayload(deps, url.searchParams.get('session'), url.searchParams.get('limit')))
      }
      if (action === 'search') {
        if (req.method !== 'GET') return send(405, { ok: false, error: 'method not allowed' })
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const limitRaw = Number(url.searchParams.get('limit'))
        return send(200, { ok: true, ...(await searchConversations(deps, {
          input: url.searchParams.get('q') ?? url.searchParams.get('query') ?? '',
          fields: url.searchParams.get('fields') ?? undefined,
          limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 30,
        })) })
      }
      if (req.method !== 'POST') return send(405, { ok: false, error: 'method not allowed' })
      return send(200, await applyOp(deps, await readBody(req)))
    } catch (error) {
      deps.log?.warn?.(`[session-tree] ${action} failed: ${String(error)}`)
      send(200, { ok: false, error: String(error?.message ?? error) })
    }
  }
}

export function apply(ctx, config = {}) {
  const log = ctx.logger ?? console
  const deps = { ctx, log, root: homeRoot(config?.root) }

  ctx.effect(() => {
    const disposers = []
    for (const action of ['data', 'apply', 'related', 'search']) {
      const result = ctx.webServer.register({
        kind: 'exact',
        path: `${ROUTE}/${action}`,
        handler: makeHandler(deps, action),
      })
      if (typeof result === 'function') disposers.push(result)
      else if (result && typeof result.dispose === 'function') disposers.push(() => result.dispose())
    }
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch (error) {
          log.warn?.(`[session-tree] dispose failed: ${String(error)}`)
        }
      }
    }
  })

  const tools = ctx.get('tools')
  if (tools && typeof tools.register === 'function') {
    ctx.effect(() => {
      const result = tools.register(makeTreeTool(deps))
      return () => {
        try {
          if (typeof result === 'function') result()
          else if (result && typeof result.dispose === 'function') result.dispose()
          else if (typeof tools.unregister === 'function') tools.unregister('conversation_tree')
        } catch (error) {
          log.warn?.(`[session-tree] tool dispose failed: ${String(error)}`)
        }
      }
    })
  }
}
