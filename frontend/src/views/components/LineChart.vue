<template>
  <div ref="chartRef" class="chart-container" role="img" aria-label="最近 30 天每日新增客户柱状图"></div>
</template>

<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import * as echarts from 'echarts'

const props = defineProps({
  data: {
    type: Array,
    default: () => [],
  },
})

const chartRef = ref(null)
let chartInstance

function renderChart() {
  if (!chartRef.value) return
  if (!chartInstance) chartInstance = echarts.init(chartRef.value)

  chartInstance.setOption({
    color: ['#5277f7'],
    grid: { top: 28, right: 24, bottom: 42, left: 44 },
    tooltip: {
      trigger: 'axis',
      formatter: (items) => {
        const item = items[0]
        return `${item.axisValue}<br/>新增客户：${item.value}`
      },
    },
    xAxis: {
      type: 'category',
      boundaryGap: true,
      data: props.data.map((item) => item.date),
      axisLabel: {
        color: '#8190a5',
        hideOverlap: true,
        formatter: (value) => {
          const date = new Date(`${value}T00:00:00Z`)
          return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
        },
      },
      axisLine: { lineStyle: { color: '#e5eaf2' } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      min: 0,
      axisLabel: { color: '#8190a5' },
      splitLine: { lineStyle: { color: '#edf0f5', type: 'dashed' } },
    },
    series: [{
      name: '新增客户',
      type: 'bar',
      data: props.data.map((item) => item.count),
    }],
  }, true)
}

function resizeChart() {
  chartInstance?.resize()
}

onMounted(() => {
  renderChart()
  window.addEventListener('resize', resizeChart)
})

watch(() => props.data, renderChart, { deep: true })

onUnmounted(() => {
  window.removeEventListener('resize', resizeChart)
  chartInstance?.dispose()
  chartInstance = null
})
</script>

<style scoped>
.chart-container {
  width: 100%;
  height: 320px;
}
</style>
