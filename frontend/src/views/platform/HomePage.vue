<template>
  <main class="dashboard">
    <header class="page-header">
      <div>
        <p class="eyebrow">SEATOOLBOX</p>
        <h1>工作台</h1>
        <p class="subtitle">客户与账号概览</p>
      </div>
      <el-button :loading="loading" @click="loadOverview">刷新数据</el-button>
    </header>

    <el-alert
      v-if="loadError"
      :title="loadError"
      type="error"
      :closable="false"
      show-icon
    />

    <section class="metrics" aria-label="客户与账号统计">
      <el-card class="metric-card" shadow="hover">
        <span class="metric-label">已观察客户</span>
        <strong class="metric-value">{{ overview?.totalCustomers ?? '—' }}</strong>
        <span class="metric-footnote">按平台、账号和客户分别去重</span>
      </el-card>
      <el-card class="metric-card" shadow="hover">
        <span class="metric-label">近 30 天新增客户</span>
        <strong class="metric-value">{{ overview?.recentAcquisitions ?? '—' }}</strong>
        <span class="metric-footnote">按首次可验证入站事件统计</span>
      </el-card>
      <el-card class="metric-card" shadow="hover">
        <span class="metric-label">已登录账号</span>
        <strong class="metric-value">
          {{ overview ? `${overview.activeAccounts} / ${overview.totalAccounts}` : '—' }}
        </strong>
        <span class="metric-footnote">来自本机平台会话状态</span>
      </el-card>
      <el-card class="metric-card translation-card" shadow="hover">
        <span class="metric-label">实时收件翻译</span>
        <strong class="translation-state" :class="{ ready: translationStatus?.configured }">
          {{ translationStatus?.configured ? '本机离线模型就绪' : '本机离线模型不可用' }}
        </strong>
        <span class="metric-footnote">
          无需 API 或外部服务，仅支持翻译为简体中文
        </span>
        <span v-if="translationStatus?.legacyService" class="metric-footnote">
          已改用本机离线模式；旧服务配置和密钥仍保存在本机，不再使用。
        </span>
      </el-card>
    </section>

    <el-card class="chart-card" shadow="never">
      <div class="section-heading">
        <div>
          <h2>最近 30 天客户新增</h2>
          <p>只统计启用后首次观察到的可验证入站客户，不能回溯此前历史。按本地日期显示。</p>
          <p>当前仅识别部分 WhatsApp 个人消息；无法确定时间的消息、群聊及其他平台不计入，不能将零视为没有客户。</p>
          <p v-if="overview?.trackingStartedAt">统计起点：{{ new Date(overview.trackingStartedAt).toLocaleString() }}</p>
          <p v-if="overview?.telegramKMigration?.retainedCards || overview?.telegramKMigration?.retainedHistory">
            TelegramK 入口已移除；可能共享或归属不明的历史已保留。
          </p>
        </div>
        <el-tag v-if="overview" effect="plain" round>当前筛选 {{ filteredCustomers.length }} 位客户</el-tag>
      </div>

      <div class="filters">
        <el-select v-model="selectedPlatform" placeholder="全部平台">
          <el-option label="全部平台" value="" />
          <el-option v-for="platform in platforms" :key="platform" :label="platform" :value="platform" />
        </el-select>
        <el-select v-model="selectedAccount" placeholder="全部账号">
          <el-option label="全部账号" value="" />
          <el-option v-for="account in filteredAccounts" :key="account.key" :label="account.label" :value="account.key" />
        </el-select>
      </div>
      <LineChart
        v-if="hasRecentAcquisitions"
        :data="filteredDaily"
      />
      <el-empty
        v-else-if="overview && !loading"
        description="最近 30 天暂无新增客户记录"
        :image-size="88"
      >
        <template #default>
          <p class="empty-note">
            仅支持可验证的新入站事件；旧档案和未识别的平台不会补造数据。
          </p>
        </template>
      </el-empty>
      <el-skeleton v-else :rows="5" animated />
    </el-card>

    <el-card class="chart-card" shadow="never">
      <h2>客户列表</h2>
      <el-table :data="filteredCustomers" empty-text="没有可验证的客户记录">
        <el-table-column prop="platform" label="平台" />
        <el-table-column prop="accountLabel" label="所属账号" />
        <el-table-column prop="customerId" label="客户号码" />
        <el-table-column label="首次观察到入站">
          <template #default="{ row }">{{ new Date(row.firstSeen).toLocaleString() }}</template>
        </el-table-column>
      </el-table>
    </el-card>
  </main>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import LineChart from '../components/LineChart.vue'
import { ipc } from '@/utils/ipcRenderer'

