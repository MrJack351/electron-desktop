const constantRouterMap = [
  {
    path: '/',
    redirect: { name: 'HomeIndex' }
  },
  {
    path: '/home',
    name: 'HomeIndex',
    component: () => import('@/views/home/Index.vue')
  },
];

export default constantRouterMap;
