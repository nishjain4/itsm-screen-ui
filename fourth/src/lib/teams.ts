import { makeChannel, seedGroups } from '../data/mock.ts'
import type { Group } from '../types.ts'
import { logger } from './logger.ts'

interface ConfiguredDirectory {
  source: 'configuration'
  teams: { id: string; displayName: string; channels: { id: string; displayName: string; botmonitored: boolean }[] }[]
}

export async function fetchConfiguredTeams(signal: AbortSignal): Promise<ConfiguredDirectory> {
  const response = await fetch('/api/admin/teams', { signal, headers: { Accept: 'application/json' } })
  logger.info('teams.response', { status: response.status, requestId: response.headers.get('X-Request-ID') })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Could not load configured channels (HTTP ${response.status}).`)
  }
  const data: unknown = await response.json()
  if (!data || typeof data !== 'object' || !('source' in data) || data.source !== 'configuration'
    || !('teams' in data) || !Array.isArray(data.teams)) {
    throw new Error('Invalid configured channel directory returned by the backend.')
  }
  for (const team of data.teams) {
    if (!team || typeof team.id !== 'string' || typeof team.displayName !== 'string' || !Array.isArray(team.channels)
      || team.channels.some((channel: ConfiguredDirectory['teams'][number]['channels'][number]) => !channel || typeof channel.id !== 'string' || typeof channel.displayName !== 'string' || typeof channel.botmonitored !== 'boolean')) {
      throw new Error('Invalid configured channel directory returned by the backend.')
    }
  }
  return data as ConfiguredDirectory
}

export async function saveChannelMonitoring(teamId: string, changes: Record<string, boolean>): Promise<void> {
  const response = await fetch('/api/admin/teams/monitoring', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ team_id: teamId, changes }),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Could not save channel monitoring (HTTP ${response.status}).`)
  }
}

export function mergeConfiguredTeams(directory: ConfiguredDirectory, previous: Group[]): Group[] {
  const hardcodedGroups = seedGroups().filter(group => group.id !== 'g4')
  const merged = directory.teams.map(team => {
    const template = hardcodedGroups.find(group => group.name === team.displayName)
    const existing = previous.find(group => group.id === team.id || group.name === team.displayName) ?? template
    const group: Group = existing
      ? { ...existing, name: team.displayName }
      : { id: team.id, teamId: team.id, name: team.displayName, members: 0, interval: '15', paging: false, zoom: false, channels: [] }
    const channels = team.channels.map(channel => ({
      ...makeChannel(group, channel.displayName, false),
      summary: false,
      extraOn: { outage: false, similar: false, ic: false, notify: false },
      ...existing?.channels.find(saved => saved.id === channel.id || saved.name === channel.displayName),
      id: channel.id,
      name: channel.displayName,
      enabled: channel.botmonitored,
    }))
    const missingHardcoded = template?.channels
      .filter(channel => !channels.some(configured => configured.name === channel.name))
      .map(channel => existing?.channels.find(saved => saved.name === channel.name) ?? channel) ?? []
    return {
      ...group,
      id: team.id,
      teamId: team.id,
      channels: [...channels, ...missingHardcoded],
    }
  })

  for (const template of hardcodedGroups) {
    if (!merged.some(group => group.name === template.name)) {
      merged.push(previous.find(group => group.name === template.name) ?? template)
    }
  }
  return merged
}