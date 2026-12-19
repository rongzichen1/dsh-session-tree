// Client half of dsh-session-tree: a sidebar-foot button that opens a
// right-side drawer showing sessions grouped into relationship trees. All
// session data and every write comes from the Host over /session-tree.
window.__ModuleLoader__.load({
  id: 'dsh-session-tree',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ROUTE = '/session-tree'
    const NS = 'session-tree'

    const zh = {
      label: '对话树',
      title: '对话树',
      subtitle: '把前后相关的对话串起来',
      untitled: '(未命名会话)',
      untitledGroup: '(未命名组)',
      running: '运行中',
      forked: '派生',
      searchPlaceholder: '按标题或工作区筛选…',
      contentSearchPlaceholder: '搜标题、提问或回答：多个关键词用空格分隔，全部命中…',
      searchContent: '搜关键词',
      searching: '搜索中…',
      searchResults: '关键词命中',
      searchHits: '处命中',
      searchEmpty: '没有同时包含这些关键词的对话。',
      searchFailed: ' 个会话读取失败',
      searchFieldsLabel: '搜索范围',
      searchFieldTitle: '标题',
      searchFieldQuestion: '提问',
      searchFieldAnswer: '回答',
      searchNote: '每个关键词必须在同一会话的所选范围里全部出现（不要求相邻，不区分大小写）。相关对话和关键词搜索互不影响，可以同时用。',
      refresh: '刷新',
      loading: '读取中…',
      close: '关闭',
      retry: '重试',
      groupUnit: '组',
      sessionUnit: ' 个',
      summary: '已归类',
      unlinked: '未归类',
      unlinkedHint: '还没接上关系的对话',
      linkAction: '接到另一个会话后面',
      unlink: '断开关联',
      editNote: '改说明',
      renameGroup: '给这组命名',
      pickBanner: '为它选择前因：',
      pickHint: '点这里把它接在前面那个会话后面',
      pickTarget: '前因是：',
      notePlaceholder: '一句话说明前后关系（可留空）',
      save: '保存',
      skip: '跳过',
      cancel: '取消',
      more: '还有 ',
      empty: '还没有会话。',
      unreachable: '读不到会话列表。',
      emptyHint: '跟我说「把最近的对话理成树」，我会读内容后自动归类；也可以点行尾的 ⊕ 手动接。',
      tip: '点 ⊕ 手动接前后关系；对话里说「整理最近的对话」可自动归类。',
      note: '说明',
      groups: '组',
      linked: '已归类',
      cycleError: '不能接在自己的下游会话后面',
      refsTitle: '引用线索',
      refsHint: '正文里提到过、或者在里面查过，还没接上',
      refsLink: '接上',
      refsOpen: '打开',
      refsMention: '提到',
      refsLookup: '查过',
      refsPoints: ' 分',
      focusTitle: '当前会话',
      focusRelated: '相关对话',
      focusLoading: '找相关对话…',
      focusEmpty: '没找到相关对话',
      focusLink: '接上',
      focusLinked: '已同组',
      focusFallback: '（按最近活跃推断）',
      focusNote: '比面板宽松：同组、派生、标题相近、同工作区时间接近、互相引用都算',
    }
    const en = {
      label: 'Conversation tree',
      title: 'Conversation tree',
      subtitle: 'Link related conversations together',
      untitled: '(untitled session)',
      untitledGroup: '(unnamed group)',
      running: 'running',
      forked: 'forked',
      searchPlaceholder: 'Filter by title or workspace…',
      contentSearchPlaceholder: 'Search titles, questions, answers: all keywords must match…',
      searchContent: 'Search',
      searching: 'Searching…',
      searchResults: 'Keyword matches',
      searchHits: 'hits',
      searchEmpty: 'No conversations contain all of these keywords.',
      searchFailed: ' failed to read',
      searchFieldsLabel: 'Search in',
      searchFieldTitle: 'Title',
      searchFieldQuestion: 'Question',
      searchFieldAnswer: 'Answer',
      searchNote: 'Every keyword must appear in the selected fields of one conversation (not necessarily together, case-insensitive). Related conversations and keyword search are independent and can be used together.',
      refresh: 'Refresh',
      loading: 'Loading…',
      close: 'Close',
      retry: 'Retry',
      groupUnit: ' groups',
      sessionUnit: ' sessions',
      summary: 'grouped',
      unlinked: 'Ungrouped',
      unlinkedHint: 'Sessions with no link yet',
      linkAction: 'Link after another session',
      unlink: 'Remove link',
      editNote: 'Edit note',
      renameGroup: 'Name this group',
      pickBanner: 'Pick its cause:',
      pickHint: 'Click here to place it after the chosen session',
      pickTarget: 'Cause:',
      notePlaceholder: 'One line about how they relate (optional)',
      save: 'Save',
      skip: 'Skip',
      cancel: 'Cancel',
      more: 'and ',
      empty: 'No sessions yet.',
      unreachable: 'Cannot read the session list.',
      emptyHint: 'Ask me to "group the recent conversations" and I will read them and link them; or use the ⊕ button on a row.',
      tip: 'Use ⊕ to link two sessions by hand; ask me to group the recent conversations in chat.',
      note: 'Note',
      groups: 'groups',
      linked: 'grouped',
      cycleError: 'A session cannot follow its own descendant',
      refsTitle: 'Mentioned in text',
      refsHint: 'referenced or looked up, not linked yet',
      refsLink: 'Link',
      refsOpen: 'Open',
      refsMention: 'mentions',
      refsLookup: 'looked up',
      refsPoints: ' pts',
      focusTitle: 'Current session',
      focusRelated: 'related',
      focusLoading: 'finding related…',
      focusEmpty: 'No related conversations found',
      focusLink: 'Link',
      focusLinked: 'same group',
      focusFallback: '(inferred from most recent)',
      focusNote: 'Looser than the tree: same group, fork, similar titles, same workspace, cross references.',
    }
    const fallback = zh

    // One shared flag: the sidebar button opens the drawer, the drawer closes
    // itself, and both live in separate slot roots.
    const store = { open: false, listeners: new Set() }
    function setOpen(value) {
      if (store.open === value) return
      store.open = value
      for (const listener of [...store.listeners]) listener()
    }
    function useOpen() {
      const [, bump] = React.useReducer((n) => n + 1, 0)
      React.useEffect(() => {
        const listener = () => bump()
        store.listeners.add(listener)
        return () => {
          store.listeners.delete(listener)
        }
      }, [])
      return store.open
    }

    async function call(action, body) {
      const init = body === undefined
        ? { method: 'GET', cache: 'no-store' }
        : {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      const response = await fetch(`${ROUTE}/${action}`, init)
      const text = await response.text()
      let payload
      try {
        payload = JSON.parse(text)
      } catch {
        payload = { ok: false, error: text.slice(0, 200) }
      }
      if (!response.ok || payload?.ok === false) throw new Error(payload?.error ?? `HTTP ${response.status}`)
      return payload
    }

    const CSS = `
.st-btn{padding:4px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;font:inherit;font-size:11.5px;line-height:18px;cursor:pointer;white-space:nowrap}
.st-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.st-btn:disabled{opacity:.45;cursor:not-allowed}
.st-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.st-input{box-sizing:border-box;padding:5px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:inherit;font:inherit;font-size:11.5px;line-height:18px;min-width:0}
.st-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.st-footbtn{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}
.st-footbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.st-footbtn[aria-expanded="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}
.st-footbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.st-backdrop{position:fixed;inset:0;z-index:70;pointer-events:auto;background:transparent}
.st-panel{position:fixed;top:0;right:0;bottom:0;width:min(460px,100vw);display:flex;flex-direction:column;background:var(--dsw-alias-bg-layer-1);border-left:1px solid var(--dsw-alias-border-l1);box-shadow:-14px 0 34px rgba(0,0,0,.16);color:var(--dsw-alias-label-primary);font-size:12.5px;line-height:1.5;text-align:left}
.st-head{display:flex;align-items:flex-start;gap:8px;padding:12px 14px 8px}
.st-head h2{margin:0 0 2px;font-size:13.5px;font-weight:600;line-height:1.3}
.st-grow{flex:1;min-width:0}
.st-sub{font-size:11px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-toolbar{display:flex;gap:6px;align-items:center;padding:0 14px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.st-toolbar .st-input{flex:1}
.st-searchbar{display:flex;gap:6px;align-items:center;padding:0 14px 6px}
.st-searchbar .st-input{flex:1}
.st-search-scope{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:0 14px 9px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:10.5px;color:var(--dsw-alias-label-secondary)}
.st-search-scope-label{color:var(--dsw-alias-label-tertiary)}
.st-scope-item{display:inline-flex;align-items:center;gap:3px;white-space:nowrap;cursor:pointer}
.st-scope-item input{margin:0;accent-color:var(--dsw-alias-brand-primary)}
.st-scope-item[data-locked="true"]{opacity:.55;cursor:default}
.st-search-results{margin:2px 0 12px;padding:8px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.st-search-head{display:flex;align-items:baseline;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-primary);margin-bottom:2px}
.st-search-head .st-grow{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-search-count{font-size:10.5px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.st-search-row{display:block;padding:5px 4px;border-radius:6px}
.st-search-row + .st-search-row{border-top:1px solid var(--dsw-alias-border-l1)}
.st-search-row .st-title{display:block;width:100%;font-size:12px;line-height:19px}
.st-snippet{font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary);word-break:break-word;margin-top:2px}
.st-snippet-field{color:var(--dsw-alias-label-tertiary);margin-right:2px}
.st-hit{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent);border-radius:3px;padding:0 1px;color:inherit}
.st-search-note{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary);margin-top:6px}
.st-body{flex:1;overflow-y:auto;overflow-x:hidden;padding:10px 12px 16px}
.st-group{margin-bottom:14px}
.st-group-head{display:flex;align-items:center;gap:3px;margin:0 0 2px;padding:0 4px}
.st-group-name{flex:1;min-width:0;font-weight:600;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-group-count{font-size:10.5px;color:var(--dsw-alias-label-tertiary)}
.st-node{margin-top:1px}
.st-row{display:flex;align-items:flex-start;gap:4px;padding:4px 5px;border-radius:7px}
.st-row:hover{background:var(--dsw-alias-bg-layer-2)}
.st-title{flex:1;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:12.5px;line-height:20px;text-align:left;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-title:hover{text-decoration:underline}
.st-meta{font-size:10.5px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-note{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:normal;word-break:break-word}
.st-kids{margin-left:7px;padding-left:9px;border-left:1px solid var(--dsw-alias-border-l1)}
.st-actions{display:flex;gap:1px;opacity:0;transition:opacity .12s ease}
.st-row:hover .st-actions,.st-row:focus-within .st-actions{opacity:1}
.st-act{display:grid;place-items:center;width:21px;height:21px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.st-act:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.st-act:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.st-pickable > .st-row{outline:1px dashed var(--dsw-alias-border-l2);cursor:pointer}
.st-pickable > .st-row:hover{outline-color:var(--dsw-alias-brand-primary)}
.st-banner{display:flex;align-items:center;gap:8px;margin:0 12px 8px;padding:6px 9px;border-radius:7px;border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);font-size:11.5px}
.st-editor{display:flex;gap:5px;align-items:center;padding:3px 5px 6px}
.st-editor .st-input{flex:1}
.st-caption{padding:14px 4px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.st-error{padding:6px 4px;font-size:11.5px;color:var(--dsw-alias-state-error-primary);white-space:pre-wrap;word-break:break-word}
.st-foot{padding:8px 14px 12px;border-top:1px solid var(--dsw-alias-border-l1);font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary)}
.st-divider{display:flex;align-items:center;gap:6px;margin:12px 4px 4px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.st-divider .st-act{width:18px;height:18px}
.st-refs{margin:6px 0 10px;padding:7px 9px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.st-refs-head{display:flex;align-items:baseline;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-primary)}
.st-refs-hint{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8b949e)}
.st-ref-row{display:flex;align-items:center;gap:7px;margin-top:5px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.st-ref-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-focus{margin:6px 0 10px;padding:7px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.st-focus-head{display:flex;align-items:center;gap:6px;width:100%;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:11.5px;text-align:left;cursor:pointer}
.st-focus-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st-focus-count{color:var(--dsw-alias-label-tertiary);font-size:10.5px;white-space:nowrap}
.st-focus-caret{color:var(--dsw-alias-label-tertiary);font-size:11px}
.st-focus-list{border-top:1px solid var(--dsw-alias-border-l1);margin-top:6px;padding-top:4px}
.st-focus-hint{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary);margin-bottom:2px}
.st-focus-row{display:flex;align-items:flex-start;gap:6px;margin-top:5px;padding:4px 5px;border-radius:6px;font-size:11px;cursor:pointer}
.st-focus-row:hover{background:var(--dsw-alias-bg-layer-1)}
.st-focus-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.st-focus-row:active{background:var(--dsw-alias-bg-layer-2)}
.st-focus-grow{flex:1;min-width:0}
.st-focus-row .st-title{display:block;font-size:11.5px;line-height:18px}
.st-focus-why{font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-tertiary);white-space:normal;word-break:break-word;margin-top:1px}
.st-focus-linked{color:var(--dsw-alias-label-tertiary);font-size:10.5px;white-space:nowrap;padding:4px 0}
@media (prefers-reduced-motion:reduce){.st-actions{transition:none}}
`

    function IconTree({ size = 15 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': 'true',
        style: { display: 'block' },
      },
      h('path', {
        d: 'M12 6.2V10M4.8 17.2V13h14.4v4.2M12 10v3',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      h('circle', { cx: 12, cy: 4.2, r: 2, stroke: 'currentColor', strokeWidth: 1.5 }),
      h('circle', { cx: 4.8, cy: 19.2, r: 2, stroke: 'currentColor', strokeWidth: 1.5 }),
      h('circle', { cx: 19.2, cy: 19.2, r: 2, stroke: 'currentColor', strokeWidth: 1.5 }))
    }

    function timestamp(ts) {
      const value = Number(ts)
      if (!Number.isFinite(value) || value <= 0) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString(undefined, {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    }

    function matches(node, needle) {
      if (needle === '') return true
      return `${node.title || ''} ${node.cwdLabel || ''} ${node.cwd || ''}`.toLowerCase().includes(needle)
    }

    function escapeRegex(text) {
      return String(text ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }

    function highlightSnippet(text, keywords) {
      const value = String(text ?? '')
      const terms = (keywords ?? [])
        .filter((term) => typeof term === 'string' && term.length > 0)
        .sort((left, right) => right.length - left.length)
        .map(escapeRegex)
      if (terms.length === 0 || value === '') return value
      const pattern = new RegExp(`(${terms.join('|')})`, 'giu')
      const parts = value.split(pattern)
      return parts.map((part, index) => (index % 2 === 1
        ? h('mark', { key: index, className: 'st-hit' }, part)
        : part))
    }

    function filterNode(node, needle) {
      const self = matches(node, needle)
      const children = node.children.map((child) => filterNode(child, needle)).filter(Boolean)
      if (!self && children.length === 0) return null
      return { ...node, children: self ? node.children : children }
    }

    function descendantIds(node, out = new Set()) {
      for (const child of node.children) {
        out.add(child.id)
        descendantIds(child, out)
      }
      return out
    }

    function NodeView(props) {
      const { node, depth, pending, noteFor, busy, t } = props
      const isTarget = pending !== null && pending.child !== node.id
      const editing = noteFor !== null && noteFor.child === node.id
      const meta = [timestamp(node.updatedAt), node.cwdLabel, node.running ? t('running') : '', !node.manual && node.parent ? t('forked') : '']
        .filter(Boolean)
        .join(' · ')
      return h('div', { className: `st-node${isTarget ? ' st-pickable' : ''}` },
        h('div', {
          className: 'st-row',
          onClick: isTarget ? () => props.chooseParent(node) : undefined,
        },
        h('div', { className: 'st-grow' },
          h('button', {
            type: 'button',
            className: 'st-title',
            title: node.title || t('untitled'),
            onClick: (event) => {
              event.stopPropagation()
              if (isTarget) props.chooseParent(node)
              else props.openSession(node.id)
            },
          }, (node.children.length > 0 ? '▾ ' : '') + (node.title || t('untitled'))),
          node.note ? h('div', { className: 'st-note' }, `↳ ${node.note}`) : null,
          isTarget ? h('div', { className: 'st-note' }, t('pickHint')) : null,
          h('div', { className: 'st-meta' }, meta)),
        pending !== null ? null : h('div', { className: 'st-actions' },
          h('button', {
            type: 'button',
            className: 'st-act',
            title: t('linkAction'),
            'aria-label': t('linkAction'),
            onClick: (event) => {
              event.stopPropagation()
              props.beginLink(node)
            },
          }, '⊕'),
          node.manual ? h('button', {
            type: 'button',
            className: 'st-act',
            title: t('editNote'),
            'aria-label': t('editNote'),
            onClick: (event) => {
              event.stopPropagation()
              props.editNote(node)
            },
          }, '✎') : null,
          node.manual ? h('button', {
            type: 'button',
            className: 'st-act',
            title: t('unlink'),
            'aria-label': t('unlink'),
            onClick: (event) => {
              event.stopPropagation()
              props.unlink(node)
            },
          }, '✕') : null)),
        editing ? h('div', { className: 'st-editor' },
          h('input', {
            className: 'st-input',
            value: noteFor.value,
            autoFocus: true,
            placeholder: t('notePlaceholder'),
            onChange: (event) => props.setNoteValue(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') props.saveNote()
              else if (event.key === 'Escape') props.cancelNote()
            },
          }),
          h('button', { type: 'button', className: 'st-btn', disabled: busy, onClick: props.saveNote }, t('save')),
          h('button', { type: 'button', className: 'st-btn', onClick: props.cancelNote }, t('skip'))) : null,
        node.children.length > 0 ? h('div', { className: 'st-kids' },
          node.children.map((child) => h(NodeView, { ...props, key: child.id, node: child, depth: depth + 1 }))) : null)
    }

    const SEARCH_FIELD_OPTIONS = [
      ['title', 'searchFieldTitle'],
      ['question', 'searchFieldQuestion'],
      ['answer', 'searchFieldAnswer'],
    ]
    function fieldLabel(t, field) {
      const option = SEARCH_FIELD_OPTIONS.find(([value]) => value === field)
      return option ? t(option[1]) : field
    }

    function Panel({ t, openSession, sessionApi }) {
      const open = useOpen()
      const [data, setData] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [textQuery, setTextQuery] = React.useState('')
      const [searching, setSearching] = React.useState(false)
      const [searchData, setSearchData] = React.useState(null)
      const [searchError, setSearchError] = React.useState('')
      const [searchFor, setSearchFor] = React.useState('')
      const [searchFields, setSearchFields] = React.useState(['title', 'question', 'answer'])
      const searchRun = React.useRef(0)
      const [pending, setPending] = React.useState(null)
      const [noteFor, setNoteFor] = React.useState(null)
      const [renaming, setRenaming] = React.useState(null)
      const [singlesOpen, setSinglesOpen] = React.useState(null)
      const [currentId, setCurrentId] = React.useState('')
      const [focusOpen, setFocusOpen] = React.useState(false)
      const [focusData, setFocusData] = React.useState(null)
      const [focusLoading, setFocusLoading] = React.useState(false)

      const load = React.useCallback(async (fresh = false) => {
        setLoading(true)
        try {
          setData(await call(fresh ? 'data?fresh=1' : 'data'))
          setError('')
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setLoading(false)
        }
      }, [])

      const resetSearchResult = () => {
        searchRun.current += 1
        setSearching(false)
        setSearchError('')
        setSearchData(null)
        setSearchFor('')
      }

      const updateTextQuery = (value) => {
        setTextQuery(value)
        resetSearchResult()
      }

      const toggleSearchField = (field) => {
        if (searchFields.length === 1 && searchFields.includes(field)) return
        setSearchFields((current) => (current.includes(field)
          ? current.filter((item) => item !== field)
          : SEARCH_FIELD_OPTIONS.map(([value]) => value).filter((value) => value === field || current.includes(value))))
        resetSearchResult()
      }

      const runSearch = async () => {
        const value = textQuery.trim()
        if (value === '') {
          setSearchData(null)
          setSearchError('')
          setSearchFor('')
          return
        }
        const run = searchRun.current + 1
        searchRun.current = run
        setSearching(true)
        setSearchError('')
        try {
          const next = await call(`search?q=${encodeURIComponent(value)}&fields=${encodeURIComponent(searchFields.join(','))}&limit=30`)
          if (searchRun.current !== run) return
          setSearchData(next)
          setSearchFor(value)
        } catch (failure) {
          if (searchRun.current !== run) return
          setSearchData(null)
          setSearchError(String(failure?.message ?? failure))
        } finally {
          if (searchRun.current === run) setSearching(false)
        }
      }

      React.useEffect(() => {
        if (!open) {
          setPending(null)
          setNoteFor(null)
          setRenaming(null)
          return undefined
        }
        let alive = true
        setLoading(true)
        call('data')
          .then((next) => {
            if (!alive) return
            setData(next)
            setError('')
          })
          .catch((failure) => {
            if (alive) setError(String(failure?.message ?? failure))
          })
          .finally(() => {
            if (alive) setLoading(false)
          })
        return () => {
          alive = false
        }
      }, [open])

      React.useEffect(() => {
        if (!open) {
          setFocusOpen(false)
          setFocusData(null)
          return undefined
        }
        const update = () => {
          setCurrentId(sessionApi?.current?.() ?? '')
        }
        update()
        const dispose = sessionApi?.subscribe?.(update)
        return () => {
          try {
            if (typeof dispose === 'function') dispose()
          } catch (error) {
            // the sessions service may already be torn down
          }
        }
      }, [open, sessionApi])

      React.useEffect(() => {
        if (!open) {
          setFocusLoading(false)
          return undefined
        }
        const key = currentId !== '' ? currentId : 'current'
        let alive = true
        setFocusLoading(true)
        call(`related?session=${encodeURIComponent(key)}&limit=15`)
          .then((next) => {
            if (!alive) return
            setFocusData(next)
            setFocusLoading(false)
          })
          .catch(() => {
            if (alive) setFocusLoading(false)
          })
        return () => {
          alive = false
        }
      }, [open, currentId])

      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (pending !== null) setPending(null)
          else if (noteFor !== null) setNoteFor(null)
          else if (renaming !== null) setRenaming(null)
          else setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [open, pending, noteFor, renaming])

      const apply = async (body) => {
        setBusy(true)
        try {
          const next = await call('apply', body)
          setData(next)
          setError('')
          return next
        } catch (failure) {
          setError(String(failure?.message ?? failure))
          return null
        } finally {
          setBusy(false)
        }
      }

      const beginLink = (node) => {
        setError('')
        setPending({ child: node.id, title: node.title || t('untitled') })
      }

      const chooseParent = async (target) => {
        if (pending === null) return
        const childNode = findNode(data, pending.child)
        const blocked = childNode ? descendantIds(childNode) : new Set()
        if (target.id === pending.child) return
        if (blocked.has(target.id)) {
          setError(t('cycleError'))
          return
        }
        const result = await apply({ op: 'link', child: pending.child, parent: target.id })
        if (result === null) return
        setPending(null)
        setNoteFor({ child: pending.child, value: '' })
      }

      const linkSuggestion = async (tip) => {
        const childNode = findNode(data, tip.from)
        const blocked = childNode ? descendantIds(childNode) : new Set()
        if (blocked.has(tip.to)) {
          setError(t('cycleError'))
          return
        }
        const result = await apply({ op: 'link', child: tip.from, parent: tip.to })
        if (result === null) return
        setNoteFor({ child: tip.from, value: '' })
      }

      const linkRelated = async (item) => {
        const selfId = currentId !== '' ? currentId : (focusData?.sessionId ?? '')
        if (selfId === '') return
        const currentNode = findNode(data, selfId)
        const targetNewer = Number(item.updatedAt) > Number(currentNode?.updatedAt ?? focusData?.updatedAt ?? 0)
        const child = targetNewer ? item.id : selfId
        const parent = targetNewer ? selfId : item.id
        const result = await apply({ op: 'link', child, parent })
        if (result === null) return
        setFocusOpen(true)
        try {
          setFocusData(await call(`related?session=${encodeURIComponent(selfId)}&limit=15`))
        } catch (error) {
          // keep the old list; the next open refreshes it
        }
      }

      const saveNote = async () => {
        if (noteFor === null) return
        const result = await apply({ op: 'note', child: noteFor.child, note: noteFor.value })
        if (result !== null) setNoteFor(null)
      }

      const unlink = async (node) => {
        await apply({ op: 'unlink', child: node.id })
      }

      const editNote = (node) => {
        setNoteFor({ child: node.id, value: node.note || '' })
      }

      const renameGroup = async () => {
        if (renaming === null) return
        const result = await apply({ op: 'group', id: renaming.rootId, title: renaming.value })
        if (result !== null) setRenaming(null)
      }

      if (!open) return null

      const groups = data?.groups ?? []
      const singles = data?.singles ?? []
      const needle = query.trim().toLowerCase()
      const shownGroups = needle === ''
        ? groups
        : groups
          .map((group) => {
            const root = filterNode(group.root, needle)
            return root === null ? null : { ...group, root }
          })
          .filter(Boolean)
      const shownSingles = needle === '' ? singles : singles.filter((node) => matches(node, needle))
      const showSingles = needle !== '' || (singlesOpen ?? groups.length === 0)
      const stats = data?.stats
      const focusCandidates = focusData?.candidates ?? []
      const focusName = focusData?.title || (findNode(data, currentId)?.title ?? '') || t('untitled')
      const focusFallback = currentId === '' && (focusData?.sessionId ?? '') !== ''
      const showFocus = currentId !== '' || (focusData?.sessionId ?? '') !== ''

      const nodeProps = {
        t,
        pending,
        noteFor,
        busy,
        chooseParent,
        openSession,
        beginLink,
        unlink,
        editNote,
        saveNote,
        cancelNote: () => setNoteFor(null),
        setNoteValue: (value) => setNoteFor((current) => (current === null ? current : { ...current, value })),
      }

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', {
          className: 'st-backdrop',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget) setOpen(false)
          },
        },
        h('aside', { className: 'st-panel', role: 'dialog', 'aria-label': t('title') },
          h('div', { className: 'st-head' },
            h('div', { className: 'st-grow' },
              h('h2', null, t('title')),
              h('div', { className: 'st-sub' },
                data === null
                  ? t('subtitle')
                  : data.available === false
                    ? t('unreachable')
                    : `${stats.linked} ${t('linked')} / ${stats.sessions} · ${stats.groups} ${t('groups')}`)),
            h('button', {
              type: 'button',
              className: 'st-act',
              title: t('close'),
              'aria-label': t('close'),
              onClick: () => setOpen(false),
            }, '✕')),
          h('div', { className: 'st-toolbar' },
            h('input', {
              className: 'st-input',
              value: query,
              placeholder: t('searchPlaceholder'),
              'aria-label': t('searchPlaceholder'),
              onChange: (event) => setQuery(event.target.value),
            }),
            h('button', {
              type: 'button',
              className: 'st-btn',
              disabled: loading || busy,
              onClick: () => load(true),
            }, loading ? t('loading') : t('refresh'))),
          h('div', { className: 'st-searchbar' },
            h('input', {
              className: 'st-input',
              value: textQuery,
              placeholder: t('contentSearchPlaceholder'),
              'aria-label': t('contentSearchPlaceholder'),
              onChange: (event) => updateTextQuery(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  runSearch()
                }
              },
            }),
            h('button', {
              type: 'button',
              className: 'st-btn',
              disabled: searching || textQuery.trim() === '',
              onClick: runSearch,
            }, searching ? t('searching') : t('searchContent'))),
          h('div', { className: 'st-search-scope', role: 'group', 'aria-label': t('searchFieldsLabel') },
            h('span', { className: 'st-search-scope-label' }, `${t('searchFieldsLabel')}：`),
            SEARCH_FIELD_OPTIONS.map(([field, key]) => h('label', {
              key: field,
              className: 'st-scope-item',
              'data-locked': searchFields.length === 1 && searchFields.includes(field) ? 'true' : 'false',
            },
            h('input', {
              type: 'checkbox',
              checked: searchFields.includes(field),
              disabled: searchFields.length === 1 && searchFields.includes(field),
              onChange: () => toggleSearchField(field),
            }),
            t(key)))),
          pending !== null ? h('div', { className: 'st-banner' },
            h('span', { className: 'st-grow' }, `${t('pickBanner')}「${pending.title}」`),
            h('button', { type: 'button', className: 'st-btn', onClick: () => setPending(null) }, t('cancel'))) : null,
          h('div', { className: 'st-body' },
            searching ? h('div', { className: 'st-search-results', role: 'status' },
              h('div', { className: 'st-search-head' }, t('searching')),
              h('div', { className: 'st-search-note' }, t('searchNote'))) : null,
            searchError !== '' ? h('div', { className: 'st-error' }, searchError) : null,
            !searching && searchData !== null && searchFor === textQuery.trim()
              ? h('div', { className: 'st-search-results', role: 'region', 'aria-label': t('searchResults') },
                h('div', { className: 'st-search-head' },
                  h('span', { className: 'st-grow', title: `${t('searchResults')}：${searchData.keywords.join(' + ')}` },
                    `${t('searchResults')}：${searchData.keywords.join(' + ')}`),
                  h('span', { className: 'st-search-count' },
                    `${searchData.results.length}/${searchData.total}${searchData.failed > 0 ? ` · ${searchData.failed}${t('searchFailed')}` : ''}`)),
                searchData.results.length === 0
                  ? h('div', { className: 'st-caption' }, t('searchEmpty'))
                  : searchData.results.map((item) => h('div', { className: 'st-search-row', key: item.id },
                    h('button', {
                      type: 'button',
                      className: 'st-title',
                      title: item.title || t('untitled'),
                      onClick: () => openSession(item.id),
                    }, item.title || t('untitled')),
                    h('div', { className: 'st-meta' }, [
                      timestamp(item.updatedAt),
                      item.cwdLabel,
                      item.running ? t('running') : '',
                      `${item.hits} ${t('searchHits')}（${(searchData.fields ?? []).map((field) => `${fieldLabel(t, field)}×${item.fieldHits?.[field] ?? 0}`).join(' · ')}）`,
                    ].filter(Boolean).join(' · ')),
                    h('div', { className: 'st-snippet' },
                      item.snippetField ? h('span', { className: 'st-snippet-field' }, `${fieldLabel(t, item.snippetField)}：`) : null,
                      highlightSnippet(item.snippet, searchData.keywords)))),
                h('div', { className: 'st-search-note' }, t('searchNote')))
              : null,
            error !== '' ? h('div', { className: 'st-error' }, error) : null,
            showFocus ? h('div', { className: 'st-focus' },
              h('button', {
                type: 'button',
                className: 'st-focus-head',
                'aria-expanded': focusOpen,
                onClick: () => setFocusOpen(!focusOpen),
              },
              h('span', { className: 'st-focus-name', title: focusName },
                `${t('focusTitle')}「${focusName}」${focusFallback ? ` ${t('focusFallback')}` : ''}`),
              h('span', { className: 'st-focus-count' },
                focusLoading ? t('focusLoading') : `${focusCandidates.length} ${t('focusRelated')}`),
              h('span', { className: 'st-focus-caret' }, focusOpen ? '▾' : '▸')),
              focusOpen ? h('div', { className: 'st-focus-list' },
                h('div', { className: 'st-focus-hint' }, t('focusNote')),
                focusLoading && focusCandidates.length === 0
                  ? h('div', { className: 'st-caption' }, t('focusLoading'))
                  : null,
                !focusLoading && focusData !== null && focusCandidates.length === 0
                  ? h('div', { className: 'st-caption' }, t('focusEmpty'))
                  : null,
                focusCandidates.map((item) => h('div', {
                  className: 'st-focus-row',
                  key: item.id,
                  role: 'button',
                  tabIndex: 0,
                  title: t('focusOpen'),
                  onClick: () => openSession(item.id),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openSession(item.id)
                    }
                  },
                },
                h('div', { className: 'st-focus-grow' },
                  h('span', { className: 'st-title' }, item.title || t('untitled')),
                  h('div', { className: 'st-meta' }, [timestamp(item.updatedAt), item.cwdLabel, item.running ? t('running') : ''].filter(Boolean).join(' · ')),
                  (item.reasons ?? []).length > 0 ? h('div', { className: 'st-focus-why' }, item.reasons.join('；')) : null),
                item.linked
                  ? h('span', { className: 'st-focus-linked' }, t('focusLinked'))
                  : h('button', {
                    type: 'button',
                    className: 'st-btn',
                    disabled: busy,
                    onClick: (event) => {
                      event.stopPropagation()
                      linkRelated(item)
                    },
                  }, t('focusLink')))))
              : null)
              : null,
            data === null && loading ? h('div', { className: 'st-caption' }, t('loading')) : null,
            data !== null && data.available === false ? h('div', { className: 'st-caption' }, t('unreachable')) : null,
            data !== null && data.available !== false && groups.length === 0 && singles.length === 0
              ? h('div', { className: 'st-caption' }, t('empty'))
              : null,
            data !== null && data.available !== false && (data.suggestions ?? []).length > 0
              ? h('div', { className: 'st-refs' },
                h('div', { className: 'st-refs-head' },
                  h('span', null, t('refsTitle')),
                  h('span', { className: 'st-refs-hint' }, t('refsHint'))),
                (data.suggestions ?? []).slice(0, 5).map((tip) => h('div', {
                  className: 'st-ref-row',
                  key: `${tip.from}|${tip.to}`,
                },
                h('button', {
                  type: 'button',
                  className: 'st-btn',
                  disabled: busy,
                  onClick: () => (tip.kind === 'lookup' ? openSession(tip.to) : linkSuggestion(tip)),
                }, tip.kind === 'lookup' ? t('refsOpen') : t('refsLink')),
                h('span', {
                  className: 'st-ref-text',
                  title: `${tip.fromTitle || t('untitled')} → ${tip.toTitle || t('untitled')}`,
                }, tip.kind === 'lookup'
                  ? `「${tip.fromTitle || t('untitled')}」${t('refsLookup')}「${tip.toTitle || t('untitled')}」×${tip.w}`
                  : `「${tip.fromTitle || t('untitled')}」${t('refsMention')}「${tip.toTitle || t('untitled')}」${tip.w}${t('refsPoints')}`))))
              : null,
            shownGroups.map((group) => h('div', { key: group.rootId, className: 'st-group' },
              h('div', { className: 'st-group-head' },
                renaming !== null && renaming.rootId === group.rootId
                  ? h(React.Fragment, null,
                    h('input', {
                      className: 'st-input',
                      value: renaming.value,
                      autoFocus: true,
                      placeholder: group.title || t('untitledGroup'),
                      onChange: (event) => setRenaming({ rootId: group.rootId, value: event.target.value }),
                      onKeyDown: (event) => {
                        if (event.key === 'Enter') renameGroup()
                        else if (event.key === 'Escape') setRenaming(null)
                      },
                    }),
                    h('button', { type: 'button', className: 'st-btn', disabled: busy, onClick: renameGroup }, t('save')))
                  : h(React.Fragment, null,
                    h('span', { className: 'st-group-name' }, group.title || t('untitledGroup')),
                    h('button', {
                      type: 'button',
                      className: 'st-act',
                      title: t('renameGroup'),
                      'aria-label': t('renameGroup'),
                      onClick: () => setRenaming({ rootId: group.rootId, value: group.title }),
                    }, '✎'),
                    h('span', { className: 'st-group-count' }, `${group.size}`))),
              h(NodeView, { ...nodeProps, node: group.root, depth: 0 }))),
            shownSingles.length > 0 ? h('div', null,
              h('div', { className: 'st-divider' },
                h('button', {
                  type: 'button',
                  className: 'st-act',
                  title: t('unlinked'),
                  'aria-label': t('unlinked'),
                  onClick: () => setSinglesOpen(!showSingles),
                }, showSingles ? '▾' : '▸'),
                h('span', null, `${t('unlinked')} ${shownSingles.length}`)),
              showSingles
                ? shownSingles.map((node) => h(NodeView, { ...nodeProps, key: node.id, node, depth: 0 }))
                : null) : null,
            data !== null && data.available !== false && groups.length === 0 && singles.length > 0
              ? h('div', { className: 'st-caption' }, t('emptyHint'))
              : null),
          h('div', { className: 'st-foot' }, t('tip')))))
    }

    function findNode(data, id) {
      const stack = [...(data?.groups ?? []).map((group) => group.root), ...(data?.singles ?? [])]
      while (stack.length > 0) {
        const node = stack.pop()
        if (node.id === id) return node
        for (const child of node.children) stack.push(child)
      }
      return null
    }

    function FooterAction({ t }) {
      const open = useOpen()
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('button', {
          type: 'button',
          className: 'st-footbtn',
          title: t('label'),
          'aria-label': t('label'),
          'aria-expanded': open,
          onClick: () => setOpen(!store.open),
        }, h(IconTree, { size: 16 })))
    }

    const inject = ['slots', 'locale', 'sessions']

    function workspaceService(ctx) {
      try {
        const service = ctx.get?.('uiWorkspace')
        if (service && typeof service.openSession === 'function') return service
      } catch (error) {
        // A missing client service is not fatal: the drawer still renders.
      }
      return null
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, 'zh', zh), 'session-tree: zh dictionary')
      ctx.effect(() => ctx.locale.register(NS, 'en', en), 'session-tree: en dictionary')

      const translate = ctx.locale.bind(NS)
      const t = (key) => {
        try {
          const value = translate(key)
          return typeof value === 'string' && value.length > 0 && value !== key ? value : (fallback[key] ?? key)
        } catch (error) {
          return fallback[key] ?? key
        }
      }

      const openSession = (id) => {
        try {
          workspaceService(ctx)?.openSession(id)
        } catch (error) {
          console.warn('[session-tree] openSession failed', error)
        }
        setOpen(false)
      }

      const footer = () => h(FooterAction, { t })
      const sessionApi = {
        current: () => {
          try {
            const byId = ctx.sessions?.list?.getSnapshot?.()?.byId
            if (!byId) return ''
            for (const row of Object.values(byId)) {
              if (row !== undefined && (row.retainedBy?.mainView ?? 0) > 0) return String(row.id ?? '')
            }
          } catch (error) {
            // treat an unavailable sessions service as "no open session"
          }
          return ''
        },
        subscribe: (listener) => {
          try {
            const dispose = ctx.sessions?.list?.subscribe?.(listener)
            return typeof dispose === 'function' ? dispose : () => {}
          } catch (error) {
            return () => {}
          }
        },
      }
      const panel = () => h(Panel, { t, openSession, sessionApi })

      ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
        name: 'sidebar.footer.action',
        id: 'session-tree',
        order: 40,
        label: () => t('label'),
        locale: NS,
      }, footer))

      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'session-tree-panel',
        order: 60,
        locale: NS,
      }, panel))
    }

    const module = { exports: {} }
    module.exports = { apply, inject }
    return module.exports
  },
})
