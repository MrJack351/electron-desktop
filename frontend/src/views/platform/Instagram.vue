<template>
  <div class="container">
    <AsideCard title="Instagram" />
    <div class="empty">
      <el-empty description="新建并选择账号，在 Instagram 官方网页中登录" />
    </div>
  </div>
</template>

<script setup>
import AsideCard from '@/views/platform/AsideCard.vue'
</script>

<style scoped>
.container { display: flex; height: 100vh; }
.empty { flex-grow: 1; display: flex; align-items: center; justify-content: center; border-left: 1px solid #e0e0e0; }
</style>
