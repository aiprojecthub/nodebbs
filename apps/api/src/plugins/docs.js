import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import fp from 'fastify-plugin';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { dirname } from '../utils/index.js';

const __dirname = dirname(import.meta.url);
const pkg = JSON.parse(
  await readFile(join(__dirname, '../../package.json'), 'utf-8')
);

async function docsPlugin(fastify, opts) {
  // Register Swagger
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'NodeBBS API',
        description:
          '基于 Fastify、Drizzle ORM 和 PostgreSQL 构建的完整论坛 API',
        version: pkg.version || '3.1.0',
      },
      servers: [
        {
          url: '/',
          description: '当前站点',
        },
        {
          url: 'https://nodebbs.com',
          description: 'NodeBBS 官方服务器',
        },
      ],
      tags: [
        { name: 'auth', description: '认证端点' },
        { name: 'users', description: '用户管理' },
        { name: 'categories', description: '分类管理' },
        { name: 'topics', description: '话题操作' },
        { name: 'posts', description: '帖子操作' },
        { name: 'tags', description: '标签管理' },
        { name: 'notifications', description: '通知系统' },
        { name: 'moderation', description: '审核工具' },
        { name: 'system', description: '通用' },
        { name: 'blocked-users', description: '拉黑用户' },
        { name: 'search', description: '搜索功能' },
        { name: 'settings', description: '系统设置' },
        { name: 'oauth', description: 'OAuth 认证' },
        { name: 'invitations', description: '邀请码管理' },
        { name: 'admin', description: '管理员专用接口' },
        { name: 'ledger', description: '账本系统' },
        { name: 'payment', description: '统一支付收单与退款' },
        { name: 'membership', description: '独立会员计划与等级管理' },
        { name: 'rewards', description: '积分奖励' },
        { name: 'shop', description: '社区商城' },
        { name: 'badges', description: '勋章系统' },
        { name: 'ads', description: '广告管理' },
        { name: 'captcha', description: '验证码服务' },
        { name: 'dashboard', description: '管理仪表盘' },
        { name: 'roles', description: 'RBAC 角色权限管理' },
        { name: 'message-providers', description: '发信通道提供商（邮件、短信）' },
        { name: 'webhook', description: 'Webhook 事件推送与投递日志' },
        { name: 'upload', description: '文件上传' },
        { name: 'storage-providers', description: '存储服务商管理' },
        { name: 'files', description: '文件管理' },
        { name: 'attachments', description: '帖子附件' },
        { name: 'drafts', description: '话题草稿' },
        { name: 'emojis', description: '表情包管理' },
        { name: 'conversations', description: '站内信会话系统' },
        { name: 'lotteries', description: '抽奖系统' },
        { name: 'oplogs', description: '操作日志' },
        { name: 'pages', description: '自定义页面' },
        { name: 'polls', description: '投票功能' },
        { name: 'sitemap', description: '站点地图' },
        { name: 'rss', description: 'RSS 订阅' },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
        schemas: {
          // ============ 通用 ============
          // 通用错误响应
          Error: {
            type: 'object',
            properties: {
              error: { type: 'string', description: '错误信息' },
              statusCode: { type: 'number', description: 'HTTP 状态码' },
              message: { type: 'string', description: '详细错误描述' },
            },
            required: ['error'],
          },
          // 分页元数据
          PaginationMeta: {
            type: 'object',
            description:
              '分页元数据。支持两种模式：\n' +
              '1. Page 模式（传统偏移分页）：返回 page + total，适用于需要页码跳转的场景\n' +
              '2. Cursor 模式（游标分页）：返回 nextCursor，适用于无限滚动的信息流场景',
            properties: {
              page: { type: 'number', description: '当前页码（Page 模式下有效）', minimum: 1 },
              limit: {
                type: 'number',
                description: '每页条数',
                minimum: 1,
                maximum: 100,
              },
              total: { type: 'number', description: '总记录数（Page 模式下返回，Cursor 模式下为 0）', minimum: 0 },
              nextCursor: {
                type: 'string',
                nullable: true,
                description:
                  '下一页游标（Cursor 模式下返回）。将此值作为下次请求的 cursor 参数即可获取下一页；为空表示已到末页',
              },
            },
            required: ['page', 'limit'],
          },
          // 分页响应（泛型模板）
          PaginatedResponse: {
            type: 'object',
            description:
              '统一分页响应格式，兼容 Page 模式和 Cursor 模式。\n' +
              '- Page 模式：请求参数 ?page=2&limit=20，响应包含 total\n' +
              '- Cursor 模式：请求参数 ?cursor=xxx&limit=20，响应包含 nextCursor',
            properties: {
              items: { type: 'array', description: '数据列表' },
              page: { type: 'number', description: '当前页码' },
              limit: { type: 'number', description: '每页条数' },
              total: { type: 'number', description: '总记录数（Cursor 模式下为 0）' },
              nextCursor: {
                type: 'string',
                nullable: true,
                description:
                  '下一页游标（仅 Cursor 模式返回）。将此值传入下次请求的 cursor 参数即可翻页',
              },
            },
            required: ['items', 'page', 'limit'],
          },

          // ============ 用户相关 ============
          // 用户基础信息
          UserBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '用户ID' },
              username: { type: 'string', description: '用户名' },
              name: { type: 'string', description: '显示名称' },
              avatar: {
                type: 'string',
                nullable: true,
                description: '头像URL',
              },
              role: {
                type: 'string',
                description: '主要角色标识（向后兼容）',
              },
              roles: {
                type: 'array',
                items: { $ref: '#/components/schemas/RoleBase' },
                description: '用户的所有角色',
              },
              isBanned: { type: 'boolean', description: '是否被封禁' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 用户完整信息
          UserFull: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '用户ID' },
              username: { type: 'string', description: '用户名' },
              email: { type: ['string', 'null'], description: '邮箱地址' },
              name: { type: 'string', description: '显示名称' },
              bio: { type: 'string', nullable: true, description: '个人简介' },
              avatar: { type: 'string', nullable: true, description: '头像URL' },
              role: {
                type: 'string',
                description: '主要角色标识（向后兼容）',
              },
              roles: {
                type: 'array',
                items: { $ref: '#/components/schemas/RoleBase' },
                description: '用户的所有角色',
              },
              isBanned: { type: 'boolean', description: '是否被封禁' },
              isEmailVerified: { type: 'boolean', description: '邮箱是否已验证' },
              isDeleted: { type: 'boolean', description: '是否已删除' },
              lastSeenAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '最后在线时间',
              },
              messagePermission: {
                type: 'string',
                enum: ['everyone', 'existing_only', 'disabled'],
                description: '站内信权限',
              },
              contentVisibility: {
                type: 'string',
                enum: ['everyone', 'authenticated', 'private'],
                description: '内容可见性',
              },
              usernameChangeCount: {
                type: 'number',
                description: '用户名修改次数',
              },
              usernameChangedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '上次用户名修改时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },
          // 用户资料（含统计信息）
          UserProfile: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '用户ID' },
              username: { type: 'string', description: '用户名' },
              name: { type: 'string', description: '显示名称' },
              bio: { type: 'string', nullable: true, description: '个人简介' },
              avatar: { type: 'string', nullable: true, description: '头像URL' },
              role: {
                type: 'string',
                description: '主要角色标识（向后兼容）',
              },
              roles: {
                type: 'array',
                items: { $ref: '#/components/schemas/RoleBase' },
                description: '用户的所有角色',
              },
              messagePermission: {
                type: 'string',
                enum: ['everyone', 'existing_only', 'disabled'],
                description: '站内信权限',
              },
              contentVisibility: {
                type: 'string',
                enum: ['everyone', 'authenticated', 'private'],
                description: '内容可见性',
              },
              topicCount: { type: 'number', description: '话题数量' },
              postCount: { type: 'number', description: '回复数量' },
              followerCount: { type: 'number', description: '粉丝数量' },
              followingCount: { type: 'number', description: '关注数量' },
              isFollowing: { type: 'boolean', description: '当前用户是否关注' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 话题相关 ============
          // 话题基础信息
          TopicBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '话题ID' },
              title: { type: 'string', description: '话题标题' },
              slug: { type: 'string', description: '话题标识' },
              categoryId: { type: 'number', description: '分类ID' },
              categoryName: { type: 'string', description: '分类名称' },
              categorySlug: { type: 'string', description: '分类标识' },
              categoryColor: { type: 'string', description: '分类颜色' },
              userId: { type: 'number', description: '作者ID' },
              username: { type: 'string', description: '作者用户名' },
              userAvatar: {
                type: 'string',
                nullable: true,
                description: '作者头像',
              },
              viewCount: { type: 'number', description: '浏览次数' },
              postCount: { type: 'number', description: '回复数量' },
              isPinned: { type: 'boolean', description: '是否置顶' },
              isClosed: { type: 'boolean', description: '是否关闭' },
              lastPostAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '最后回复时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 话题详情
          TopicDetail: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '话题ID' },
              title: { type: 'string', description: '话题标题' },
              slug: { type: 'string', description: '话题标识' },
              content: { type: 'string', description: '话题内容' },
              categoryId: { type: 'number', description: '分类ID' },
              categoryName: { type: 'string', description: '分类名称' },
              categorySlug: { type: 'string', description: '分类标识' },
              categoryColor: { type: 'string', description: '分类颜色' },
              userId: { type: 'number', description: '作者ID' },
              username: { type: 'string', description: '作者用户名' },
              userName: { type: 'string', description: '作者显示名称' },
              userAvatar: {
                type: 'string',
                nullable: true,
                description: '作者头像',
              },
              viewCount: { type: 'number', description: '浏览次数' },
              postCount: { type: 'number', description: '回复数量' },
              firstPostId: { type: 'number', description: '第一条帖子ID' },
              firstPostLikeCount: { type: 'number', description: '第一条帖子点赞数' },
              isFirstPostLiked: { type: 'boolean', description: '是否点赞第一条帖子' },
              isPinned: { type: 'boolean', description: '是否置顶' },
              isClosed: { type: 'boolean', description: '是否关闭' },
              isDeleted: { type: 'boolean', description: '是否删除' },
              approvalStatus: {
                type: 'string',
                enum: ['pending', 'approved', 'rejected'],
                description: '审核状态',
              },
              editCount: { type: 'number', description: '编辑次数' },
              editedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '编辑时间',
              },
              lastPostNumber: { type: 'number', description: '最后回复楼层' },
              lastPostAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '最后回复时间',
              },
              tags: {
                type: 'array',
                items: { $ref: '#/components/schemas/TagBase' },
                description: '话题标签',
              },
              isBookmarked: { type: 'boolean', description: '是否已收藏' },
              isSubscribed: { type: 'boolean', description: '是否已订阅' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },

          // ============ 帖子相关 ============
          // 帖子基础信息
          PostBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '帖子ID' },
              topicId: { type: 'number', description: '话题ID' },
              topicTitle: { type: 'string', description: '话题标题' },
              topicSlug: { type: 'string', description: '话题标识' },
              userId: { type: 'number', description: '作者ID' },
              username: { type: 'string', description: '作者用户名' },
              userName: { type: 'string', description: '作者显示名称' },
              userAvatar: {
                type: 'string',
                nullable: true,
                description: '作者头像',
              },
              userRole: {
                type: 'string',
                description: '作者主要角色',
              },
              content: { type: 'string', description: '帖子内容' },
              postNumber: { type: 'number', description: '帖子序号（楼层）' },
              replyToPostId: {
                type: 'number',
                nullable: true,
                description: '回复的帖子ID',
              },
              likeCount: { type: 'number', description: '点赞数' },
              isLiked: { type: 'boolean', description: '是否已点赞' },
              approvalStatus: {
                type: 'string',
                enum: ['pending', 'approved', 'rejected'],
                description: '审核状态',
              },
              editCount: { type: 'number', description: '编辑次数' },
              editedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '编辑时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 帖子详情（含被回复帖子信息）
          PostDetail: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '帖子ID' },
              topicId: { type: 'number', description: '话题ID' },
              userId: { type: 'number', description: '作者ID' },
              username: { type: 'string', description: '作者用户名' },
              userName: { type: 'string', description: '作者显示名称' },
              userAvatar: {
                type: 'string',
                nullable: true,
                description: '作者头像',
              },
              userRole: {
                type: 'string',
                description: '作者主要角色',
              },
              content: { type: 'string', description: '帖子内容' },
              rawContent: { type: 'string', description: '原始内容' },
              postNumber: { type: 'number', description: '帖子序号' },
              replyToPostId: {
                type: 'number',
                nullable: true,
                description: '回复的帖子ID',
              },
              replyToPost: {
                type: 'object',
                nullable: true,
                description: '被回复的帖子信息',
              },
              likeCount: { type: 'number', description: '点赞数' },
              isLiked: { type: 'boolean', description: '是否已点赞' },
              isBlockedUser: { type: 'boolean', description: '是否被拉黑用户' },
              editCount: { type: 'number', description: '编辑次数' },
              editedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '编辑时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 分类相关 ============
          // 分类基础信息
          CategoryBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '分类ID' },
              name: { type: 'string', description: '分类名称' },
              slug: { type: 'string', description: '分类标识' },
              description: {
                type: 'string',
                nullable: true,
                description: '分类描述',
              },
              color: { type: 'string', description: '分类颜色' },
              icon: {
                type: 'string',
                nullable: true,
                description: '分类图标',
              },
              parentId: {
                type: 'number',
                nullable: true,
                description: '父分类ID',
              },
              position: { type: 'number', description: '排序位置' },
              isPrivate: { type: 'boolean', description: '是否私有（受限访问）' },
              allowedRoleIds: { type: 'array', items: { type: 'number' }, description: '私有分类允许访问的角色 ID 列表' },
              isFeatured: { type: 'boolean', description: '是否精选' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },

          // ============ 标签相关 ============
          // 标签基础信息
          TagBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '标签ID' },
              name: { type: 'string', description: '标签名称' },
              slug: { type: 'string', description: '标签标识' },
              description: {
                type: 'string',
                nullable: true,
                description: '标签描述',
              },
              topicCount: { type: 'number', description: '话题数量' },
            },
          },

          // ============ 通知相关 ============
          // 通知基础信息
          NotificationBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '通知ID' },
              userId: { type: 'number', description: '接收用户ID' },
              type: {
                type: 'string',
                description: '通知类型',
                enum: ['reply', 'like', 'mention', 'topic_reply', 'message', 'follow', 'reward_topic', 'reward_reply'],
              },
              message: { type: 'string', description: '通知消息' },
              metadata: {
                type: 'string',
                nullable: true,
                description: '额外数据（JSON，如徽章信息、打赏金额等）',
              },
              triggeredByUserId: {
                type: 'number',
                nullable: true,
                description: '触发用户ID',
              },
              topicId: {
                type: 'number',
                nullable: true,
                description: '相关话题ID',
              },
              postId: {
                type: 'number',
                nullable: true,
                description: '相关帖子ID',
              },
              isRead: { type: 'boolean', description: '是否已读' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 站内信相关 ============
          // 站内信消息
          Message: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '消息ID' },
              conversationId: { type: 'number', description: '会话ID' },
              senderId: { type: 'number', description: '发送者ID' },
              senderUsername: { type: 'string', description: '发送者用户名' },
              senderName: { type: 'string', description: '发送者显示名称' },
              senderAvatar: {
                type: 'string',
                nullable: true,
                description: '发送者头像',
              },
              recipientId: { type: 'number', description: '接收者ID' },
              content: { type: 'string', description: '消息内容' },
              isRead: { type: 'boolean', description: '是否已读' },
              readAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '已读时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 审核相关 ============
          // 举报信息
          Report: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '举报ID' },
              reportType: {
                type: 'string',
                enum: ['topic', 'post', 'user'],
                description: '举报类型',
              },
              targetId: { type: 'number', description: '被举报对象ID' },
              reporterId: { type: 'number', description: '举报人ID' },
              reporterUsername: { type: 'string', description: '举报人用户名' },
              reason: { type: 'string', description: '举报原因' },
              status: {
                type: 'string',
                enum: ['pending', 'resolved', 'dismissed'],
                description: '处理状态',
              },
              resolvedBy: {
                type: 'number',
                nullable: true,
                description: '处理人ID',
              },
              resolvedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '处理时间',
              },
              resolverNote: {
                type: 'string',
                nullable: true,
                description: '处理备注',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 操作日志
          OperationLog: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '日志ID' },
              action: {
                type: 'string',
                description: '操作类型',
              },
              targetType: {
                type: 'string',
                enum: ['topic', 'post', 'user', 'report', 'setting'],
                description: '目标类型',
              },
              targetId: { type: 'number', description: '目标ID' },
              targetLabel: {
                type: 'string',
                nullable: true,
                description: '目标快照（如话题标题、用户名等）',
              },
              moderatorId: { type: 'number', description: '操作者ID' },
              moderatorUsername: { type: 'string', description: '操作者用户名' },
              reason: {
                type: 'string',
                nullable: true,
                description: '操作原因',
              },
              previousStatus: {
                type: 'string',
                nullable: true,
                description: '操作前状态',
              },
              newStatus: {
                type: 'string',
                nullable: true,
                description: '操作后状态',
              },
              metadata: {
                type: 'string',
                nullable: true,
                description: '额外元数据（JSON）',
              },
              ip: {
                type: 'string',
                nullable: true,
                description: '操作者IP',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },

          // ============ 验证码相关 ============
          // 验证码
          Verification: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '验证码ID' },
              identifier: { type: 'string', description: '标识符' },
              value: { type: 'string', description: '验证值' },
              type: { type: 'string', description: '验证类型' },
              userId: {
                type: 'number',
                nullable: true,
                description: '关联用户ID',
              },
              attempts: { type: 'number', description: '验证失败次数' },
              expiresAt: {
                type: 'string',
                format: 'date-time',
                description: '过期时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 账本系统 (Ledger) ============
          // 货币定义
          SysCurrency: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '货币ID' },
              code: { type: 'string', description: '货币代码' },
              name: { type: 'string', description: '货币名称' },
              symbol: {
                type: 'string',
                nullable: true,
                description: '货币符号',
              },
              precision: { type: 'number', description: '精度（小数位）' },
              isActive: { type: 'boolean', description: '是否启用' },
              metadata: {
                type: 'string',
                nullable: true,
                description: '元数据',
              },
              config: {
                type: 'string',
                nullable: true,
                description: '配置信息',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 用户账户
          SysAccount: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '账户ID' },
              userId: { type: 'number', description: '用户ID' },
              currencyCode: { type: 'string', description: '货币代码' },
              balance: { type: 'number', description: '当前余额' },
              totalEarned: { type: 'number', description: '累计收入' },
              totalSpent: { type: 'number', description: '累计支出' },
              isFrozen: { type: 'boolean', description: '是否冻结' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },
          // 交易流水
          SysTransaction: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '交易ID' },
              userId: { type: 'number', description: '用户ID' },
              accountId: { type: 'number', description: '账户ID' },
              currencyCode: { type: 'string', description: '货币代码' },
              amount: { type: 'number', description: '交易金额' },
              balanceAfter: { type: 'number', description: '交易后余额' },
              type: { type: 'string', description: '交易类型' },
              referenceType: {
                type: 'string',
                nullable: true,
                description: '关联类型',
              },
              referenceId: {
                type: 'string',
                nullable: true,
                description: '关联ID',
              },
              relatedUserId: {
                type: 'number',
                nullable: true,
                description: '相关用户ID',
              },
              description: {
                type: 'string',
                nullable: true,
                description: '描述',
              },
              metadata: {
                type: 'string',
                nullable: true,
                description: '元数据',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 积分/奖励 (Rewards) ============
          // 用户签到
          UserCheckIn: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '记录ID' },
              userId: { type: 'number', description: '用户ID' },
              lastCheckInDate: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '最后签到时间',
              },
              checkInStreak: { type: 'number', description: '连续签到天数' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '首次签到时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },
          // 帖子打赏
          PostReward: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '打赏ID' },
              postId: { type: 'number', description: '帖子ID' },
              fromUserId: { type: 'number', description: '打赏者ID' },
              toUserId: { type: 'number', description: '受赏者ID' },
              amount: { type: 'number', description: '金额' },
              currency: { type: 'string', description: '货币类型' },
              message: {
                type: 'string',
                nullable: true,
                description: '打赏留言',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '打赏时间',
              },
            },
          },

          // ============ 商城 (Shop) ============
          // 商品
          ShopItem: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '商品ID' },
              type: { type: 'string', description: '商品类型' },
              name: { type: 'string', description: '商品名称' },
              description: {
                type: 'string',
                nullable: true,
                description: '商品描述',
              },
              price: { type: 'number', description: '站内货币价格（最小单位）' },
              currencyCode: { type: 'string', description: '站内货币代码' },
              allowLedgerPay: { type: 'boolean', description: '是否允许站内货币支付' },
              fiatPriceFen: { type: 'number', nullable: true, description: '人民币直购价（分）' },
              imageUrl: {
                type: 'string',
                nullable: true,
                description: '图片URL',
              },
              stock: {
                type: 'number',
                nullable: true,
                description: '库存（卡密商品由卡密池实时计算）',
              },
              durationDays: {
                type: 'number',
                nullable: true,
                description: '有效天数（null 表示永久）',
              },
              isGiftable: { type: 'boolean', description: '是否允许赠送好友' },
              buyerFormType: {
                type: 'string',
                enum: ['none', 'shipping', 'contact'],
                description: '买家下单表单类型',
              },
              isActive: { type: 'boolean', description: '是否上架' },
              metadata: {
                type: 'string',
                nullable: true,
                description: '元数据',
              },
              displayOrder: { type: 'number', description: '排序' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 用户物品
          UserItem: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '记录ID' },
              userId: { type: 'number', description: '用户ID' },
              itemId: { type: 'number', description: '商品ID' },
              quantity: { type: 'number', description: '持有数量' },
              status: { type: 'string', description: '状态' },
              isEquipped: { type: 'boolean', description: '是否装备' },
              expiresAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '过期时间',
              },
              metadata: {
                type: 'string',
                nullable: true,
                description: '元数据',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '获取时间',
              },
            },
          },

          // ============ 勋章 (Badges) ============
          // 勋章定义
          Badge: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '勋章ID' },
              slug: { type: 'string', description: '勋章标识' },
              name: { type: 'string', description: '勋章名称' },
              description: {
                type: 'string',
                nullable: true,
                description: '勋章描述',
              },
              iconUrl: { type: 'string', description: '图标URL' },
              category: { type: 'string', description: '分类' },
              unlockCondition: {
                type: 'string',
                nullable: true,
                description: '解锁条件',
              },
              displayOrder: { type: 'number', description: '排序' },
              isActive: { type: 'boolean', description: '是否启用' },
              metadata: {
                type: 'string',
                nullable: true,
                description: '元数据',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 用户勋章
          UserBadge: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '记录ID' },
              userId: { type: 'number', description: '用户ID' },
              badgeId: { type: 'number', description: '勋章ID' },
              earnedAt: {
                type: 'string',
                format: 'date-time',
                description: '获得时间',
              },
              source: {
                type: 'string',
                nullable: true,
                description: '来源',
              },
              isDisplayed: { type: 'boolean', description: '是否展示' },
              displayOrder: { type: 'number', description: '展示顺序' },
            },
          },

          // ============ 邀请码相关 ============
          // 邀请码
          InvitationCode: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '邀请码ID' },
              code: { type: 'string', description: '邀请码' },
              createdBy: { type: 'number', description: '创建者ID' },
              createdByUsername: { type: 'string', description: '创建者用户名' },
              usedBy: {
                type: 'number',
                nullable: true,
                description: '使用者ID',
              },
              usedByUsername: {
                type: 'string',
                nullable: true,
                description: '使用者用户名',
              },
              status: {
                type: 'string',
                enum: ['active', 'used', 'expired'],
                description: '状态',
              },
              maxUses: { type: 'number', description: '最大使用次数' },
              usedCount: { type: 'number', description: '已使用次数' },
              expiresAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '过期时间',
              },
              usedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '使用时间',
              },
              note: {
                type: 'string',
                nullable: true,
                description: '备注',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 系统设置相关 ============
          // 系统设置
          SystemSetting: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '设置ID' },
              key: { type: 'string', description: '设置键' },
              value: { type: 'string', description: '设置值' },
              valueType: {
                type: 'string',
                enum: ['string', 'boolean', 'number', 'json'],
                description: '值类型',
              },
              description: {
                type: 'string',
                nullable: true,
                description: '设置描述',
              },
              updatedBy: {
                type: 'number',
                nullable: true,
                description: '更新者ID',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },

          // ============ OAuth 相关 ============
          // OAuth 提供商配置
          OAuthProvider: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              provider: {
                type: 'string',
                description: '提供商标识',
              },
              isEnabled: { type: 'boolean', description: '是否启用' },
              displayName: {
                type: 'string',
                nullable: true,
                description: '显示名称',
              },
              displayOrder: { type: 'number', description: '显示顺序' },
            },
          },

          // ============ 邮件相关 ============
          // 邮件提供商配置
          EmailProvider: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              provider: {
                type: 'string',
                description: '提供商类型',
              },
              isEnabled: { type: 'boolean', description: '是否启用' },
              displayName: {
                type: 'string',
                nullable: true,
                description: '显示名称',
              },
              fromEmail: {
                type: 'string',
                nullable: true,
                description: '发件人邮箱',
              },
              fromName: {
                type: 'string',
                nullable: true,
                description: '发件人名称',
              },
            },
          },

          // ============ RBAC 相关 ============
          // 角色基础信息
          RoleBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '角色ID' },
              slug: { type: 'string', description: '角色标识' },
              name: { type: 'string', description: '角色名称' },
              description: {
                type: 'string',
                nullable: true,
                description: '角色描述',
              },
              color: {
                type: 'string',
                nullable: true,
                description: '角色颜色',
              },
              icon: {
                type: 'string',
                nullable: true,
                description: '角色图标',
              },
              isSystem: { type: 'boolean', description: '是否系统内置角色' },
              isDefault: { type: 'boolean', description: '是否默认角色' },
              isDisplayed: { type: 'boolean', description: '是否显示' },
              priority: { type: 'number', description: '优先级' },
              metadata: {
                type: 'string',
                nullable: true,
                description: '扩展元数据（JSON）',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 权限基础信息
          PermissionBase: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '权限ID' },
              slug: { type: 'string', description: '权限标识' },
              name: { type: 'string', description: '权限名称' },
              description: {
                type: 'string',
                nullable: true,
                description: '权限描述',
              },
              module: { type: 'string', description: '所属模块' },
              action: { type: 'string', description: '操作类型' },
              resourceType: {
                type: 'string',
                nullable: true,
                description: '资源类型',
              },
              isSystem: { type: 'boolean', description: '是否系统权限' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 角色权限关联
          RolePermission: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              roleId: { type: 'number', description: '角色ID' },
              permissionId: { type: 'number', description: '权限ID' },
              conditions: {
                type: 'string',
                nullable: true,
                description: '条件限制（JSON）',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },
          // 用户角色关联
          UserRole: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              userId: { type: 'number', description: '用户ID' },
              roleId: { type: 'number', description: '角色ID' },
              expiresAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '过期时间',
              },
              assignedBy: {
                type: 'number',
                nullable: true,
                description: '分配者ID',
              },
              assignedAt: {
                type: 'string',
                format: 'date-time',
                description: '分配时间',
              },
            },
          },

          // ============ 扫码登录相关 ============
          // 扫码登录请求
          QRLoginRequest: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              requestId: { type: 'string', description: '请求ID' },
              status: {
                type: 'string',
                enum: ['pending', 'confirmed', 'expired', 'cancelled'],
                description: '状态',
              },
              userId: {
                type: 'number',
                nullable: true,
                description: '确认用户ID',
              },
              expiresAt: {
                type: 'string',
                format: 'date-time',
                description: '过期时间',
              },
              confirmedAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: '确认时间',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 话题订阅相关 ============
          // 话题订阅
          Subscription: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              userId: { type: 'number', description: '用户ID' },
              topicId: { type: 'number', description: '话题ID' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '订阅时间',
              },
            },
          },

          // ============ 邀请规则相关 ============
          // 邀请规则
          InvitationRule: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'ID' },
              role: { type: 'string', description: '角色标识' },
              dailyLimit: { type: 'number', description: '每日限额' },
              maxUsesPerCode: { type: 'number', description: '每码最大使用次数' },
              expireDays: { type: 'number', description: '过期天数' },
              pointsCost: { type: 'number', description: '积分消耗' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
            },
          },

          // ============ 存储服务商相关 ============
          // 存储服务商配置
          StorageProvider: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '服务商ID' },
              slug: { type: 'string', description: '服务商标识' },
              type: { type: 'string', description: '服务商类型' },
              isEnabled: { type: 'boolean', description: '是否启用' },
              config: {
                type: 'object',
                nullable: true,
                description: '服务商配置（如 accessKey、bucket 等）',
              },
              displayName: {
                type: 'string',
                nullable: true,
                description: '显示名称',
              },
              displayOrder: { type: 'number', description: '排序权重' },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '创建时间',
              },
              updatedAt: {
                type: 'string',
                format: 'date-time',
                description: '更新时间',
              },
            },
          },
          // 创建存储服务商
          StorageProviderCreate: {
            type: 'object',
            required: ['slug', 'type', 'displayName'],
            properties: {
              slug: {
                type: 'string',
                minLength: 1,
                maxLength: 50,
                description: '服务商标识',
              },
              type: {
                type: 'string',
                minLength: 1,
                maxLength: 20,
                description: '服务商类型',
              },
              displayName: {
                type: 'string',
                minLength: 1,
                maxLength: 100,
                description: '显示名称',
              },
              config: {
                type: 'object',
                description: '服务商配置',
              },
            },
          },
          // 更新存储服务商
          StorageProviderUpdate: {
            type: 'object',
            properties: {
              isEnabled: { type: 'boolean', description: '是否启用' },
              config: { type: 'object', description: '服务商配置' },
              displayName: { type: 'string', description: '显示名称' },
              displayOrder: { type: 'number', description: '排序权重' },
            },
          },

          // ============ 文件管理相关 ============
          // 文件信息
          FileItem: {
            type: 'object',
            properties: {
              id: { type: 'integer', description: '文件ID' },
              userId: { type: 'integer', description: '上传者ID' },
              url: { type: 'string', description: '文件访问地址' },
              filename: { type: 'string', description: '存储文件名' },
              originalName: {
                type: 'string',
                nullable: true,
                description: '原始文件名',
              },
              category: { type: 'string', description: '文件分类' },
              mimetype: { type: 'string', description: 'MIME 类型' },
              size: { type: 'integer', description: '文件大小（字节）' },
              width: {
                type: 'integer',
                nullable: true,
                description: '图片宽度（仅图片）',
              },
              height: {
                type: 'integer',
                nullable: true,
                description: '图片高度（仅图片）',
              },
              provider: {
                type: 'string',
                nullable: true,
                description: '存储服务商标识',
              },
              metadata: {
                type: 'string',
                nullable: true,
                description: '扩展元数据（blurhash、exif 等）',
              },
              createdAt: {
                type: 'string',
                format: 'date-time',
                description: '上传时间',
              },
              user: {
                type: 'object',
                description: '上传者信息',
                properties: {
                  id: { type: 'integer', description: '用户ID' },
                  username: { type: 'string', description: '用户名' },
                  avatar: {
                    type: 'string',
                    nullable: true,
                    description: '头像URL',
                  },
                },
              },
            },
          },

          // ============ 表情包相关 ============
          // 表情包分组
          EmojiGroup: {
            type: 'object',
            properties: {
              id: { type: 'integer', description: '分组ID' },
              name: { type: 'string', description: '分组名称' },
              slug: { type: 'string', description: '分组标识' },
              order: { type: 'integer', description: '排序权重' },
              isActive: { type: 'boolean', description: '是否启用' },
              size: {
                type: 'integer',
                nullable: true,
                description: '表情尺寸（像素）',
              },
              emojis: {
                type: 'array',
                description: '分组下的表情列表',
                items: { $ref: '#/components/schemas/EmojiItem' },
              },
            },
          },
          // 创建表情包分组
          EmojiGroupCreate: {
            type: 'object',
            required: ['name', 'slug'],
            properties: {
              name: { type: 'string', maxLength: 50, description: '分组名称' },
              slug: {
                type: 'string',
                minLength: 1,
                maxLength: 10,
                description: '分组标识',
              },
              order: { type: 'integer', description: '排序权重' },
              isActive: { type: 'boolean', description: '是否启用' },
              size: {
                type: 'integer',
                nullable: true,
                description: '表情尺寸',
              },
            },
          },
          // 单个表情
          EmojiItem: {
            type: 'object',
            properties: {
              id: { type: 'integer', description: '表情ID' },
              code: { type: 'string', description: '表情代码' },
              url: { type: 'string', description: '表情图片地址' },
              order: { type: 'integer', description: '排序权重' },
              groupId: { type: 'integer', description: '所属分组ID' },
            },
          },
          // 创建表情
          EmojiCreate: {
            type: 'object',
            required: ['groupId', 'code', 'url'],
            properties: {
              groupId: { type: 'integer', description: '所属分组ID' },
              code: { type: 'string', description: '表情代码' },
              url: { type: 'string', description: '表情图片地址' },
            },
          },
          // 批量排序
          EmojiBatchReorder: {
            type: 'object',
            required: ['items'],
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'order'],
                  properties: {
                    id: { type: 'integer', description: '表情/分组ID' },
                    groupId: { type: 'integer', description: '目标分组ID（表情排序时需要）' },
                    order: { type: 'integer', description: '排序权重' },
                  },
                },
              },
            },
          },
        },
        responses: {
          // 400 错误响应
          BadRequest: {
            description: '请求参数错误',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Error' },
                examples: {
                  invalidParam: {
                    value: {
                      error: '请求参数无效',
                      statusCode: 400,
                    },
                  },
                },
              },
            },
          },
          // 401 未认证响应
          Unauthorized: {
            description: '未认证或认证失败',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Error' },
                examples: {
                  notAuth: {
                    value: {
                      error: '需要登录',
                      statusCode: 401,
                    },
                  },
                },
              },
            },
          },
          // 403 无权限响应
          Forbidden: {
            description: '无权限访问',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Error' },
                examples: {
                  noPermission: {
                    value: {
                      error: '无权限执行此操作',
                      statusCode: 403,
                    },
                  },
                },
              },
            },
          },
          // 404 未找到响应
          NotFound: {
            description: '资源未找到',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Error' },
                examples: {
                  notFound: {
                    value: {
                      error: '请求的资源不存在',
                      statusCode: 404,
                    },
                  },
                },
              },
            },
          },
          // 500 服务器错误响应
          InternalServerError: {
            description: '服务器内部错误',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Error' },
                examples: {
                  serverError: {
                    value: {
                      error: '服务器内部错误',
                      statusCode: 500,
                    },
                  },
                },
              },
            },
          },
        },
        parameters: {
          // 分页参数 - 页码
          PageParam: {
            name: 'page',
            in: 'query',
            description: '页码',
            required: false,
            schema: {
              type: 'number',
              minimum: 1,
              default: 1,
            },
          },
          // 分页参数 - 每页数量
          LimitParam: {
            name: 'limit',
            in: 'query',
            description: '每页数量',
            required: false,
            schema: {
              type: 'number',
              minimum: 1,
              maximum: 100,
              default: 20,
            },
          },
          // 分页参数 - 游标（用于游标分页模式）
          CursorParam: {
            name: 'cursor',
            in: 'query',
            description:
              '游标分页参数。传入上一次响应中的 nextCursor 值即可获取下一页。' +
              '首次请求不传或传任意值均视为从头开始。' +
              '仅在接口支持游标分页且排序方式兼容时生效（如 latest/newest），' +
              '计算型排序（如 popular/trending）会自动降级为 Page 模式。',
            required: false,
            schema: {
              type: 'string',
            },
          },
          // 搜索参数
          SearchParam: {
            name: 'search',
            in: 'query',
            description: '搜索关键词',
            required: false,
            schema: {
              type: 'string',
            },
          },
          // ID 路径参数
          IdParam: {
            name: 'id',
            in: 'path',
            description: '资源ID',
            required: true,
            schema: {
              type: 'number',
            },
          },
        },
      },
    },
  });

  // Register Swagger UI
  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'none',
      deepLinking: true,
    },
    staticCSP: true,
  });
}

export default fp(docsPlugin);
