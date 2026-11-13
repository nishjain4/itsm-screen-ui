import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode, type SetStateAction } from 'react'
import { useToast } from '../components/Toast'
import { CORE_FEATURES, CORE_LABELS, INCIDENTS, PROFILES, makeChannel, seedAudit, seedGroups } from '../data/mock'
import { logger } from '../lib/logger'
import { loadCachedMicrosoftProfile, signInMicrosoft, signOutMicrosoft, type MicrosoftProfile } from '../lib/microsoftAuth'
import { fetchConfiguredTeams, mergeConfiguredTeams, saveChannelMonitoring } from '../lib/teams'
import { EMPTY_FILTERS, policyKey, store } from '../lib/utils'
import type { AuditEntry, AuditKind, BoardView, Channel, ChannelRef, ControlTab, CoreValues, Filters, Group, Incident, Page, Role, SortState } from '../types'

type WorkspaceProfile = (typeof PROFILES)[Role] & { id?: string }

interface AppContextValue {
  role: Role | null
  profile: WorkspaceProfile | null
  authLoading: boolean
  authError: string | null
  signInWithMicrosoft: () => Promise<void>
  signOutMicrosoft: () => Promise<void>
  enterWorkspace: (role: Role) => void
  resetSession: () => void

  page: Page
  goTo: (page: Page) => void
  controlTab: ControlTab
  setControlTab: (t: ControlTab) => void

  view: BoardView
  setView: (v: BoardView) => void
  filters: Filters
  setFilters: (patch: Partial<Filters>) => void
  clearFilters: () => void
  sort: SortState
  setSort: (s: SortState) => void
  filterByChannel: (name: string) => void

  /** Channel open in the Teams-style pane; null shows the global incident view. */
  channel: ChannelRef | null
  openChannel: (ref: ChannelRef | null) => void

  incidents: Incident[]
  groups: Group[]
  teamsLoading: boolean
  teamsError: string | null
  audit: AuditEntry[]

  policyDraft: Record<string, CoreValues>
  setDraft: (key: string, value: CoreValues | null) => void
  discardDrafts: () => void
  savePolicies: () => number
  policyFilter: { q: string; group: string }
  setPolicyFilter: (f: { q: string; group: string }) => void
  flashGroup: string | null
  jumpToPolicies: (groupId: string) => void

  updateChannel: (groupId: string, name: string, update: (c: Channel, g: Group) => Channel) => void
  setChannelsEnabled: (groupId: string, changes: { name: string; on: boolean }[]) => Promise<void>
  addChannel: (groupId: string, name: string) => void
  logAudit: (action: string, target: string, detail: string, kind: AuditKind) => void

  notifRead: Set<string>
  markRead: (ids: string[]) => void
  lastSync: number
  refreshing: boolean
  refresh: () => void

  openIncidentId: string | null
  setOpenIncidentId: (id: string | null) => void
}

const AppContext = createContext<AppContextValue | null>(null)
let auditSeq = 100

