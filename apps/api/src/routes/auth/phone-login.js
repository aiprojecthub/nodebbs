import {
  userEnricher,
  generateAutoUsername,
  generateDefaultDisplayName,
  needsUsernameSetup,
  checkAutoRegistrationAllowed,
} from '../../services/user/index.js';
import db from '../../db/index.js';
import { users } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import { normalizePhone, isPhoneNumber } from '../../utils/normalization.js';
import {
  verifyCode,
  deleteVerificationCode,
} from '../../services/verificationService.js';
import { EVENTS } from '../../constants/events.js';

export default async function phoneLoginRoute(fastify) {
  // 手机号验证码登录（用户不存在则自动注册）
  // 手机号+密码登录复用已有的 /auth/login 接口
  fastify.post(
    '/',
    {
      config: { rateLimitTier: 'auth' },
      schema: {
        tags: ['auth'],
        description: '手机号验证码登录（用户不存在则自动注册）',
        body: {
          type: 'object',
          required: ['phone', 'code'],
          properties: {
            phone: { type: 'string' },
            code: { type: 'string' },
          },
        },
      },
    },
    async (request, reply) => {
      const { code } = request.body;
      const phone = normalizePhone(request.body.phone);

      if (!phone || !isPhoneNumber(phone)) {
        return reply.code(400).send({ error: '请输入有效的手机号' });
      }

      // 验证验证码
      const verification = await verifyCode(phone, code, 'phone_login');
      if (!verification.valid) {
        return reply.code(400).send({ error: verification.error });
      }

      // 查找用户
      let [user] = await db
        .select()
        .from(users)
        .where(eq(users.phone, phone))
        .limit(1);

      let isNewUser = false;
      let needSetPassword = false;

      if (user) {
        // 用户已存在
        if (user.isDeleted) {
          return reply.code(403).send({ error: '该账号已被删除' });
        }

        // 被封禁用户可正常登录（只读 + 顶部常驻提示），写操作由 fastify.authenticate 拦截

        needSetPassword = !user.passwordHash;
      } else {
        // 检查注册模式（仅开放注册模式允许手机号登录自动建号）
        const autoReg = await checkAutoRegistrationAllowed('phone');
        if (!autoReg.allowed) {
          await deleteVerificationCode(phone, 'phone_login');
          return reply.code(403).send({ error: autoReg.error });
        }

        // 用户不存在，自动注册
        isNewUser = true;
        needSetPassword = true;

        const username = await generateAutoUsername('phone');

        const [newUser] = await db
          .insert(users)
          .values({
            username,
            email: null,
            passwordHash: null,
            phone,
            isPhoneVerified: true,
            name: generateDefaultDisplayName(username),
            role: 'user',
            registrationIp: request.ip,
          })
          .returning();

        // 分配默认角色
        await fastify.permission.assignDefaultRoleToUser(newUser.id, { isFirstUser: false });

        fastify.eventBus?.emit(EVENTS.USER_REGISTERED, {
          userId: newUser.id,
          username: newUser.username,
          name: newUser.name,
          method: 'phone',
          createdAt: newUser.createdAt,
        });

        user = newUser;
      }

      // 删除验证码
      await deleteVerificationCode(phone, 'phone_login');

      // 更新登录 IP & 确保手机已验证
      await db
        .update(users)
        .set({ isPhoneVerified: true, lastLoginIp: request.ip })
        .where(eq(users.id, user.id));

      // 生成 Token
      const token = reply.generateAuthToken({ id: user.id });

      // 丰富用户信息
      await userEnricher.enrich(user);

      // 移除敏感数据
      delete user.passwordHash;

      return {
        user: {
          ...user,
          needsUsernameSetup: needsUsernameSetup(user),
        },
        token,
        isNewUser,
        needSetPassword,
      };
    }
  );
}
