import { useEffect, useState, useCallback, useRef } from 'react'
import {
  Check,
  Calendar,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
  Search,
  RefreshCw,
  Pencil,
  X,
  Loader2
} from 'lucide-react'
import clsx from 'clsx'
import { API_BASE, authFetch } from '../services/api'
import { SignalHero } from '../components/SignalHero'
import { connectAuthSSE } from '../services/authSSE'
import { downloadIcs } from '../utils/ics'
import { localDateString, parseLocalDate } from '../utils/dates'

interface ActionItem {
  id: string
  messageId: string | null
  title: string
  description: string | null
  sender: string
  chatName: string | null
  priority: 'urgent' | 'high' | 'medium' | 'low'
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled'
  category: 'work' | 'study' | 'personal' | 'urgent' | 'other'
  dueDate: string | null
  dueTime: string | null
  recurrence?: 'daily' | 'weekly' | null
  tags: string[]
  originalMessage: string
  aiConfidence: number
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

function formatDueDate(dueDate: string | null): string {
  if (!dueDate) return ''

  const today = localDateString()
  const tomorrow = localDateString(new Date(Date.now() + 86400000))

  if (dueDate === today) return 'Today'
  if (dueDate === tomorrow) return 'Tomorrow'
  return parseLocalDate(dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function isOverdue(dueDate: string | null): boolean {
  if (!dueDate) return false
  return dueDate < localDateString()
}

export default function ActionItems() {
  const [items, setItems] = useState<ActionItem[]>([])
  const [fetchError, setFetchError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'pending' | 'in_progress' | 'completed'>('all')
  const [priorityFilter, setPriorityFilter] = useState<string>('all')
  const [tagFilter, setTagFilter] = useState<string>('')
  const [savedSearches, setSavedSearches] = useState<{ name: string; search: string; filter: string; priority: string }[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('mindline-saved-searches') || '[]')
    } catch { return [] }
  })
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set())
  const [selectMode, setSelectMode] = useState(false)
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list')
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
  const [calSelectedDay, setCalSelectedDay] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  // User-facing failure/validation feedback: the write surface previously
  // failed silently — console-only errors and blocked-but-unexplained submits
  // are indistinguishable from dead buttons.
  const [writeError, setWriteError] = useState<string | null>(null)
  const [titleError, setTitleError] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [confirmBulk, setConfirmBulk] = useState(false)
  const [editingItem, setEditingItem] = useState<ActionItem | null>(null)

