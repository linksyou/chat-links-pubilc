<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useMessage } from 'naive-ui'
import { AuthApiError } from '../api/auth'
import { useAuthStore } from '../store/auth'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const authStore = useAuthStore()

const name = ref('')
const email = ref('')
const password = ref('')
const errorMessage = ref('')

const canSubmit = computed(() => email.value.trim().length > 0 && password.value.length >= 8 && !authStore.isLoading)

function getRedirectPath() {
  const redirect = route.query.redirect
  if (typeof redirect === 'string' && redirect.startsWith('/')) {
    return redirect
  }

  return '/'
}

async function submitRegister() {
  if (!canSubmit.value) {
    return
  }

  errorMessage.value = ''

  try {
    await authStore.register({
      name: name.value.trim() || undefined,
      email: email.value.trim(),
      password: password.value
    })
    message.success('注册成功')
    await router.push(getRedirectPath())
  } catch (error) {
    errorMessage.value = error instanceof AuthApiError ? error.message : '注册失败，请稍后重试'
  }
}
</script>

<template>
  <main class="auth-page">
    <section class="auth-panel" aria-labelledby="register-title">
      <div class="brand-mark" aria-hidden="true">CL</div>
      <div class="auth-heading">
        <p class="eyebrow">ChatLinks Account</p>
        <h1 id="register-title">创建账号</h1>
      </div>

      <form class="auth-form" @submit.prevent="submitRegister">
        <label class="field-label" for="register-name">昵称</label>
        <input
          id="register-name"
          v-model="name"
          class="field-input"
          type="text"
          autocomplete="name"
          maxlength="80"
          placeholder="可选"
        >

        <label class="field-label" for="register-email">邮箱</label>
        <input
          id="register-email"
          v-model="email"
          class="field-input"
          type="email"
          autocomplete="email"
          placeholder="you@example.com"
          required
        >

        <label class="field-label" for="register-password">密码</label>
        <input
          id="register-password"
          v-model="password"
          class="field-input"
          type="password"
          autocomplete="new-password"
          placeholder="至少 8 位"
          minlength="8"
          required
        >

        <p v-if="errorMessage" class="form-error" role="alert">{{ errorMessage }}</p>

        <button class="primary-action" type="submit" :disabled="!canSubmit">
          <span>{{ authStore.isLoading ? '创建中' : '创建账号并进入聊天' }}</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 5V19M5 12H19"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
      </form>

      <p class="switch-copy">
        已有账号？
        <RouterLink :to="{ name: 'Login', query: route.query }">登录</RouterLink>
      </p>
    </section>
  </main>
</template>

<style scoped>
.auth-page {
  min-height: 100vh;
  width: 100vw;
  display: grid;
  place-items: center;
  padding: 28px;
  background:
    linear-gradient(135deg, rgba(244, 247, 251, 0.96), rgba(237, 242, 247, 0.96)),
    radial-gradient(circle at 18% 20%, rgba(37, 99, 235, 0.12), transparent 32%),
    radial-gradient(circle at 82% 72%, rgba(16, 185, 129, 0.12), transparent 30%);
  color: #1f2937;
}

.auth-panel {
  width: min(100%, 420px);
  padding: 30px;
  border-radius: 18px;
  border: 1px solid rgba(15, 23, 42, 0.1);
  background: rgba(255, 255, 255, 0.84);
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.14);
  backdrop-filter: blur(18px);
}

.brand-mark {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #111827;
  color: #fff;
  font-weight: 800;
  margin-bottom: 22px;
}

.auth-heading {
  margin-bottom: 24px;
}

.eyebrow {
  margin: 0 0 8px;
  color: #2563eb;
  font-size: 12px;
  font-weight: 700;
}

h1 {
  margin: 0;
  font-size: 28px;
  line-height: 1.2;
}

.auth-form {
  display: flex;
  flex-direction: column;
}

.field-label {
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 8px;
}

.field-input {
  height: 44px;
  width: 100%;
  border: 1px solid rgba(15, 23, 42, 0.14);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.96);
  color: #111827;
  padding: 0 12px;
  font-size: 14px;
  outline: none;
  margin-bottom: 16px;
  transition: border-color 0.18s ease, box-shadow 0.18s ease;
}

.field-input:focus {
  border-color: rgba(37, 99, 235, 0.5);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
}

.form-error {
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(220, 38, 38, 0.08);
  color: #b91c1c;
  font-size: 13px;
  line-height: 1.45;
}

.primary-action {
  height: 44px;
  border: none;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: #111827;
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: transform 0.18s ease, box-shadow 0.18s ease, opacity 0.18s ease;
}

.primary-action:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 12px 26px rgba(15, 23, 42, 0.18);
}

.primary-action:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}

.switch-copy {
  margin: 18px 0 0;
  color: #6b7280;
  font-size: 14px;
  text-align: center;
}

.switch-copy a {
  color: #2563eb;
  font-weight: 700;
  text-decoration: none;
}

html[data-theme='dark'] .auth-page {
  background:
    linear-gradient(135deg, rgba(17, 24, 39, 0.98), rgba(24, 32, 45, 0.98)),
    radial-gradient(circle at 18% 20%, rgba(96, 165, 250, 0.18), transparent 32%),
    radial-gradient(circle at 82% 72%, rgba(52, 211, 153, 0.14), transparent 30%);
  color: #f8fafc;
}

html[data-theme='dark'] .auth-panel {
  background: rgba(17, 24, 39, 0.82);
  border-color: rgba(255, 255, 255, 0.08);
}

html[data-theme='dark'] .field-input {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.12);
  color: #f8fafc;
}

html[data-theme='dark'] .switch-copy {
  color: rgba(226, 232, 240, 0.72);
}

@media (max-width: 520px) {
  .auth-page {
    padding: 16px;
  }

  .auth-panel {
    padding: 24px;
    border-radius: 16px;
  }
}
</style>
