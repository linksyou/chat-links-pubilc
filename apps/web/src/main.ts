import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import router from './router'
import store from './store'
import { setUnauthorizedHandler } from './api/auth'
import { useAuthStore } from './store/auth'
import 'vfonts/Lato.css'
import 'vfonts/FiraCode.css'

const app = createApp(App)

app.use(store)

setUnauthorizedHandler(() => {
  const authStore = useAuthStore()
  authStore.clearAuthState()

  if (router.currentRoute.value.name !== 'Login') {
    void router.push({ name: 'Login', query: { redirect: router.currentRoute.value.fullPath } })
  }
})

app.use(router)

app.mount('#app')
