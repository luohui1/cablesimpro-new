export const studioDocs = [
  { id: 'studio-start', title: '安装与启动', url: '/docs/studio/start/', note: '从源码启动 Studio，打开型号库。', code: '01' },
  { id: 'studio-types', title: '型号与规格书', url: '/docs/studio/types/', note: '导入结构表，核对数据来源与版次，再出规格书。', code: '02' },
  { id: 'studio-rating', title: '载流量与计算书', url: '/docs/studio/rating/', note: '选择型号和敷设条件，校核、比较并保存运行。', code: '03' },
  { id: 'studio-agent', title: 'Agent 与人工审阅', url: '/docs/studio/agent/', note: '查看结果卡与待审改动，决定什么可以写入。', code: '04' },
  { id: 'studio-deliveries', title: '交付文件与来源', url: '/docs/studio/deliveries/', note: '查找、下载并复核已保存的文件和来源记录。', code: '05' },
  { id: 'studio-scope', title: '适用范围与旧平台', url: '/docs/studio/scope/', note: '分清当前能力、参考试算和旧版工作流。', code: '06' },
] as const;
