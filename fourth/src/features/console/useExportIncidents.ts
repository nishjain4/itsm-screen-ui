import { useCallback } from 'react'
import { useToast } from '../../components/Toast'
import { downloadCsv, filterIncidents, incidentsInChannel, plural, sortIncidents, toCsv, today } from '../../lib/utils'
import { useApp } from '../../state/AppState'
import { runAction, logger } from '../../lib/logger'

export function useExportIncidents() {
  const { incidents, filters, sort, channel } = useApp()
  const toast = useToast()
  return useCallback(() => runAction('incidents.export', () => {
    const scoped = channel ? incidentsInChannel(incidents, channel) : filterIncidents(incidents, filters)
    const data = sortIncidents(scoped, sort)
    if (!data.length) {
      logger.warn('incidents.export.skipped', { reason: 'no_matching_incidents' })
      toast('There are no incidents to export with the current filters.', { variant: 'warning', title: 'Nothing to export' })
      return
    }
    downloadCsv(
      `opspilot-incidents-${channel ? channel.channel + '-' : ''}${today()}.csv`,
      toCsv([
        ['ID', 'Title', 'Status', 'Team', 'Channel', 'Incident Commander', 'Reported by', 'Date', 'Summary'],
        ...data.map(i => [i.id, i.title, i.status, i.team, i.channel, i.ic, i.creator, i.date, i.summary]),
      ]),
    )
    toast(`${plural(data.length, 'incident')} exported to CSV.`, { variant: 'success', title: 'Export ready' })
    logger.info('incidents.export_download_requested', { count: data.length })
  }), [incidents, filters, sort, channel, toast])
}
