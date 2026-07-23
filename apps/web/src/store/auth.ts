import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  clearAuthTokens,
  getCurrentUser,
  getRefreshToken,
  hasStoredAuthTokens,
  login as loginRequest,
  logout as logoutRequest,
  register as registerRequest,
  saveAuthTokens,
  type AuthUser,
  type LoginCredentials,
  type RegisterCredentials
} from '../api/auth'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const isInitialized = ref(false)
  const isLoading = ref(false)

  const isAuthenticated = computed(() => Boolean(user.value))

  function setAuthState(nextUser: AuthUser, accessToken: string, refreshToken: string) {
    saveAuthTokens(accessToken, refreshToken)
    user.value = nextUser
    isInitialized.value = true
  }

  function clearAuthState() {
    clearAuthTokens()
    user.value = null
    isInitialized.value = true
  }

  async function initialize() {
    if (isInitialized.value) {
      return user.value
    }

    if (!hasStoredAuthTokens()) {
      clearAuthState()
      return null
    }

    isLoading.value = true
    try {
      user.value = await getCurrentUser()
      isInitialized.value = true
      return user.value
    } catch {
      clearAuthState()
      return null
    } finally {
      isLoading.value = false
    }
  }

  async function login(credentials: LoginCredentials) {
    isLoading.value = true
    try {
      const response = await loginRequest(credentials)
      setAuthState(response.user, response.accessToken, response.refreshToken)
      return response.user
    } finally {
      isLoading.value = false
    }
  }

  async function register(credentials: RegisterCredentials) {
    isLoading.value = true
    try {
      const response = await registerRequest(credentials)
      setAuthState(response.user, response.accessToken, response.refreshToken)
      return response.user
    } finally {
      isLoading.value = false
    }
  }

  async function logout() {
    try {
      if (getRefreshToken()) {
        user.value = await getCurrentUser()
        await logoutRequest(getRefreshToken())
      }
    } catch {
      // Local sign-out should still complete when the server token is already invalid.
    } finally {
      clearAuthState()
    }
  }

  return {
    user,
    isAuthenticated,
    isInitialized,
    isLoading,
    clearAuthState,
    initialize,
    login,
    logout,
    register
  }
})
