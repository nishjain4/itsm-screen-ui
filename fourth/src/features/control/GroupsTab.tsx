import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Alert from '@mui/material/Alert'
import IconButton from '@mui/material/IconButton'
import LinearProgress from '@mui/material/LinearProgress'
import Tooltip from '@mui/material/Tooltip'
import { AddIcon, GroupsIcon, RefreshIcon, TuneIcon } from '../../components/icons'
import { SectionTitle } from '../../components/ui'
import { useApp } from '../../state/AppState'

export function GroupsTab({ onManage }: { onManage: (groupId: string) => void }) {
  const app = useApp()

  return (
    <div className="flex flex-1 flex-col">
      <SectionTitle title="Configured channels" actions={
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={app.refresh} disabled={app.teamsLoading}>Refresh channels</Button>
      } />
      {app.teamsLoading && <LinearProgress aria-label="Loading configured channels" sx={{ mb: 2 }} />}
      {app.teamsError && <Alert severity="error" sx={{ mb: 2 }} action={
        <Button color="inherit" size="small" onClick={app.refresh} disabled={app.teamsLoading}>Retry</Button>
      }>{app.teamsError}{app.groups.length > 0 && ' Previously loaded channels are shown.'}</Alert>}

      <div className="space-y-6">
        {app.groups.map(group => (
          <section key={group.id} aria-label={group.name}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
              <div className="flex min-w-0 items-center gap-3">
              <span className="tint-primary grid size-10 flex-none place-items-center rounded-lg">
                <GroupsIcon fontSize="small" />
              </span>
              <div className="min-w-0">
                <h3 className="break-words text-base font-semibold">{group.name}</h3>
                
              </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted">{group.channels.length} channels</span>
                <Button variant="outlined" color="inherit" startIcon={<AddIcon />} onClick={() => onManage(group.id)} size="small">
                  Manage channels
                </Button>
              </div>
            </div>
            {group.channels.length === 0 && <p className="py-4 text-sm text-muted">No channels configured.</p>}
            <div role="list" aria-label={`${group.name} configured channels`} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {group.channels.map(channel => (
                <article key={channel.id ?? channel.name} role="listitem" className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-paper p-4">
                  <div className="flex items-start gap-2">
                    <h4 className="min-w-0 flex-1 break-words text-sm font-semibold">{channel.name}</h4>
                    <Tooltip title={channel.enabled ? `Settings for ${channel.name}` : 'Turn monitoring on to change bot settings'}>
                      <span><IconButton size="small" disabled={!channel.enabled} aria-label={`Settings for ${channel.name}`} onClick={() => {
                        app.jumpToPolicies(group.id)
                        app.setPolicyFilter({ group: group.id, q: channel.name })
                      }}><TuneIcon fontSize="small" /></IconButton></span>
                    </Tooltip>
                  </div>
                  
                  <div className="mt-auto">
                    <Chip
                      size="small"
                      variant="outlined"
                      color={channel.enabled ? 'success' : 'default'}
                      label={`Bot monitoring ${channel.enabled ? 'on' : 'off'}`}
                    />
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

    </div>
  )
}
