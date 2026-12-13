import { userEnricher } from '../../services/user/index.js';
import { getUserBadges, getUsersBadges } from './services/badgeService.js';

/**
 * 为用户补充勋章信息（独立运行，不强绑定货币开关）
 */
export default function registerBadgeEnricher() {
  /**
   * 为单个用户补充勋章信息
   */
  const enrichUser = async (user) => {
    if (!user || !user.id) return;

    try {
      const badges = await getUserBadges(user.id);
      // 只展示用户设置为显示的勋章
      user.badges = badges.filter((b) => b.isDisplayed !== false);
    } catch (error) {
      console.error(`[勋章增强] 补充用户 ${user.id} 的勋章数据失败:`, error);
      user.badges = [];
    }
  };

  /**
   * 为多个用户批量补充勋章信息
   */
  const enrichUsers = async (users) => {
    if (!users || users.length === 0) return;

    const userIds = users.filter((u) => u.id).map((u) => u.id);
    const uniqueIds = [...new Set(userIds)];

    if (uniqueIds.length === 0) return;

    try {
      const badgesMap = await getUsersBadges(uniqueIds);

      users.forEach((user) => {
        if (user.id && badgesMap[user.id]) {
          // 只展示用户设置为显示的勋章
          user.badges = badgesMap[user.id].filter((b) => b.isDisplayed !== false);
        } else {
          user.badges = [];
        }
      });
    } catch (error) {
      console.error('[勋章增强] 批量补充用户勋章数据失败:', error);
      // 降级处理：设置为空数组
      users.forEach((user) => {
        if (!user.badges) user.badges = [];
      });
    }
  };

  userEnricher.register('badges', enrichUser);
  userEnricher.registerBatch('badges', enrichUsers);
}
