<script setup lang="ts">
import {
  NConfigProvider,
  NGlobalStyle,
  NMessageProvider,
  darkTheme,
  useOsTheme
} from 'naive-ui'
import { computed } from 'vue'

const osTheme = useOsTheme()
const theme = computed(() => (osTheme.value === 'dark' ? darkTheme : null))

// 定义高级流线型自定义主题（更显高级的紫罗兰/深邃黑配色）
const themeOverrides = {
  common: {
    primaryColor: '#2563eb',
    primaryColorHover: '#3b82f6',
    primaryColorPressed: '#1d4ed8',
    borderRadius: '8px',
    fontFamily: '"Inter", system-ui, sans-serif'
  }
}
</script>

<template>
  <n-config-provider :theme="theme" :theme-overrides="themeOverrides" class="app-provider">
    <n-global-style />
    <n-message-provider>
      <router-view />
    </n-message-provider>
  </n-config-provider>
</template>

<style scoped>
.app-provider {
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
}
</style>
