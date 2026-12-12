import { notFound } from 'next/navigation';
import { request, getCurrentUser } from '@/lib/server/api';
import { getDefaultCurrencyName } from '@/extensions/ledger/server';
import { isExtensionEnabled } from '@/extensions';
import { RankView } from '@/modules/forum/ui';

const ALLOWED_RANK_TYPES = new Set(['balance', 'totalEarned']);

export const metadata = {
  title: '排行榜',
  description: '查看社区活跃用户和财富榜单。',
  alternates: {
    canonical: '/rank',
  },
};

export default async function RankPage({ searchParams }) {
  if (!isExtensionEnabled('rewards')) {
    notFound();
  }

  const { type } = await searchParams;
  const rankType = ALLOWED_RANK_TYPES.has(type) ? type : 'balance';

  let rankError = null;
  const [currentUser, currencyName, rankData] = await Promise.all([
    getCurrentUser().catch(() => null),
    getDefaultCurrencyName().catch(() => '积分'),
    request(`/rewards/rank?limit=50&type=${encodeURIComponent(rankType)}`).catch((err) => {
      rankError = err?.message || '排行榜数据暂时无法加载，请稍后刷新重试';
      return { items: [], myRank: null };
    }),
  ]);

  const ranking = rankData?.items || [];
  const myRank = rankData?.myRank || null;

  return (
    <RankView
      rankType={rankType}
      currentUserId={currentUser?.id}
      currencyName={currencyName}
      ranking={ranking}
      myRank={myRank}
      error={rankError}
    />
  );
}
