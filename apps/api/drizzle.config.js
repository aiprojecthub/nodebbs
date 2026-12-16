import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  out: './drizzle',
  schema: './src/db/schema.js',
  dialect: 'postgresql',
  // 排除统一迁移引擎自管理的元数据表，避免 drizzle-kit push 误判为待删除表
  tablesFilter: ['!_nodebbs_migrations'],
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