const overview = ref(null)
const translationStatus = ref(null)
const loading = ref(false)
const loadError = ref('')
let refreshTimer
const selectedPlatform = ref('')
const selectedAccount = ref('')
const platforms = computed(() => [...new Set([
  ...(overview.value?.accounts || []).map((item) => item.platform),
  ...(overview.value?.customers || []).map((item) => item.platform),
])].sort())
const filteredAccounts = computed(() => {
  const all = new Map()
  for (const account of overview.value?.accounts || []) {
    all.set(`${account.platform}\0${account.cardId}`, account.label)
  }
  for (const customer of overview.value?.customers || []) {
    const key = `${customer.platform}\0${customer.cardId}`
    if (!all.has(key)) all.set(key, customer.accountLabel)
  }
  return [...all].filter(([key]) => !selectedPlatform.value || key.startsWith(`${selectedPlatform.value}\0`))
    .map(([key, label]) => ({ key, label }))
})
watch(selectedPlatform, () => { selectedAccount.value = '' })
const filteredCustomers = computed(() => (overview.value?.customers || []).filter((item) =>
  (!selectedPlatform.value || item.platform === selectedPlatform.value)
  && (!selectedAccount.value || `${item.platform}\0${item.cardId}` === selectedAccount.value)))
const filteredDaily = computed(() => {
  const counts = new Map((overview.value?.dailyAcquisitions || []).map((day) => [day.date, 0]))
  const now = Date.now()
  for (const customer of filteredCustomers.value) {
    if (counts.has(customer.date) && new Date(customer.firstSeen).getTime() <= now) {
      counts.set(customer.date, counts.get(customer.date) + 1)
    }
  }
  return [...counts].map(([date, count]) => ({ date, count }))
})

const hasRecentAcquisitions = computed(() =>
  filteredDaily.value.some((day) => day.count > 0)
)
async function loadOverview() {
  if (!ipc) {
    loadError.value = '统计数据仅在桌面应用中可用。'
    return
  }
  loading.value = true
  loadError.value = ''
  try {
    const result = await ipc.invoke('controller.dashboard.getOverview')
    if (!result?.status) throw new Error(result?.message || '读取统计数据失败。')
    overview.value = result.data
  } catch (error) {
    loadError.value = error.message || '读取统计数据失败，请重试。'
  } finally {
    loading.value = false
  }
}

async function loadTranslationStatus() {
  if (!ipc) return
  try {
    translationStatus.value = await ipc.invoke('translation-status')
  } catch (error) {
    ElMessage.error(error.message || '读取翻译配置失败。')
  }
}

onMounted(() => {
  loadOverview()
  loadTranslationStatus()
  refreshTimer = window.setInterval(loadOverview, 30000)
})

onUnmounted(() => {
  window.clearInterval(refreshTimer)
})
</script>

<style scoped>
.filters { display: flex; gap: 12px; margin: 20px 0; }
.chart-card + .chart-card { margin-top: 20px; }
.dashboard {
  box-sizing: border-box;
  min-height: 100vh;
  padding: 32px;
  overflow: auto;
  color: #172b4d;
  background:
    radial-gradient(ellipse at 92% 0%, rgba(82, 133, 255, 0.1), transparent 34%),
    #f5f7fb;
}

.page-header,
.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}

.page-header {
  margin-bottom: 24px;
}

.eyebrow {
  margin: 0 0 6px;
  color: #597ef7;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
}

h1,
h2,
p {
  margin-top: 0;
}

h1 {
  margin-bottom: 4px;
  font-size: 28px;
}

.subtitle,
.section-heading p {
  margin-bottom: 0;
  color: #718096;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 20px;
}

.metric-card {
  min-height: 162px;
  border: 0;
  border-radius: 12px;
}

.metric-card :deep(.el-card__body) {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}

.metric-label,
.metric-footnote {
  color: #718096;
  font-size: 13px;
}

.metric-value {
  color: #172b4d;
  font-size: 32px;
  line-height: 1;
}

.metric-footnote {
  font-size: 12px;
}

.translation-state {
  color: #c05621;
  font-size: 18px;
}

.translation-state.ready {
  color: #25855a;
}

.chart-card {
  min-height: 380px;
  border: 0;
  border-radius: 12px;
}

.section-heading {
  margin-bottom: 12px;
}

.section-heading h2 {
  margin-bottom: 6px;
  font-size: 18px;
}

.section-heading p {
  font-size: 13px;
}

.empty-note {
  max-width: 520px;
  color: #718096;
  font-size: 13px;
  text-align: center;
}

.settings-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.settings-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.settings-note {
  color: #718096;
  font-size: 13px;
  line-height: 1.6;
}

@media (max-width: 1000px) {
  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .dashboard {
    padding: 20px 14px;
  }

  .metrics {
    grid-template-columns: 1fr;
  }

  .page-header,
  .section-heading {
    align-items: flex-start;
  }
}
</style>