  // Dialog behavior for the edit/new task modals (WCAG dialog pattern):
  // Escape closes whichever is open; focus moves into the panel on open.
  const anyModalOpen = editingItem !== null || showAddModal
  useEffect(() => {
    if (!anyModalOpen) return undefined
    const frame = requestAnimationFrame(() => {
      const panel = document.querySelector('[role="dialog"]')
      if (!panel) return
      const focusable = panel.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])')
      ;((focusable || panel) as HTMLElement).focus()
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        if (editingItem) setEditingItem(null)
        if (showAddModal) closeAddModal()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
    }
  }, [anyModalOpen, editingItem, showAddModal])
  const [editForm, setEditForm] = useState<{
    title: string; description: string;
    priority: ActionItem['priority']; category: ActionItem['category'];
    dueDate: string; recurrence: '' | 'daily' | 'weekly'; tags: string;
  }>({ title: '', description: '', priority: 'medium', category: 'other', dueDate: '', recurrence: '', tags: '' })
  const [cmdHintDismissed, setCmdHintDismissed] = useState(() => {
    try { return !!localStorage.getItem('mindline_cmd_hint_dismissed') } catch { return true }
  })
  const [newItem, setNewItem] = useState({
    title: '',
    description: '',
    priority: 'medium' as const,
    category: 'other' as const,
    dueDate: '',
    recurrence: '' as '' | 'daily' | 'weekly',
    tags: ''
  })

  const persistSearches = (next: { name: string; search: string; filter: string; priority: string }[]) => {
    setSavedSearches(next)
    try { localStorage.setItem('mindline-saved-searches', JSON.stringify(next)) } catch { /* storage may be unavailable */ }
  }

  const [namingSearch, setNamingSearch] = useState(false)
  const [searchName, setSearchName] = useState('')

  const saveCurrentSearch = () => {
    if (!search.trim() && filter === 'all' && priorityFilter === 'all') return
    setSearchName(search.trim() || `${filter} / ${priorityFilter}`)
    setNamingSearch(true)
  }

  const confirmSaveSearch = () => {
    const name = searchName.trim()
    if (!name) { setNamingSearch(false); return }
    const next = [...savedSearches.filter(sv => sv.name !== name), { name, search, filter, priority: priorityFilter }]
    persistSearches(next.slice(0, 20))
    setNamingSearch(false)
  }

  const applySavedSearch = (sv: { search: string; filter: string; priority: string }) => {
    setSearch(sv.search)
    setFilter(sv.filter as any)
    setPriorityFilter(sv.priority)
  }

  const deleteSavedSearch = (name: string) => {
    persistSearches(savedSearches.filter(sv => sv.name !== name))
  }

  const fetchItems = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (filter !== 'all') params.set('status', filter)
      if (priorityFilter !== 'all') params.set('priority', priorityFilter)
      if (search) params.set('search', search)
      if (tagFilter) params.set('tag', tagFilter)

      const res = await authFetch(`${API_BASE}/actions?${params}`)
      const json = await res.json()
      if (json.success) {
        setItems(json.data)
        setFetchError(false)
      } else {
        setFetchError(true)
      }
    } catch (err) {
      console.error('Failed to fetch actions:', err)
      setFetchError(true)
    } finally {
      setLoading(false)
    }
  }, [filter, priorityFilter, search, tagFilter])


  const fetchItemsRef = useRef(fetchItems)
  useEffect(() => {
    fetchItemsRef.current = fetchItems
  }, [fetchItems])

  useEffect(() => {
    fetchItems()
  }, [fetchItems])

  // SSE for real-time updates
  useEffect(() => {
    const connection = connectAuthSSE(`${API_BASE}/actions/stream`, (eventName, data) => {
      if (eventName === 'connected') {
        // Event frames are not replayed after a disconnect. The stream's
        // connected frame is the safe reconciliation point for any mutations
        // missed while the browser or network was away.
        void fetchItemsRef.current()
        return
      }
      if (eventName === 'created') {
        const item = JSON.parse(data)
        setItems(prev => [item, ...prev])
      } else if (eventName === 'updated') {
        const item = JSON.parse(data)
        setItems(prev => prev.map(i => i.id === item.id ? item : i))
      } else if (eventName === 'deleted') {
        const { id } = JSON.parse(data)
        setItems(prev => prev.filter(i => i.id !== id))
      }
    })

    return () => connection.close()
  }, [])

  const toggleComplete = async (item: ActionItem) => {
    try {
      const newStatus = item.status === 'completed' ? 'pending' : 'completed'
      const res = await authFetch(`${API_BASE}/actions/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus })
      })
      if (res.ok) {
        const json = await res.json()
        // Apply recurrence results directly from the PATCH response instead of
        // depending solely on the SSE stream — realtime delivery can degrade
        // through proxies and throttled tabs, but this response is certain.
        setItems(prev => {
          let next = prev.map(i => i.id === item.id ? json.data : i)
          if (json.spawned?.id && !next.some(i => i.id === json.spawned.id)) {
            next = [json.spawned, ...next]
          }
          if (Array.isArray(json.despawned) && json.despawned.length) {
            next = next.filter(i => !json.despawned.includes(i.id))
          }
          return next
        })
      }
    } catch (err) {
      console.error('Failed to update:', err)
    }
  }

  // Removed unused updateStatus function

  const deleteItem = async (id: string) => {
    try {
      const res = await authFetch(`${API_BASE}/actions/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        setWriteError('Could not delete this item — the server refused. Please try again.')
        return
      }
      setItems(prev => prev.filter(i => i.id !== id))
      setConfirmDeleteId(null)
    } catch (err) {
      console.error('Failed to delete:', err)
      setWriteError('Could not delete this item — please check your connection and try again.')
    }
  }

  const openEdit = (item: ActionItem) => {
    setEditForm({
      title: item.title || '',
      description: item.description || '',
      priority: item.priority || 'medium',
      category: item.category || 'other',
      dueDate: item.dueDate || '',
      recurrence: item.recurrence || '',
      tags: (item.tags || []).join(', '),
    })
    setEditingItem(item)
  }

  // Synchronous mutation latches — rapid double-clicks pass state-only
  // checks before the async handler's first await; duplicates of create/
  // save are not idempotent.
  const saveEditRef = useRef(false)
  const createItemRef = useRef(false)

  const saveEdit = async () => {
    if (!editingItem) return
    if (!editForm.title.trim()) {
      setTitleError(true)
      return
    }
    setTitleError(false)
    if (saveEditRef.current) return
    saveEditRef.current = true
    try {
      const res = await authFetch(`${API_BASE}/actions/${editingItem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editForm.title.trim(),
          description: editForm.description || null,
          priority: editForm.priority,
          category: editForm.category,
          dueDate: editForm.dueDate || null,
          recurrence: editForm.recurrence || null,
          tags: editForm.tags.split(',').map((t: string) => t.trim()).filter(Boolean).slice(0, 12),
        })
      })
      if (res.ok) {
        const json = await res.json()
        setItems(prev => prev.map(i => i.id === editingItem.id ? json.data : i))
        setEditingItem(null)
      }
      else {
        setWriteError('Could not save your changes — the server refused. Please try again.')
      }
    } catch (err) {
      console.error('Failed to save changes:', err)
      setWriteError('Could not save your changes — please check your connection and try again.')
    } finally {
      saveEditRef.current = false
    }
  }

  const createItem = async () => {
    if (!newItem.title.trim()) {
      setTitleError(true)
      return
    }
    setTitleError(false)
    if (createItemRef.current) return
    createItemRef.current = true
    try {
      const res = await authFetch(`${API_BASE}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...newItem,
          recurrence: newItem.recurrence || null,
          tags: newItem.tags.split(',').map((t: string) => t.trim()).filter(Boolean).slice(0, 12),
        })
      })
      if (res.ok) {
        // Refetch instead of prepending: filtering is server-side, and a new
        // item that does not match the active search/priority/tag filter must
        // not appear in the filtered list.
        fetchItems()
        setShowAddModal(false)
        setNewItem({ title: '', description: '', priority: 'medium', category: 'other', dueDate: '', recurrence: '', tags: '' })
      }
      else {
        setWriteError('Could not save the task — the server refused. Please try again.')
      }
    } catch (err) {
      console.error('Failed to save task:', err)
      setWriteError('Could not save the task — please check your connection and try again.')
    } finally {
      createItemRef.current = false
    }
  }

  const closeAddModal = () => {
    // Closing without saving must discard the draft: Escape/Cancel/x previously
    // left stale content that silently pre-filled the next task (surfaced by
    // the browser-driven verification lane) — an accidental-wrong-content hazard.
    setShowAddModal(false)
    setNewItem({ title: '', description: '', priority: 'medium', category: 'other', dueDate: '', recurrence: '', tags: '' })
  }

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const exitSelectMode = () => {
    setSelectMode(false)
    setSelectedIds(new Set())
  }

  const bulkComplete = async () => {
    setBulkBusy(true)
    try {
      const results = await Promise.allSettled([...selectedIds].map(id =>
        authFetch(`${API_BASE}/actions/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'completed' })
        })
      ))
      const done = new Set([...selectedIds].filter((_, i) => results[i].status === 'fulfilled' && (results[i] as PromiseFulfilledResult<Response>).value.ok))
      setItems(prev => prev.map(i => done.has(i.id) ? { ...i, status: 'completed' as const } : i))
      exitSelectMode()
    } finally {
      setBulkBusy(false)
    }
  }

  const bulkDelete = async () => {
    setBulkBusy(true)
    try {
      const results = await Promise.allSettled([...selectedIds].map(id =>
        authFetch(`${API_BASE}/actions/${id}`, { method: 'DELETE' })
      ))
      const done = new Set([...selectedIds].filter((_, i) => results[i].status === 'fulfilled' && (results[i] as PromiseFulfilledResult<Response>).value.ok))
      setItems(prev => prev.filter(i => !done.has(i.id)))
      const failed = selectedIds.size - done.size
      if (failed > 0) {
        setWriteError(`Could not delete ${failed} of ${selectedIds.size} item${selectedIds.size !== 1 ? 's' : ''} — the rest were deleted. Please try again.`)
      }
      exitSelectMode()
      setConfirmBulk(false)
    } finally {
      setBulkBusy(false)
    }
  }

  const editTags = async (item: ActionItem, tags: string[]) => {
    try {
      const res = await authFetch(`${API_BASE}/actions/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags })
      })
      if (res.ok) {
        const json = await res.json()
        setItems(prev => prev.map(i => i.id === item.id ? json.data : i))
      }
    } catch (err) {
      console.error('Failed to update tags:', err)
    }
  }

  const toggleExpand = (id: string) => {
    setExpandedItems(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const filteredItems = items

  // Within a priority group, what matters next is what's due soonest — overdue
  // first, then ascending due date, undated items last. String comparison is
  // correct because dates are ISO YYYY-MM-DD.
  const byDueDate = (a: ActionItem, b: ActionItem) => {
    if (a.dueDate && b.dueDate) return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0
    if (a.dueDate) return -1
    if (b.dueDate) return 1
    return 0
  }

  // Group by priority for better visualization
  const groupedItems = {
    urgent: filteredItems.filter(i => i.priority === 'urgent' && i.status !== 'completed').sort(byDueDate),
    high: filteredItems.filter(i => i.priority === 'high' && i.status !== 'completed').sort(byDueDate),
    medium: filteredItems.filter(i => i.priority === 'medium' && i.status !== 'completed').sort(byDueDate),
    low: filteredItems.filter(i => i.priority === 'low' && i.status !== 'completed').sort(byDueDate),
    completed: filteredItems.filter(i => i.status === 'completed')
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[60vh]">
        <RefreshCw className="w-5 h-5 text-[var(--text-muted)] animate-spin" />
      </div>
    )
  }

  return (
    <div className="max-w-5xl">
      <SignalHero
        eyebrow="Tasks"
        title="Commitments extracted from your messages."
        description="Each task stays linked to the sender, deadline and message evidence that created it."
        accent="violet"
      />

      <div className="flex items-center justify-end mb-4 flex-wrap gap-2">
        <button
          onClick={() => {
            const withDates = items.filter((i) => i.dueDate)
            if (!withDates.length) return
            downloadIcs(withDates.map((i) => ({
              id: i.id,
              title: i.title,
              description: i.description || undefined,
              dueDate: i.dueDate as string,
              priority: i.priority,
              status: i.status,
            })))
          }}
          className="notion-btn text-sm"
          title="Download items with due dates as an .ics calendar file"
        >
          Export .ics
        </button>
        <button
          onClick={() => setViewMode(viewMode === 'list' ? 'calendar' : 'list')}
          className="notion-btn text-sm"
        >
          {viewMode === 'list' ? 'Calendar' : 'List'}
        </button>
        <button
          onClick={() => selectMode ? exitSelectMode() : setSelectMode(true)}
          className="notion-btn text-sm"
        >
          {selectMode ? 'Cancel' : 'Select'}
        </button>
        <button
          onClick={() => setShowAddModal(true)}
          className="notion-btn notion-btn-filled flex items-center gap-1.5 text-sm"
        >
          <Plus className="w-4 h-4" />
          New
        </button>
      </div>
      {/* WhatsApp command discovery — one-time dismissible hint */}
      {!cmdHintDismissed && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-[var(--border-light)] bg-[var(--bg-secondary)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
          <span className="flex-1">
            Tip: message yourself on WhatsApp to manage tasks without opening this app —
            <span className="font-mono"> tasks</span> lists what's pending,
            <span className="font-mono"> done &lt;name&gt;</span> completes one.
          </span>
          <button
            onClick={() => { localStorage.setItem('mindline_cmd_hint_dismissed', '1'); setCmdHintDismissed(true); }}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            aria-label="Dismiss tip"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}


      {/* Search & Filters */}
      <div className="flex items-center gap-3 mb-6 flex-wrap">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
          <input
            type="text"
            placeholder="Search..."
            aria-label="Search tasks"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="notion-input pl-9 w-full"
            style={{ paddingLeft: '2.25rem' }}
          />
        </div>
        <select
          value={filter}
          aria-label="Filter tasks by status"
          onChange={(e) => setFilter(e.target.value as any)}
          className="notion-input text-sm"
          style={{ width: 'auto' }}
        >
          <option value="all">All statuses</option>
          <option value="pending">Pending</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
        </select>
        <select
          value={priorityFilter}
          aria-label="Filter tasks by priority"
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="notion-input text-sm"
          style={{ width: 'auto' }}
        >
          <option value="all">All Priority</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        {tagFilter && (
          <span className="flex items-center gap-1 px-2 py-1 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 text-xs font-medium">
            #{tagFilter}
            <button
              type="button"
              onClick={() => setTagFilter('')}
              aria-label="Clear tag filter"
              className="hover:text-indigo-900 dark:hover:text-indigo-200"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        )}
        <button
          onClick={fetchItems}
          aria-label="Refresh tasks"
          className="p-1.5 rounded hover:bg-[var(--bg-hover)] transition-colors"
        >
          <RefreshCw className="w-4 h-4 text-[var(--text-muted)]" />
        </button>
      </div>

      {/* Saved searches */}
      {(savedSearches.length > 0 || search.trim() || filter !== 'all' || priorityFilter !== 'all') && (
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {savedSearches.map(sv => {
            const active = sv.search === search && sv.filter === filter && sv.priority === priorityFilter
            return (
              <span key={sv.name} className={clsx(
                'inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full border transition-colors',
                active
                  ? 'border-indigo-400 bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400'
                  : 'border-[var(--border-medium)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
              )}>
                <button onClick={() => applySavedSearch(sv)} className="font-medium">{sv.name}</button>
                <button onClick={() => deleteSavedSearch(sv.name)} className="opacity-60 hover:opacity-100" aria-label={`Delete saved search ${sv.name}`}>&times;</button>
              </span>
            )
          })}
          {namingSearch ? (
            <span className="inline-flex items-center gap-1">
              <input
                autoFocus
                value={searchName}
                onChange={(e) => setSearchName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') confirmSaveSearch(); if (e.key === 'Escape') setNamingSearch(false) }}
                placeholder="Search name"
                className="notion-input text-xs px-2 py-1 w-32"
              />
              <button onClick={confirmSaveSearch} className="text-xs px-2 py-1 rounded-full border border-[var(--border-medium)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">Save</button>
              <button onClick={() => setNamingSearch(false)} className="text-xs px-1.5 py-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] rounded-full" aria-label="Cancel">&times;</button>
            </span>
          ) : (
            <button
              onClick={saveCurrentSearch}
              className="text-xs px-2 py-1 rounded-full border border-dashed border-[var(--border-medium)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              + Save current
            </button>
          )}
        </div>
      )}

      {/* Calendar View */}
      {viewMode === 'calendar' && (
        <CalendarView
          items={filteredItems}
          month={calMonth}
          onMonthChange={setCalMonth}
          selectedDay={calSelectedDay}
          onSelectDay={setCalSelectedDay}
          expandedItems={expandedItems}
          onToggleExpand={toggleExpand}
          onToggleComplete={toggleComplete}
          onDelete={(id) => setConfirmDeleteId(id)}
          onEditTags={editTags}
          onEdit={(item) => openEdit(item)}
        />
      )}

      {/* Action Items List */}
      {viewMode === 'list' && filteredItems.length === 0 ? (
        <div className="py-12 text-center">
          {fetchError ? (
            <div className="inline-flex flex-col items-center gap-2">
              <p className="text-[var(--text-muted)] text-sm">
                Couldn't load your action items — the server may be waking up or unreachable.
              </p>
              <button
                onClick={() => { setLoading(true); fetchItems() }}
                className="text-xs px-3 py-1.5 rounded-md border border-[var(--border-medium)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
              >
                Retry
              </button>
            </div>
          ) : (
            <p className="text-[var(--text-muted)] text-sm">
              No action items found.
            </p>
          )}
        </div>
      ) : viewMode === 'list' ? (
        <div>
          {/* Priority Sections */}
          {(['urgent', 'high', 'medium', 'low'] as const).map(priority => {
            const priorityItems = groupedItems[priority]
            if (priorityItems.length === 0) return null

            return (
              <div key={priority} className="mb-6">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] mb-2 uppercase tracking-wide">
                  <span className={clsx('priority-dot', `priority-${priority}`)} />
                  <span>{priority}</span>
                  <span>({priorityItems.length})</span>
                </div>
                <div className="border-l border-[var(--divider)] ml-1.5 pl-3">
                  {priorityItems.map((item) => (
                    <ActionItemRow
                      key={item.id}
                      item={item}
                      expanded={expandedItems.has(item.id)}
                      onToggleExpand={() => toggleExpand(item.id)}
                      onToggleComplete={() => toggleComplete(item)}
                      onDelete={() => setConfirmDeleteId(item.id)}
                    selectMode={selectMode}
                    selected={selectedIds.has(item.id)}
                    onToggleSelect={() => toggleSelect(item.id)}
                    onEditTags={(tags) => editTags(item, tags)}
                      onEdit={() => openEdit(item)}
                    onTagClick={(tag) => setTagFilter(tag)}
                    />
                  ))}
                </div>
              </div>
            )
          })}

          {/* Completed Section */}
          {filter !== 'pending' && filter !== 'in_progress' && groupedItems.completed.length > 0 && (
            <div className="mb-6">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] mb-2 uppercase tracking-wide">
                <Check className="w-3 h-3" />
                <span>Completed</span>
                <span>({groupedItems.completed.length})</span>
              </div>
              <div className="border-l border-[var(--divider)] ml-1.5 pl-3 opacity-50">
                {groupedItems.completed.slice(0, 5).map((item) => (
                  <ActionItemRow
                    key={item.id}
                    item={item}
                    expanded={expandedItems.has(item.id)}
                    onToggleExpand={() => toggleExpand(item.id)}
                    onToggleComplete={() => toggleComplete(item)}
                    onDelete={() => setConfirmDeleteId(item.id)}
                    selectMode={selectMode}
                    selected={selectedIds.has(item.id)}
                    onToggleSelect={() => toggleSelect(item.id)}
                    onEditTags={(tags) => editTags(item, tags)}
                      onEdit={() => openEdit(item)}
                    onTagClick={(tag) => setTagFilter(tag)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Bulk action bar */}
      {selectMode && selectedIds.size > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-4 py-2 rounded-lg shadow-lg border border-[var(--border-medium)] bg-[var(--bg-primary)]">
          <span className="text-sm text-[var(--text-primary)]">{selectedIds.size} selected</span>
          <button onClick={bulkComplete} disabled={bulkBusy} className="notion-btn text-sm flex items-center gap-1">
            {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            Complete
          </button>
          <button onClick={() => setConfirmBulk(true)} disabled={bulkBusy} className="notion-btn text-sm text-red-600 flex items-center gap-1">
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
          <button onClick={exitSelectMode} className="notion-btn text-sm">Cancel</button>
        </div>
      )}

      {writeError && (
        <div role="alert" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-2 px-4 py-2 rounded-lg shadow-lg border border-red-300 bg-red-50 text-red-800 text-sm max-w-md">
          <span>{writeError}</span>
          <button onClick={() => setWriteError(null)} aria-label="Dismiss error" className="font-medium underline shrink-0">Dismiss</button>
        </div>
      )}

      {/* Delete confirmation modal — replaces the native blocking confirm(),
          which automation and assistive contexts silently auto-dismiss (the
          delete then silently no-ops) and which is outside the design system */}
      {confirmBulk && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setConfirmBulk(false)}>
          <div role="dialog" aria-modal="true" aria-label="Confirm bulk deletion" className="bg-[var(--bg-primary)] border border-[var(--border-medium)] rounded-lg shadow-lg w-[calc(100%-2rem)] max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-medium text-[var(--text-primary)] mb-2">Delete {selectedIds.size} selected item{selectedIds.size !== 1 ? 's' : ''}?</h2>
            <p className="text-sm text-[var(--text-muted)] mb-4">This cannot be undone.</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmBulk(false)} className="notion-btn text-sm">Cancel</button>
              <button onClick={bulkDelete} className="notion-btn text-sm text-red-600 font-medium">Delete</button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteId && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setConfirmDeleteId(null)}>
          <div role="dialog" aria-modal="true" aria-label="Confirm deletion" className="bg-[var(--bg-primary)] border border-[var(--border-medium)] rounded-lg shadow-lg w-[calc(100%-2rem)] max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-medium text-[var(--text-primary)] mb-2">Delete this action item?</h2>
            <p className="text-sm text-[var(--text-muted)] mb-4">This cannot be undone.</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDeleteId(null)} className="notion-btn text-sm">Cancel</button>
              <button onClick={() => deleteItem(confirmDeleteId)} className="notion-btn text-sm text-red-600 font-medium">Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Modal */}
      {editingItem && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50" onClick={() => setEditingItem(null)}>
          <div role="dialog" aria-modal="true" aria-label="Edit task" tabIndex={-1} className="bg-[var(--bg-primary)] border border-[var(--border-medium)] rounded-lg shadow-lg w-[calc(100%-2rem)] max-w-md max-h-[calc(100vh-2rem)] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--divider)]">
              <h2 className="font-medium text-[var(--text-primary)]">Edit task</h2>
              <button onClick={() => setEditingItem(null)} aria-label="Close edit task" className="p-1 hover:bg-[var(--bg-hover)] rounded">
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="f-editForm-title" className="block text-xs text-[var(--text-muted)] mb-1">Title</label>
                {titleError && editingItem && (
                  <p className="text-xs text-red-500 mb-1" role="alert">A title is required — the task cannot be saved without one.</p>
                )}
                <input id="f-editForm-title"
                  type="text"
                  value={editForm.title}
                  onChange={(e) => { setTitleError(false); setEditForm({ ...editForm, title: e.target.value }); }}
                  className="notion-input w-full"
                  autoFocus
                />
              </div>
              <div>
                <label htmlFor="f-editForm-description" className="block text-xs text-[var(--text-muted)] mb-1">Description</label>
                <textarea id="f-editForm-description"
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  className="notion-input w-full resize-none"
                  rows={3}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="f-editForm-priority" className="block text-xs text-[var(--text-muted)] mb-1">Priority</label>
                  <select id="f-editForm-priority"
                    value={editForm.priority}
                    onChange={(e) => setEditForm({ ...editForm, priority: e.target.value as any })}
                    className="notion-input w-full"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="f-editForm-category" className="block text-xs text-[var(--text-muted)] mb-1">Category</label>
                  <select id="f-editForm-category"
                    value={editForm.category}
                    onChange={(e) => setEditForm({ ...editForm, category: e.target.value as any })}
                    className="notion-input w-full"
                  >
                    <option value="work">Work</option>
                    <option value="study">Study</option>
                    <option value="personal">Personal</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="f-editForm-dueDate" className="block text-xs text-[var(--text-muted)] mb-1">Due Date</label>
                  <input id="f-editForm-dueDate"
                    type="date"
                    value={editForm.dueDate}
                    onChange={(e) => setEditForm({ ...editForm, dueDate: e.target.value })}
                    className="notion-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="f-editForm-recurrence" className="block text-xs text-[var(--text-muted)] mb-1">Repeats</label>
                  <select id="f-editForm-recurrence"
                    value={editForm.recurrence}
                    onChange={(e) => setEditForm({ ...editForm, recurrence: e.target.value as any })}
                    className="notion-input w-full"
                  >
                    <option value="">One-off</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="f-editForm-tags" className="block text-xs text-[var(--text-muted)] mb-1">Tags</label>
                <input id="f-editForm-tags"
                  type="text"
                  placeholder="Comma-separated"
                  value={editForm.tags}
                  onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })}
                  className="notion-input w-full"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--divider)]">
              <button onClick={() => setEditingItem(null)} className="notion-btn">
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={!editForm.title.trim()}
                className="notion-btn notion-btn-filled disabled:opacity-50"
              >
                Save changes
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
          <div role="dialog" aria-modal="true" aria-label="New task" tabIndex={-1} className="bg-[var(--bg-primary)] border border-[var(--border-medium)] rounded-lg shadow-lg w-[calc(100%-2rem)] max-w-md max-h-[calc(100vh-2rem)] flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--divider)]">
              <h2 className="font-medium text-[var(--text-primary)]">New task</h2>
              <button onClick={closeAddModal} aria-label="Close new task" className="p-1 hover:bg-[var(--bg-hover)] rounded">
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="f-newItem-title" className="block text-xs text-[var(--text-muted)] mb-1">Title</label>
                {titleError && showAddModal && (
                  <p className="text-xs text-red-500 mb-1" role="alert">A title is required — the task cannot be saved without one.</p>
                )}
                <input id="f-newItem-title"
                  type="text"
                  placeholder="What needs to be done?"
                  value={newItem.title}
                  onChange={(e) => { setTitleError(false); setNewItem({ ...newItem, title: e.target.value }); }}
                  className="notion-input w-full"
                  autoFocus
                />
              </div>
              <div>
                <label htmlFor="f-newItem-description" className="block text-xs text-[var(--text-muted)] mb-1">Description</label>
                <textarea id="f-newItem-description"
                  placeholder="Add more details..."
                  value={newItem.description}
                  onChange={(e) => setNewItem({ ...newItem, description: e.target.value })}
                  className="notion-input w-full resize-none"
                  rows={3}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="f-newItem-priority" className="block text-xs text-[var(--text-muted)] mb-1">Priority</label>
                  <select id="f-newItem-priority"
                    value={newItem.priority}
                    onChange={(e) => setNewItem({ ...newItem, priority: e.target.value as any })}
                    className="notion-input w-full"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="f-newItem-category" className="block text-xs text-[var(--text-muted)] mb-1">Category</label>
                  <select id="f-newItem-category"
                    value={newItem.category}
                    onChange={(e) => setNewItem({ ...newItem, category: e.target.value as any })}
                    className="notion-input w-full"
                  >
                    <option value="work">Work</option>
                    <option value="study">Study</option>
                    <option value="personal">Personal</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="f-newItem-dueDate" className="block text-xs text-[var(--text-muted)] mb-1">Due Date</label>
                  <input id="f-newItem-dueDate"
                    type="date"
                    value={newItem.dueDate}
                    onChange={(e) => setNewItem({ ...newItem, dueDate: e.target.value })}
                    className="notion-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="f-newItem-recurrence" className="block text-xs text-[var(--text-muted)] mb-1">Repeats</label>
                  <select id="f-newItem-recurrence"
                    value={newItem.recurrence}
                    onChange={(e) => setNewItem({ ...newItem, recurrence: e.target.value as any })}
                    className="notion-input w-full"
                  >
                    <option value="">One-off</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="f-newItem-tags" className="block text-xs text-[var(--text-muted)] mb-1">Tags</label>
                <input id="f-newItem-tags"
                  type="text"
                  placeholder="Comma-separated, e.g. college, urgent, amma"
                  value={newItem.tags}
                  onChange={(e) => setNewItem({ ...newItem, tags: e.target.value })}
                  className="notion-input w-full"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--divider)]">
              <button onClick={closeAddModal} className="notion-btn">
                Cancel
              </button>
              <button onClick={createItem} className="notion-btn notion-btn-filled">
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// Action Item Row Component - Notion style
function ActionItemRow({
  item,
  expanded,
  onToggleExpand,
  onToggleComplete,
  onDelete,
  selectMode = false,
  selected = false,
  onToggleSelect,
  onEditTags,
  onTagClick,
  onEdit,
}: {
  item: ActionItem
  expanded: boolean
  onToggleExpand: () => void
  onToggleComplete: () => void
  onDelete: () => void
  selectMode?: boolean
  selected?: boolean
  onToggleSelect?: () => void
  onEditTags?: (tags: string[]) => void
  onTagClick?: (tag: string) => void
  onEdit?: () => void
}) {
  const isCompleted = item.status === 'completed'
  const overdue = isOverdue(item.dueDate) && !isCompleted
  const [editingTags, setEditingTags] = useState(false)
  const [tagsInput, setTagsInput] = useState('')

  return (
    <div className={clsx('notion-row group', selected && 'bg-[var(--bg-surface-soft)]')}>
      {selectMode && (
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          className="mr-2 accent-[var(--accent-primary)] w-3.5 h-3.5 shrink-0"
          onClick={(e) => e.stopPropagation()}
        />
      )}
      {/* Checkbox */}
      <button
        onClick={onToggleComplete}
        className="notion-checkbox mr-3"
        aria-label={isCompleted ? 'Mark task as not completed' : 'Mark task as completed'}
      >
        {isCompleted && <Check className="w-3 h-3" />}
      </button>

      {/* Title */}
      <button
        type="button"
        className={clsx(
          'flex-1 text-left text-sm text-[var(--text-primary)] cursor-pointer bg-transparent border-0 p-0',
          isCompleted && 'line-through text-[var(--text-muted)]'
        )}
        onClick={onToggleExpand}
      >
        {item.title}
      </button>

      {/* Inline metadata */}
      <div className="flex items-center gap-3 text-xs text-[var(--text-muted)]">
        {item.dueDate && (
          <span className={clsx(
            'flex items-center gap-1',
            overdue && 'text-red-600'
          )}>
            <Calendar className="w-3 h-3" />
            {formatDueDate(item.dueDate)}
          </span>
        )}
        {item.recurrence && (
          <span className="hidden md:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 text-[10px] font-medium" title={`Repeats ${item.recurrence} — completing spawns the next instance`}>
            <RefreshCw className="w-2.5 h-2.5" />
            {item.recurrence}
          </span>
        )}
        {item.tags?.slice(0, 3).map(tag => (
          <button key={tag} type="button" onClick={(e) => { e.stopPropagation(); onTagClick?.(tag) }} className="hidden md:inline px-1.5 py-0.5 rounded-full bg-[var(--bg-surface-soft)] text-[var(--text-muted)] border border-[var(--border-subtle)] text-[10px] font-medium hover:text-[var(--text-primary)] hover:border-[var(--border-medium)] cursor-pointer">
            #{tag}
          </button>
        ))}
        {item.sender && (
          <span className="hidden sm:block max-w-[100px] truncate">
            {item.sender}
          </span>
        )}
      </div>

      {/* Expand/Delete */}
      <button
        onClick={onToggleExpand}
        aria-label={expanded ? 'Collapse task details' : 'Expand task details'}
        className="ml-2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
      >
        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
      </button>
      {onEdit && (
        <button
          onClick={onEdit}
          className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-opacity"
          aria-label="Edit task"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      )}
      <button
        onClick={onDelete}
        aria-label="Delete task"
        className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 p-1 text-[var(--text-muted)] hover:text-red-600 transition-opacity"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>

      {/* Expanded details */}
      {expanded && (
        <div className="w-full mt-2 pt-2 border-t border-[var(--divider)] text-xs text-[var(--text-muted)]">
          {item.originalMessage && (
            <p className="mb-1">"{item.originalMessage}"</p>
          )}
          {item.sender && (
            <p>From: {item.sender} {item.chatName && item.chatName !== item.sender && `in ${item.chatName}`}</p>
          )}
          {onEditTags && (
            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
              {(item.tags || []).map(tag => (
                <button key={tag} type="button" onClick={() => onTagClick?.(tag)} className="px-1.5 py-0.5 rounded-full bg-[var(--bg-surface-soft)] text-[var(--text-muted)] border border-[var(--border-subtle)] text-[10px] font-medium hover:text-[var(--text-primary)] hover:border-[var(--border-medium)] cursor-pointer">
                  #{tag}
                </button>
              ))}
              {editingTags ? (
                <input
                  autoFocus
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      onEditTags(tagsInput.split(',').map(t => t.trim()).filter(Boolean).slice(0, 12))
                      setEditingTags(false)
                    }
                    if (e.key === 'Escape') setEditingTags(false)
                  }}
                  onBlur={() => {
                    onEditTags(tagsInput.split(',').map(t => t.trim()).filter(Boolean).slice(0, 12))
                    setEditingTags(false)
                  }}
                  placeholder="comma-separated tags"
                  className="notion-input text-[10px] px-1.5 py-0.5 w-40"
                />
              ) : (
                <button
                  onClick={() => {
                    setTagsInput((item.tags || []).join(', '))
                    setEditingTags(true)
                  }}
                  className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-2"
                >
                  Edit tags
                </button>
              )}
            </div>
          )}
          <div className="mt-3 flex justify-end gap-2 sm:hidden">
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="notion-btn px-2.5 py-1.5 text-xs"
              >
                <Pencil className="w-3 h-3" />
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={onDelete}
              className="notion-btn px-2.5 py-1.5 text-xs text-red-600 border-red-100 hover:bg-red-50"
            >
              <Trash2 className="w-3 h-3" />
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function CalendarView({
  items,
  month,
  onMonthChange,
  selectedDay,
  onSelectDay,
  expandedItems,
  onToggleExpand,
  onToggleComplete,
  onDelete,
  onEditTags,
  onEdit,
}: {
  items: ActionItem[]
  month: string
  onMonthChange: (m: string) => void
  selectedDay: string | null
  onSelectDay: (d: string | null) => void
  expandedItems: Set<string>
  onToggleExpand: (id: string) => void
  onToggleComplete: (item: ActionItem) => void
  onDelete: (id: string) => void
  onEditTags: (item: ActionItem, tags: string[]) => void
  onEdit?: (item: ActionItem) => void
}) {
  const [year, mon] = month.split('-').map(Number)
  const firstOfMonth = new Date(year, mon - 1, 1)
  const daysInMonth = new Date(year, mon, 0).getDate()
  const startWeekday = firstOfMonth.getDay()
  const today = localDateString()

  const byDay: Record<string, ActionItem[]> = {}
  for (const item of items) {
    if (!item.dueDate) continue
    const day = item.dueDate.slice(0, 10)
    if (!byDay[day]) byDay[day] = []
    byDay[day].push(item)
  }

  const shiftMonth = (delta: number) => {
    const d = new Date(year, mon - 1 + delta, 1)
    onMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
    onSelectDay(null)
  }

  const monthLabel = firstOfMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
  const dayItems = selectedDay ? (byDay[selectedDay] || []) : []
  const undated = items.filter(i => !i.dueDate && i.status !== 'completed').length

  return (
    <div className="mb-6">
      <div className="flex items-center justify-between mb-3">
        <button onClick={() => shiftMonth(-1)} className="p-1 rounded hover:bg-[var(--bg-hover)]">
          <ChevronRight className="w-4 h-4 rotate-180 text-[var(--text-muted)]" />
        </button>
        <h2 className="text-sm font-medium text-[var(--text-primary)]">{monthLabel}</h2>
        <button onClick={() => shiftMonth(1)} className="p-1 rounded hover:bg-[var(--bg-hover)]">
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-[var(--text-muted)] mb-1">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => <div key={d}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: startWeekday }).map((_, i) => <div key={`pad-${i}`} />)}
        {Array.from({ length: daysInMonth }).map((_, i) => {
          const dayNum = i + 1
          const iso = `${year}-${String(mon).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`
          const dayEntries = byDay[iso] || []
          const pendingCount = dayEntries.filter(e => e.status !== 'completed').length
          const isOverdueDay = iso < today && pendingCount > 0
          const isSelected = selectedDay === iso
          return (
            <button
              key={iso}
              onClick={() => onSelectDay(isSelected ? null : iso)}
              className={clsx(
                'h-14 md:h-16 rounded-lg text-xs flex flex-col items-center justify-center gap-0.5 border transition-colors',
                isSelected
                  ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-900/30'
                  : 'border-transparent hover:bg-[var(--bg-hover)]',
                iso === today && 'font-bold text-indigo-600'
              )}
            >
              <span className="text-[var(--text-primary)]">{dayNum}</span>
              {pendingCount > 0 && (
                <span className={clsx(
                  'text-[9px] px-1 rounded-full leading-tight',
                  isOverdueDay ? 'bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400' : 'bg-indigo-100 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-400'
                )}>
                  {pendingCount}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {selectedDay && (
        <div className="mt-4">
          <h3 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-2">
            {new Date(selectedDay + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}
            {' '}({dayItems.length})
          </h3>
          {dayItems.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">Nothing due this day.</p>
          ) : (
            <div className="border-l border-[var(--divider)] ml-1.5 pl-3">
              {dayItems.map(item => (
                <ActionItemRow
                  key={item.id}
                  item={item}
                  expanded={expandedItems.has(item.id)}
                  onToggleExpand={() => onToggleExpand(item.id)}
                  onToggleComplete={() => onToggleComplete(item)}
                  onDelete={() => onDelete(item.id)}
                  onEditTags={(tags) => onEditTags(item, tags)}
                    onEdit={onEdit ? () => onEdit(item) : undefined}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {undated > 0 && (
        <p className="text-xs text-[var(--text-muted)] mt-3">{undated} pending item{undated !== 1 ? 's' : ''} without a due date are not shown on the calendar.</p>
      )}
    </div>
  )
}
