# NodeBBS 数据库增量迁移目录（v3.0.0+）

本目录从 **v3.0.0** 基线起步，仅存放 **v3.0.0 之后**的增量数据库迁移脚本（`v2.x → v3.0.0` 一次性原地升级脚本位于 `../upgrades/v2-to-v3/`）。

## 命名与编写约定

- 文件名按字典序执行：`YYYYMMDD_NNN_<description>.sql` 或 `.js`（例如 `20260401_001_add_topic_cover.sql`）。
- SQL 脚本头部支持注释元信息：
  ```sql
  -- @version: 3.1.0
  -- @scope: core
  -- @description: 简短中文说明
  ```
  - `@scope` 可选值：`core`（默认）、`extension:<id>`（如 `extension:payment`）、`module:<name>`（如 `module:forum`）。
- 所有迁移必须**幂等可重入**（使用 `IF NOT EXISTS` / `DO $$ ... END $$`），严禁在单版本内直接 `DROP TABLE` / `DROP COLUMN`（遵循 Expand → Backfill → Contract 两版本废弃规范）。