export function AppProvider({ children }: { children: ReactNode }) {
  const toast = useToast()
  const [role, setRole] = useState<Role | null>(null)
  const [microsoftProfile, setMicrosoftProfile] = useState<MicrosoftProfile | null>(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const [page, setPage] = useState<Page>('console')
  const [controlTab, setControlTab] = useState<ControlTab>('groups')
  const [view, setViewState] = useState<BoardView>('table')
  const [filters, setFiltersState] = useState<Filters>(EMPTY_FILTERS)
  const [sort, setSort] = useState<SortState>({ key: 'date', dir: 'desc' })
  const [incidents] = useState<Incident[]>(INCIDENTS)
  const [demoGroups, setDemoGroups] = useState<Group[]>(seedGroups)
  const [configuredGroups, setConfiguredGroups] = useState<Group[]>(() => seedGroups().filter(group => group.id !== 'g4'))
  const [teamsLoading, setTeamsLoading] = useState(false)
  const [teamsError, setTeamsError] = useState<string | null>(null)
  const [teamsRevision, setTeamsRevision] = useState(0)
  const groups = role === 'admin' ? configuredGroups : demoGroups
  const setGroups = useCallback((update: SetStateAction<Group[]>) => {
    if (role === 'admin') setConfiguredGroups(update)
    else setDemoGroups(update)
  }, [role])
  const [audit, setAudit] = useState<AuditEntry[]>(seedAudit)
  const [policyDraft, setPolicyDraft] = useState<Record<string, CoreValues>>({})
  const [policyFilter, setPolicyFilter] = useState({ q: '', group: '' })
  const [flashGroup, setFlashGroup] = useState<string | null>(null)
  const [notifRead, setNotifRead] = useState<Set<string>>(() => new Set())
  const [lastSync, setLastSync] = useState(() => Date.now())
  const [refreshing, setRefreshing] = useState(false)
  const [openIncidentId, setOpenIncidentId] = useState<string | null>(null)
  const [channel, setChannel] = useState<ChannelRef | null>(null)

  const profile: WorkspaceProfile | null = role
    ? {
        ...PROFILES[role],
        ...(microsoftProfile
          ? {
              id: microsoftProfile.id,
              name: microsoftProfile.displayName || microsoftProfile.userPrincipalName || PROFILES[role].name,
              email: microsoftProfile.email || microsoftProfile.userPrincipalName || PROFILES[role].email,
              initials: (microsoftProfile.displayName || microsoftProfile.userPrincipalName || PROFILES[role].name)
                .split(/\s+/)
                .slice(0, 2)
                .map(part => part[0] ?? '')
                .join('')
                .toUpperCase(),
            }
          : {}),
      }
    : null

  useEffect(() => {
    let active = true
    void loadCachedMicrosoftProfile()
      .then(authenticatedProfile => {
        if (!active || !authenticatedProfile) return
        setMicrosoftProfile(authenticatedProfile)
        setRole(current => current ?? 'user')
      })
      .catch(error => logger.error('auth.microsoft.restore_failed', error))
    return () => {
      active = false
    }
  }, [])

  const signInWithMicrosoft = useCallback(async () => {
    setAuthLoading(true)
    setAuthError(null)
    try {
      const authenticatedProfile = await signInMicrosoft()
      setMicrosoftProfile(authenticatedProfile)
      setRole('user')
      setPage('console')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Microsoft sign-in failed.'
      setAuthError(message)
      logger.error('auth.microsoft.sign_in_failed', error)
    } finally {
      setAuthLoading(false)
    }
  }, [])

  const signOutMicrosoftAccount = useCallback(async () => {
    await signOutMicrosoft()
    setMicrosoftProfile(null)
    setAuthError(null)
  }, [])

  useEffect(() => {
    if (role !== 'admin') return
    const controller = new AbortController()
    setTeamsLoading(true)
    setTeamsError(null)
    logger.info('teams.refresh.started')
    void fetchConfiguredTeams(controller.signal).then(directory => {
      if (controller.signal.aborted) return
      setConfiguredGroups(previous => mergeConfiguredTeams(directory, previous))
      const validKeys = new Set(mergeConfiguredTeams(directory, []).flatMap(group => group.channels.map(channel => policyKey(group, channel))))
      setPolicyDraft(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => validKeys.has(key))))
      setLastSync(Date.now())
      logger.info('teams.loaded', { count: directory.teams.reduce((count, team) => count + team.channels.length, 0) })
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      setTeamsError(error instanceof Error ? error.message : 'Could not load configured channels.')
      logger.error('teams.refresh.failed', error)
    }).finally(() => {
      if (!controller.signal.aborted) setTeamsLoading(false)
    })
    return () => controller.abort()
  }, [role, teamsRevision])

  const mkAudit = useCallback(
    (action: string, target: string, detail: string, kind: AuditKind): AuditEntry => ({
      id: 'a' + ++auditSeq,
      at: Date.now(),
      actor: role ? PROFILES[role].name : 'System',
      action,
      target,
      detail,
      kind,
    }),
    [role],
  )
  const logAudit = useCallback(
    (action: string, target: string, detail: string, kind: AuditKind) => setAudit(a => [mkAudit(action, target, detail, kind), ...a]),
    [mkAudit],
  )

  const enterWorkspace = useCallback((r: Role) => {
    setRole(r)
    setPage(r === 'admin' ? 'control' : 'console')
    setControlTab('groups')
  }, [])

  const resetSession = useCallback(() => {
    setRole(null)
    setPolicyDraft({})
    setChannel(null)
    setOpenIncidentId(null)
  }, [])

  const goTo = useCallback(
    (p: Page) => {
      if (p === 'control' && role !== 'admin') {
        toast('This view requires administrator access.', { variant: 'error', title: 'Access denied' })
        return
      }
      // The admin workspace is configuration-only; the incident console belongs to the user workspace.
      if (p === 'console' && role === 'admin') return
      setPage(p)
    },
    [role, toast],
  )

  const setView = useCallback((v: BoardView) => {
    setViewState(v)
    store.set('view', v)
  }, [])
  const setFilters = useCallback((patch: Partial<Filters>) => setFiltersState(f => ({ ...f, ...patch })), [])
  const clearFilters = useCallback(() => setFiltersState(EMPTY_FILTERS), [])

  const openChannel = useCallback((ref: ChannelRef | null) => setChannel(ref), [])

  const filterByChannel = useCallback(
    (name: string) => {
      if (role === 'admin') return
      setFiltersState(f => ({ ...f, scope: `channel:${name}` }))
      setOpenIncidentId(null)
      setChannel(null)
      setPage('console')
    },
    [role],
  )

  const setDraft = useCallback((key: string, value: CoreValues | null) => {
    setPolicyDraft(d => {
      const next = { ...d }
      if (value) next[key] = value
      else delete next[key]
      return next
    })
  }, [])
  const discardDrafts = useCallback(() => setPolicyDraft({}), [])

  const savePolicies = useCallback(() => {
    const entries: AuditEntry[] = []
    const next = groups.map(g => ({
      ...g,
      channels: g.channels.map(c => {
        const d = policyDraft[policyKey(g, c)]
        if (!d || !c.enabled) return c
        const changes = CORE_FEATURES.filter(k => d[k] !== c[k]).map(k => `${CORE_LABELS[k]} ${c[k] ? 'on' : 'off'} → ${d[k] ? 'on' : 'off'}`)
        if (changes.length) entries.push(mkAudit('Updated policy', '#' + c.name, `${g.name} · ${changes.join(', ')}`, 'policy'))
        return { ...c, ...d }
      }),
    }))
    setGroups(next)
    setAudit(a => [...entries.reverse(), ...a])
    setPolicyDraft({})
    return entries.length
  }, [groups, policyDraft, mkAudit, setGroups])

  const jumpToPolicies = useCallback((groupId: string) => {
    setPage('control')
    setControlTab('policies')
    setPolicyFilter({ q: '', group: groupId })
    setFlashGroup(groupId)
    window.setTimeout(() => setFlashGroup(null), 1800)
  }, [])

  const updateChannel = useCallback((groupId: string, name: string, update: (c: Channel, g: Group) => Channel) => {
    setGroups(gs => gs.map(g => (g.id !== groupId ? g : { ...g, channels: g.channels.map(c => (c.name === name ? update(c, g) : c)) })))
  }, [setGroups])

  const setChannelsEnabled = useCallback(
    async (groupId: string, changes: { name: string; on: boolean }[]) => {
      const g = groups.find(x => x.id === groupId)
      if (!g) return
      if (role === 'admin') {
        const updates: Record<string, boolean> = {}
        for (const change of changes) {
          const channel = g.channels.find(c => c.name === change.name)
          if (channel?.id) updates[channel.id] = change.on
        }
        if (Object.keys(updates).length) await saveChannelMonitoring(g.id, updates)
      }
      const entries: AuditEntry[] = []
      const dropped: string[] = []
      const channels = g.channels.map(c => {
        const ch = changes.find(x => x.name === c.name)
        if (!ch || ch.on === c.enabled) return c
        entries.push(mkAudit(ch.on ? 'Enabled monitoring' : 'Disabled monitoring', '#' + c.name, g.name, ch.on ? 'add' : 'remove'))
        if (!ch.on) dropped.push(policyKey(g, c))
        return { ...c, enabled: ch.on }
      })
      setGroups(gs => gs.map(x => (x.id === groupId ? { ...x, channels } : x)))
      setAudit(a => [...entries.reverse(), ...a])
      if (dropped.length) setPolicyDraft(d => Object.fromEntries(Object.entries(d).filter(([k]) => !dropped.includes(k))))
    },
    [groups, mkAudit, role, setGroups],
  )

  const addChannel = useCallback(
    (groupId: string, name: string) => {
      if (role === 'admin') return
      const g = groups.find(x => x.id === groupId)
      if (!g) return
      setGroups(gs => gs.map(x => (x.id === groupId ? { ...x, channels: [...x.channels, makeChannel(x, name)] } : x)))
      logAudit('Added channel', '#' + name, g.name, 'add')
    },
    [groups, logAudit, role, setGroups],
  )

  const markRead = useCallback((ids: string[]) => setNotifRead(s => new Set([...s, ...ids])), [])

  const refresh = useCallback(() => {
    if (role === 'admin') {
      setTeamsRevision(value => value + 1)
      return
    }
    setRefreshing(true)
    window.setTimeout(() => {
      setRefreshing(false)
      setLastSync(Date.now())
      toast('Incident list refreshed from mock data.', { variant: 'success', title: 'Up to date' })
    }, 650)
  }, [toast, role])

  const dirtyCount = Object.keys(policyDraft).length
  useEffect(() => {
    if (!dirtyCount) return
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirtyCount])

  const value = useMemo<AppContextValue>(
    () => ({
      role, profile, authLoading, authError,
      signInWithMicrosoft, signOutMicrosoft: signOutMicrosoftAccount,
      enterWorkspace, resetSession,
      page, goTo, controlTab, setControlTab,
      view, setView, filters, setFilters, clearFilters, sort, setSort, filterByChannel,
      channel, openChannel,
      incidents, groups, teamsLoading, teamsError, audit,
      policyDraft, setDraft, discardDrafts, savePolicies, policyFilter, setPolicyFilter, flashGroup, jumpToPolicies,
      updateChannel, setChannelsEnabled, addChannel, logAudit,
      notifRead, markRead, lastSync, refreshing: role === 'admin' ? teamsLoading : refreshing, refresh,
      openIncidentId, setOpenIncidentId,
    }),
    [role, profile, authLoading, authError, signInWithMicrosoft, signOutMicrosoftAccount, enterWorkspace, resetSession, page, goTo, controlTab, view, setView, filters, setFilters, clearFilters, sort, filterByChannel, channel, openChannel, incidents, groups, teamsLoading, teamsError, audit, policyDraft, setDraft, discardDrafts, savePolicies, policyFilter, flashGroup, jumpToPolicies, updateChannel, setChannelsEnabled, addChannel, logAudit, notifRead, markRead, lastSync, refreshing, refresh, openIncidentId],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within AppProvider')
  return ctx
}

export const useDirtyCount = () => Object.keys(useApp().policyDraft).length
