export interface AuthUser {
  id: string
  email: string
  name: string | null
  createdAt: string
  updatedAt: string
}

export interface AuthResponse {
  user: AuthUser
  accessToken: string
  refreshToken: string
  tokenType: 'Bearer'
  expiresIn: number
}

export interface LoginCredentials {
  email: string
  password: string
}

export interface RegisterCredentials extends LoginCredentials {
  name?: string
}

interface ApiRequestOptions extends RequestInit {
  skipAuth?: boolean
  retryOnUnauthorized?: boolean
}

export class AuthApiError extends Error {
  readonly status: number
  readonly details?: unknown

  constructor(message: string, status: number, details?: unknown) {
    super(message)
    this.name = 'AuthApiError'
    this.status = status
    this.details = details
  }
}

const ACCESS_TOKEN_STORAGE_KEY = 'chat-link-access-token'
const REFRESH_TOKEN_STORAGE_KEY = 'chat-link-refresh-token'
const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '')
const API_BASE_URL = configuredApiBaseUrl || '/api'

let refreshPromise: Promise<AuthResponse | null> | null = null
let unauthorizedHandler: (() => void) | null = null

export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler
}

export function getAccessToken() {
  return localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY)
}

export function hasStoredAuthTokens() {
  return Boolean(getAccessToken() || getRefreshToken())
}

export function saveAuthTokens(accessToken: string, refreshToken: string) {
  localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, accessToken)
  localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, refreshToken)
}

export function clearAuthTokens() {
  localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY)
  localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY)
}

async function parseResponseBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) {
    return null
  }

  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function getErrorMessage(payload: unknown, fallback: string) {
  if (typeof payload === 'string' && payload.trim()) {
    return payload
  }

  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const error = (payload as { error?: { message?: unknown } }).error
    if (typeof error?.message === 'string' && error.message.trim()) {
      return error.message
    }
  }

  if (typeof payload === 'object' && payload !== null && 'message' in payload) {
    const message = (payload as { message?: unknown }).message
    if (Array.isArray(message)) {
      return message.join('\n')
    }

    if (typeof message === 'string' && message.trim()) {
      return message
    }
  }

  return fallback
}

function buildUrl(path: string) {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

function buildHeaders(options: ApiRequestOptions) {
  const headers = new Headers(options.headers)

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  if (!options.skipAuth) {
    const accessToken = getAccessToken()
    if (accessToken) {
      headers.set('Authorization', `Bearer ${accessToken}`)
    }
  }

  return headers
}

async function readJson<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return undefined as T
  }

  return (await response.json()) as T
}

export async function apiFetchResponse(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const { skipAuth, retryOnUnauthorized, ...fetchOptions } = options
  const response = await fetch(buildUrl(path), {
    ...fetchOptions,
    headers: buildHeaders(options)
  })

  if (response.status === 401 && !skipAuth && retryOnUnauthorized !== false) {
    const refreshed = await refreshAuthTokens()

    if (refreshed) {
      const retryOptions = { ...options, retryOnUnauthorized: false }
      const retryResponse = await fetch(buildUrl(path), {
        ...fetchOptions,
        headers: buildHeaders(retryOptions)
      })

      if (retryResponse.ok) {
        return retryResponse
      }

      const retryPayload = await parseResponseBody(retryResponse)
      throw new AuthApiError(
        getErrorMessage(retryPayload, `Request failed with status ${retryResponse.status}`),
        retryResponse.status,
        retryPayload
      )
    }

    clearAuthTokens()
    unauthorizedHandler?.()
    throw new AuthApiError('Unauthorized', 401)
  }

  if (!response.ok) {
    const payload = await parseResponseBody(response)
    throw new AuthApiError(
      getErrorMessage(payload, `Request failed with status ${response.status}`),
      response.status,
      payload
    )
  }

  return response
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const response = await apiFetchResponse(path, options)
  return readJson<T>(response)
}

async function refreshAuthTokens() {
  const refreshToken = getRefreshToken()
  if (!refreshToken) {
    return null
  }

  refreshPromise ??= fetch(buildUrl('/auth/refresh'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ refreshToken })
  })
    .then(async (response) => {
      if (!response.ok) {
        return null
      }

      const payload = await readJson<AuthResponse>(response)
      saveAuthTokens(payload.accessToken, payload.refreshToken)
      return payload
    })
    .catch(() => null)
    .finally(() => {
      refreshPromise = null
    })

  return refreshPromise
}

export function login(credentials: LoginCredentials) {
  return apiRequest<AuthResponse>('/auth/login', {
    method: 'POST',
    skipAuth: true,
    body: JSON.stringify(credentials)
  })
}

export function register(credentials: RegisterCredentials) {
  return apiRequest<AuthResponse>('/auth/register', {
    method: 'POST',
    skipAuth: true,
    body: JSON.stringify(credentials)
  })
}

export function getCurrentUser() {
  return apiRequest<AuthUser>('/auth/me')
}

export function logout(refreshToken?: string | null) {
  return apiRequest<{ success: true }>('/auth/logout', {
    method: 'POST',
    body: JSON.stringify(refreshToken ? { refreshToken } : {})
  })
}
