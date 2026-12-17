<template>
  <main class="phrases">
    <h1>话术记事本</h1>
    <p>在 WhatsApp 或 Instagram 聊天输入框中只输入编号，再按 Tab 填入话术；不会自动发送，请检查后手动发送。不匹配时 Tab 保持原有功能。</p>
    <p>话术保存在本机，未加密。网页更新或语言设置可能影响输入框识别。</p>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <el-form label-position="top" @submit.prevent="save">
      <el-form-item label="数字编号（1–6 位，不以 0 开头）">
        <el-input v-model="number" :disabled="editing !== null" maxlength="6" placeholder="例如 1" />
      </el-form-item>
      <el-form-item label="话术内容">
        <el-input v-model="text" type="textarea" :rows="5" maxlength="10000" show-word-limit placeholder="输入常用话术，支持换行" />
      </el-form-item>
      <el-button type="primary" :loading="saving" :disabled="loading || !!error" @click="save">{{ editing === null ? '新增话术' : '保存修改' }}</el-button>
      <el-button v-if="editing !== null" @click="cancel">取消编辑</el-button>
    </el-form>
    <el-table :data="entries" empty-text="尚未保存话术" style="margin-top: 20px">
      <el-table-column prop="number" label="编号" width="90" />
      <el-table-column label="内容"><template #default="{ row }"><span class="phrase-text">{{ row.text }}</span></template></el-table-column>
      <el-table-column label="操作" width="150"><template #default="{ row }">
        <el-button link type="primary" :disabled="saving || !!error" @click="edit(row)">编辑</el-button>
        <el-button link type="danger" :disabled="saving || !!error" @click="remove(row)">删除</el-button>
      </template></el-table-column>
    </el-table>
  </main>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ipc } from '@/utils/ipcRenderer'

const entries = ref([])
const number = ref('')
const text = ref('')
const editing = ref(null)
const loading = ref(true)
const saving = ref(false)
const error = ref('')

onMounted(async () => {
  try { entries.value = await ipc.invoke('phrase-list') }
  catch { error.value = '无法读取本机话术，请检查数据文件；未覆盖已有数据。' }
  finally { loading.value = false }
})
function cancel() { editing.value = null; number.value = ''; text.value = '' }
function edit(row) { editing.value = row.number; number.value = row.number; text.value = row.text }
async function persist(next) {
  saving.value = true
  try { entries.value = await ipc.invoke('phrase-save', next); return true }
  catch (e) { ElMessage.error(e?.message || '保存失败，请检查编号和内容。'); return false }
  finally { saving.value = false }
}
async function save() {
  if (!/^[1-9]\d{0,5}$/.test(number.value) || !text.value.trim()) {
    ElMessage.error('请输入有效数字编号和话术内容。'); return
  }
  if (editing.value === null && entries.value.some((entry) => entry.number === number.value)) {
    ElMessage.error('该编号已存在。'); return
  }
  const next = entries.value.filter((entry) => entry.number !== editing.value)
  next.push({ number: number.value, text: text.value })
  next.sort((a, b) => Number(a.number) - Number(b.number))
  if (await persist(next)) { cancel(); ElMessage.success('话术已保存。') }
}
async function remove(row) {
  try { await ElMessageBox.confirm(`确定删除编号 ${row.number} 的话术？`, '删除话术', { type: 'warning' }) }
  catch { return }
  if (await persist(entries.value.filter((entry) => entry.number !== row.number))) {
    if (editing.value === row.number) cancel()
    ElMessage.success('话术已删除。')
  }
}
</script>

<style scoped>
.phrases { height: 100%; overflow: auto; padding: 28px; box-sizing: border-box; }
.phrases p { color: #606266; line-height: 1.5; }
.phrase-text { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
