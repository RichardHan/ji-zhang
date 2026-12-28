import { SocialLogin } from '@capgo/capacitor-social-login'
import { GOOGLE_SCOPES, WEB_CLIENT_ID, isGoogleConfigured } from '../constants'
import { storage } from '../storage'
import type { UserProfile } from '../types'

let initialized = false
let memoryToken: { token: string; expiresAt: number } | null = null

export function googleConfigError(): string | null {
  if (!isGoogleConfigured()) {
    return '尚未設定 Google 登入（缺少 Web 用戶端 ID）。請先在 Google Cloud 建立 OAuth 用戶端，把 Web 用戶端 ID 設成 GitHub repo variable GOOGLE_WEB_CLIENT_ID，再重新建置 APK。詳細步驟見 docs/android-apk.md。'
  }
  return null
}

export async function initGoogleAuth(): Promise<void> {
  if (initialized || !isGoogleConfigured()) return
  await SocialLogin.initialize({
    google: {
      webClientId: WEB_CLIENT_ID,
      mode: 'online',
    },
  })
  initialized = true
}

function rememberToken(token: string | undefined | null, expires?: string | null): void {
  if (!token) {
    memoryToken = null
    return
  }
  let expiresAt = Date.now() + 50 * 60 * 1000
  if (expires) {
    const parsed = Date.parse(expires)
    if (!Number.isNaN(parsed)) expiresAt = parsed - 60 * 1000
  }
  memoryToken = { token, expiresAt }
}

export async function signInWithGoogle(): Promise<UserProfile> {
  const err = googleConfigError()
  if (err) throw new Error(err)
  await initGoogleAuth()
  const res = await SocialLogin.login({
    provider: 'google',
    options: {
      scopes: GOOGLE_SCOPES,
      forceRefreshToken: true,
      style: 'standard',
    },
  })
  if (res.result.responseType !== 'online') {
    throw new Error('Google 登入沒有回傳可用的權杖，請再試一次。')
  }
  rememberToken(res.result.accessToken?.token, res.result.accessToken?.expires ?? null)
  const profile: UserProfile = {
    email: res.result.profile.email ?? '',
    name: res.result.profile.name ?? '',
    imageUrl: res.result.profile.imageUrl ?? '',
  }
  await storage.setProfile(profile.email, profile.name, profile.imageUrl)
  if (!memoryToken?.token) {
    await refreshAccessToken(true)
  }
  return profile
}

/** The plugin rejects refresh() this way when Credential Manager has no account to renew. */
function isSignedOutError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /not logged in|no credential|cancel/i.test(message)
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

export async function refreshAccessToken(force = false): Promise<string> {
  await initGoogleAuth()
  if (!force && memoryToken && memoryToken.expiresAt > Date.now()) {
    return memoryToken.token
  }
  try {
    await SocialLogin.refresh({ provider: 'google', options: {} })
  } catch (err) {
    // getAuthorizationCode() logs out when the stored ID token (about an hour) has expired, so
    // after a failed renewal only ask it when the failure says nothing about the session itself
    // (refresh needs a foreground Activity; the stored tokens may still be valid).
    const message = err instanceof Error ? err.message : String(err)
    if (isSignedOutError(err)) throw new Error('Google 登入已失效，請重新登入。')
    if (!/Activity/.test(message)) {
      throw new Error(isOffline() ? '目前沒有網路，連上後再試一次。' : '暫時無法連上 Google，請稍後再試。')
    }
  }
  const code = await SocialLogin.getAuthorizationCode({ provider: 'google' })
  if (!code.accessToken) {
    throw new Error('無法取得 Google 權杖，請重新登入。')
  }
  rememberToken(code.accessToken, null)
  return code.accessToken
}

export async function getAccessToken(): Promise<string> {
  return refreshAccessToken(false)
}

export async function isGoogleSignedIn(): Promise<boolean> {
  if (!isGoogleConfigured()) return false
  try {
    await initGoogleAuth()
    const { isLoggedIn } = await SocialLogin.isLoggedIn({ provider: 'google' })
    return isLoggedIn
  } catch {
    return false
  }
}

export type SessionRestore = 'signed-in' | 'signed-out' | 'offline'

/**
 * Restores the Google session on app start without asking the user.
 *
 * The plugin keeps a Google ID token that lasts about an hour. isLoggedIn() treats an expired one
 * as signed out and logs out, which also turns off Credential Manager auto-select, so every cold
 * start more than an hour after sign-in (an APK update included) went back to the setup screen.
 * refresh() keeps a still-valid session and otherwise silently signs the previously authorized
 * account in again and re-authorizes the stored scopes. It never logs out: when it cannot renew,
 * the next start can still try again, and without a network the cached account stays signed in.
 */
export async function restoreGoogleSession(): Promise<SessionRestore> {
  if (!isGoogleConfigured()) return 'signed-out'
  try {
    await initGoogleAuth()
    await SocialLogin.refresh({ provider: 'google', options: {} })
    return 'signed-in'
  } catch (err) {
    memoryToken = null
    if (!isSignedOutError(err) && isOffline()) return 'offline'
    return 'signed-out'
  }
}

export async function signOutGoogle(): Promise<void> {
  memoryToken = null
  try {
    if (initialized) {
      await SocialLogin.logout({ provider: 'google' })
    }
  } catch {
    // ignore
  }
  await storage.clearAuth()
}
