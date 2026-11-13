import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { fetchConfiguredTeams, mergeConfiguredTeams, saveChannelMonitoring } from '../src/lib/teams.ts'

afterEach(() => mock.restoreAll())

const directory = { source: 'configuration', teams: [{ id: 'test-team', displayName: 'Test Team', channels: [
  { id: 'c1', displayName: 'First', botmonitored: false },
  { id: 'c2', displayName: 'Second', botmonitored: false },
] }] }

test('fetches configured channels through the backend with cancellation support', async () => {
  const signal = new AbortController().signal
  mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/admin/teams')
    assert.equal(options.signal, signal)
    return new Response(JSON.stringify(directory))
  })
  assert.deepEqual(await fetchConfiguredTeams(signal), directory)
})

test('shows backend configuration errors and rejects unexpected responses', async () => {
  mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ detail: 'TEAM_ID is required' }), { status: 503 }))
  await assert.rejects(fetchConfiguredTeams(new AbortController().signal), /TEAM_ID/)
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ source: 'configuration', teams: [{}] })))
  await assert.rejects(fetchConfiguredTeams(new AbortController().signal), /Invalid configured channel directory/)
})

test('maps configured channels and keeps the seeded admin teams', () => {
  const groups = mergeConfiguredTeams(directory, [{ id: 'demo' }])
  assert.equal(groups.length, 4)
  assert.equal(groups[0].teamId, 'test-team')
  assert.deepEqual(groups[0].channels.map(channel => channel.id), ['c1', 'c2'])
  assert.ok(groups[0].channels.every(channel => !channel.enabled && !channel.summary && !channel.paging && !channel.zoom))
  assert.deepEqual(groups.slice(1).map(group => group.name), ['Platform Engineering', 'Cloud Operations', 'Payments Services'])
})

test('merges hardcoded channels with live teams and preserves their local settings', () => {
  const liveDirectory = { source: 'configuration', teams: [{ id: 'platform-live', displayName: 'Platform Engineering', channels: [
    { id: 'prod-live', displayName: 'prod-incidents', botmonitored: true },
  ] }] }
  const initial = mergeConfiguredTeams(liveDirectory, [])
  initial[0].channels.find(channel => channel.name === 'service-health').zoom = false
  const groups = mergeConfiguredTeams(liveDirectory, initial)
  const platform = groups.find(group => group.name === 'Platform Engineering')
  assert.equal(platform.id, 'platform-live')
  assert.equal(platform.teamId, 'platform-live')
  assert.deepEqual(platform.channels.map(channel => channel.name), ['prod-incidents', 'service-health', 'release-watch'])
  assert.equal(platform.channels.find(channel => channel.name === 'service-health').zoom, false)
})

test('refresh adds and removes channels while taking monitoring from the backend', () => {
  const previous = mergeConfiguredTeams(directory, [])
  previous[0].channels[0].enabled = true
  const updated = { source: 'configuration', teams: [{ ...directory.teams[0], channels: [
    { id: 'c1', displayName: 'Renamed', botmonitored: false }, { id: 'c3', displayName: 'Added', botmonitored: true },
  ] }] }
  const groups = mergeConfiguredTeams(updated, previous)
  assert.deepEqual(groups[0].channels.map(channel => channel.id), ['c1', 'c3'])
  assert.equal(groups[0].channels[0].name, 'Renamed')
  assert.equal(groups[0].channels[0].enabled, false)
  assert.equal(groups[0].channels[1].enabled, true)
})

test('saves monitoring flags by channel ID and surfaces save errors', async () => {
  mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/admin/teams/monitoring')
    assert.equal(options.method, 'PUT')
    assert.deepEqual(JSON.parse(options.body), { team_id: 'test-team', changes: { c1: true, c2: false } })
    return new Response(JSON.stringify({ status: 'saved' }))
  })
  await saveChannelMonitoring('test-team', { c1: true, c2: false })
  globalThis.fetch.mock.mockImplementation(async () => new Response(JSON.stringify({ detail: 'Could not save teams_data.json' }), { status: 503 }))
  await assert.rejects(saveChannelMonitoring('test-team', { c1: false }), /Could not save teams_data.json/)
})