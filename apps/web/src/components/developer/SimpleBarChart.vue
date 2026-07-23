<script setup lang="ts">
const props = defineProps<{
  items: Array<{
    key: string
    label: string
    value: number
    secondaryValue?: number
  }>
  primaryLabel: string
  secondaryLabel?: string
}>()

function getMaxValue() {
  return props.items.reduce((maxValue, item) => Math.max(maxValue, item.value, item.secondaryValue ?? 0), 0)
}

function getBarHeight(value: number, maxValue: number) {
  if (maxValue <= 0) {
    return 0
  }

  return Math.max((value / maxValue) * 100, value > 0 ? 4 : 0)
}
</script>

<template>
  <div class="chart-shell">
    <div class="chart-legend">
      <span><i class="legend-dot primary"></i>{{ primaryLabel }}</span>
      <span v-if="secondaryLabel"><i class="legend-dot secondary"></i>{{ secondaryLabel }}</span>
    </div>

    <div class="chart-bars">
      <div v-for="item in items" :key="item.key" class="chart-group">
        <div class="chart-columns">
          <div
            class="chart-bar primary"
            :style="{ height: `${getBarHeight(item.value, getMaxValue())}%` }"
            :title="`${item.label}: ${item.value}`"
          ></div>
          <div
            v-if="secondaryLabel"
            class="chart-bar secondary"
            :style="{ height: `${getBarHeight(item.secondaryValue ?? 0, getMaxValue())}%` }"
            :title="`${item.label}: ${item.secondaryValue ?? 0}`"
          ></div>
        </div>
        <span class="chart-label">{{ item.label }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart-shell {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
}

.chart-legend {
  display: flex;
  gap: 12px;
  font-size: 11px;
  color: var(--n-text-color-2);
}

.legend-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  margin-right: 6px;
}

.legend-dot.primary {
  background: #1d4ed8;
}

.legend-dot.secondary {
  background: #06b6d4;
}

.chart-bars {
  flex: 1 1 auto;
  min-height: 150px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(30px, 1fr));
  gap: 8px;
  align-items: end;
}

.chart-group {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.chart-columns {
  width: 100%;
  height: 100%;
  min-height: 116px;
  display: flex;
  align-items: end;
  justify-content: center;
  gap: 4px;
}

.chart-bar {
  width: 12px;
  border-radius: 8px 8px 0 0;
  transition: opacity 0.2s ease;
}

.chart-bar:hover {
  opacity: 0.82;
}

.chart-bar.primary {
  background: linear-gradient(180deg, #60a5fa, #1d4ed8);
}

.chart-bar.secondary {
  background: linear-gradient(180deg, #67e8f9, #0891b2);
}

.chart-label {
  width: 100%;
  font-size: 10px;
  color: var(--n-text-color-3);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
