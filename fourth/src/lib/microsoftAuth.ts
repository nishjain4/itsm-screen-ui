import {
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-browser'

export interface MicrosoftProfile {
  id: string
  displayName: string
  email: string | null
  userPrincipalName: string
  jobTitle: string | null
}

const scopes = ['User.Read']
const clientId = import.meta.env.VITE_ENTRA_CLIENT_ID?.trim()
const tenantId = import.meta.env.VITE_ENTRA_TENANT_ID?.trim() || 'organizations'

const msal = clientId
  ? new PublicClientApplication({
      auth: {
        clientId,
        authority: `https://login.microsoftonline.com/${tenantId}`,
        redirectUri: window.location.origin,
      },
      cache: { cacheLocation: 'sessionStorage' },
    })
  : null

let initialization: Promise<void> | null = null

async function getClient(): Promise<PublicClientApplication> {
  if (!msal) {
    throw new Error('Microsoft sign-in is not configured. Set CLIENT_ID and TENANT_ID in the backend .env file.')
  }
  initialization ??= msal.initialize()
  await initialization
  return msal
}

function cachedAccount(client: PublicClientApplication): AccountInfo | null {
  const active = client.getActiveAccount()
  if (active) return active
  const accounts = client.getAllAccounts()
  return accounts.length === 1 ? accounts[0] : null
}

async function requestProfile(client: PublicClientApplication, account: AccountInfo): Promise<MicrosoftProfile> {
  const token = await client.acquireTokenSilent({ scopes, account })
  const response = await fetch(
    'https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName,jobTitle',
    { headers: { Authorization: `Bearer ${token.accessToken}`, Accept: 'application/json' } },
  )
  if (!response.ok) {
    throw new Error(`Microsoft Graph profile request failed (${response.status})`)
  }
  return response.json() as Promise<MicrosoftProfile>
}

export async function loadCachedMicrosoftProfile(): Promise<MicrosoftProfile | null> {
  if (!clientId) return null
  const client = await getClient()
  const account = cachedAccount(client)
  if (!account) return null
  try {
    return await requestProfile(client, account)
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) return null
    throw error
  }
}

export async function signInMicrosoft(): Promise<MicrosoftProfile> {
  const client = await getClient()
  const result = await client.loginPopup({ scopes, prompt: 'select_account' })
  if (!result.account) throw new Error('Microsoft sign-in did not return an account.')
  client.setActiveAccount(result.account)
  return requestProfile(client, result.account)
}

export async function signOutMicrosoft(): Promise<void> {
  if (!clientId) return
  const client = await getClient()
  const account = client.getActiveAccount()
  if (account) await client.logoutPopup({ account })
  client.setActiveAccount(null)
}