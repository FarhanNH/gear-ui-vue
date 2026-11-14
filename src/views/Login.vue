<template>
  <div class="login-wrapper" role="main">
    <div class="login-card">
      <h1 class="login-title">Gear Secret Management</h1>
      <p class="login-subtitle">Sign in to continue</p>

      <form class="login-form" @submit.prevent="handleLogin" novalidate>
        <!-- Error banner -->
        <div
          v-if="error"
          class="error-banner"
          role="alert"
          aria-live="polite"
        >
          {{ error }}
        </div>

        <!-- Username -->
        <div class="field">
          <label for="username" class="field-label">Username</label>
          <input
            id="username"
            v-model="username"
            type="text"
            class="field-input"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            required
            :disabled="loading"
            aria-required="true"
            :aria-invalid="!!error"
            placeholder="Enter your username"
          />
        </div>

        <!-- Password -->
        <div class="field">
          <label for="password" class="field-label">Password</label>
          <input
            id="password"
            v-model="password"
            type="password"
            class="field-input"
            autocomplete="current-password"
            required
            :disabled="loading"
            aria-required="true"
            :aria-invalid="!!error"
            placeholder="Enter your password"
          />
        </div>

        <!-- Turnstile widget (rendered only when VITE_TURNSTILE_SITE_KEY is set) -->
        <div v-if="hasTurnstile" class="turnstile-field">
          <div ref="turnstileContainer" class="turnstile-widget"></div>
          <p v-if="widgetError" class="widget-error" role="alert">
            {{ widgetError }}
          </p>
        </div>

        <!-- Submit -->
        <button
          type="submit"
          class="login-button"
          :disabled="loading || !username || !password || (hasTurnstile && !turnstileToken)"
          :aria-busy="loading"
        >
          <span v-if="loading" class="spinner" aria-hidden="true"></span>
          {{ loading ? 'Signing in…' : 'Sign in' }}
        </button>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/store/auth'

interface TurnstileRenderOptions {
  sitekey: string
  callback: (token: string) => void
  'expired-callback'?: () => void
  'error-callback'?: () => void
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string
  reset: (widgetId?: string) => void
  remove: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim()

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()

const username = ref('')
const password = ref('')
const error = ref('')
const loading = ref(false)

const hasTurnstile = Boolean(TURNSTILE_SITE_KEY)
const turnstileContainer = ref<HTMLElement | null>(null)
const turnstileToken = ref('')
const widgetError = ref('')
const widgetId = ref<string | null>(null)

function loadTurnstileScript(): Promise<TurnstileApi> {
  if (window.turnstile) {
    return Promise.resolve(window.turnstile)
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]`)
    if (existing) {
      const onLoad = () => {
        existing.removeEventListener('load', onLoad)
        existing.removeEventListener('error', onError)
        if (window.turnstile) resolve(window.turnstile)
        else reject(new Error('Turnstile API unavailable'))
      }
      const onError = () => {
        existing.removeEventListener('load', onLoad)
        existing.removeEventListener('error', onError)
        existing.remove()
        reject(new Error('Failed to load Turnstile script'))
      }
      existing.addEventListener('load', onLoad)
      existing.addEventListener('error', onError)
      return
    }

    const script = document.createElement('script')
    script.src = TURNSTILE_SCRIPT_URL
    script.async = true
    script.defer = true
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile)
      else reject(new Error('Turnstile API unavailable'))
    }
    script.onerror = () => {
      script.remove()
      reject(new Error('Failed to load Turnstile script'))
    }
    document.head.appendChild(script)
  })
}

onMounted(async () => {
  if (!hasTurnstile) return
  try {
    const api = await loadTurnstileScript()
    if (!turnstileContainer.value) return
    widgetId.value = api.render(turnstileContainer.value, {
      sitekey: TURNSTILE_SITE_KEY,
      callback: (token: string) => {
        turnstileToken.value = token
        widgetError.value = ''
      },
      'expired-callback': () => {
        turnstileToken.value = ''
      },
      'error-callback': () => {
        turnstileToken.value = ''
        widgetError.value = 'Security verification failed. Please refresh and try again.'
      },
    })
  } catch {
    widgetError.value = 'Security verification failed to load. Please check your connection or script blocker and refresh the page.'
  }
})

onUnmounted(() => {
  if (widgetId.value !== null && window.turnstile) {
    window.turnstile.remove(widgetId.value)
    widgetId.value = null
  }
})

async function handleLogin() {
  if (hasTurnstile && !turnstileToken.value) return

  error.value = ''
  loading.value = true

  try {
    await authStore.login(username.value, password.value, turnstileToken.value)
    const redirect = route.query.redirect
    const destination =
      typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//')
        ? redirect
        : '/secrets'
    router.push(destination)
  } catch (err: unknown) {
    error.value =
      err instanceof Error ? err.message : 'Login failed. Please try again.'
    turnstileToken.value = ''
    if (hasTurnstile && widgetId.value !== null && window.turnstile) {
      window.turnstile.reset(widgetId.value)
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.login-wrapper {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  background-color: #f5f5f5;
  padding: 1rem;
}

.login-card {
  background: #ffffff;
  border-radius: 8px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
  padding: 2.5rem 2rem;
  width: 100%;
  max-width: 400px;
}

.login-title {
  font-size: 1.5rem;
  font-weight: 600;
  margin: 0 0 0.25rem;
  color: #1a1a1a;
}

.login-subtitle {
  font-size: 0.9rem;
  color: #666;
  margin: 0 0 1.75rem;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.error-banner {
  background-color: #fef2f2;
  border: 1px solid #fca5a5;
  border-radius: 4px;
  color: #b91c1c;
  font-size: 0.875rem;
  padding: 0.75rem 1rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}

.field-label {
  font-size: 0.875rem;
  font-weight: 500;
  color: #374151;
}

.field-input {
  border: 1px solid #d1d5db;
  border-radius: 4px;
  font-size: 0.95rem;
  padding: 0.5rem 0.75rem;
  transition: border-color 0.15s, box-shadow 0.15s;
  outline: none;
  width: 100%;
  box-sizing: border-box;
}

.field-input:focus {
  border-color: #4f46e5;
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.15);
}

.field-input:disabled {
  background-color: #f9fafb;
  cursor: not-allowed;
  color: #9ca3af;
}

.turnstile-field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}

.turnstile-widget {
  min-height: 65px;
}

.widget-error {
  color: #b91c1c;
  font-size: 0.8125rem;
  margin: 0;
}

.login-button {
  align-items: center;
  background-color: #4f46e5;
  border: none;
  border-radius: 4px;
  color: #ffffff;
  cursor: pointer;
  display: flex;
  font-size: 0.95rem;
  font-weight: 500;
  gap: 0.5rem;
  justify-content: center;
  padding: 0.625rem 1rem;
  transition: background-color 0.15s;
  width: 100%;
}

.login-button:hover:not(:disabled) {
  background-color: #4338ca;
}

.login-button:disabled {
  background-color: #a5b4fc;
  cursor: not-allowed;
}

.spinner {
  border: 2px solid rgba(255, 255, 255, 0.4);
  border-top-color: #ffffff;
  border-radius: 50%;
  display: inline-block;
  height: 14px;
  width: 14px;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
