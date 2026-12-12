import { getSetting } from '../settingsService.js';

/**
 * 站点注册模式枚举
 */
export const REGISTRATION_MODES = {
  OPEN: 'open',
  INVITATION: 'invitation',
  CLOSED: 'closed',
};

const CHANNEL_MESSAGES = {
  oauth: {
    closed: '系统当前已关闭用户注册，无法通过 OAuth 创建新账号',
    invitation: '系统当前仅支持邀请注册，请先使用邀请码注册后再绑定第三方账号',
  },
  phone: {
    closed: '系统当前已关闭用户注册，无法通过手机号创建新账号',
    invitation: '系统当前仅支持邀请注册，请先使用邀请码注册后再绑定手机号',
  },
};

/**
 * 检查是否允许通过非常规注册渠道（OAuth、手机号验证码等）自动创建新账号
 *
 * 仅开放注册（open）模式允许自动建号；closed、invitation 或其他未知模式均拒绝。
 *
 * @param {'oauth'|'phone'} channel - 登录渠道
 * @returns {Promise<{ allowed: boolean, mode: string, error?: string }>}
 */
export async function checkAutoRegistrationAllowed(channel = 'oauth') {
  const mode = await getSetting('registration_mode', REGISTRATION_MODES.OPEN);

  if (mode === REGISTRATION_MODES.OPEN) {
    return { allowed: true, mode };
  }

  const messages = CHANNEL_MESSAGES[channel] || CHANNEL_MESSAGES.oauth;

  if (mode === REGISTRATION_MODES.CLOSED) {
    return { allowed: false, mode, error: messages.closed };
  }

  if (mode === REGISTRATION_MODES.INVITATION) {
    return { allowed: false, mode, error: messages.invitation };
  }

  return {
    allowed: false,
    mode,
    error: '系统当前不允许直接创建新账号',
  };
}
