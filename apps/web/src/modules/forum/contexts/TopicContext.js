'use client';

import { createContext, useContext } from 'react';
import { useTopicDetail } from '@/modules/forum/hooks/topic/useTopicDetail';

const TopicContext = createContext(null);

export function TopicProvider({
  children,
  initialTopic,
  initialRewardStats,
  initialIsRewardEnabled,
  currentPage,
  targetPostNumber = null,
}) {
  const topicLogic = useTopicDetail({
    initialTopic,
    initialRewardStats,
    initialIsRewardEnabled,
    currentPage,
    targetPostNumber,
  });

  return (
    <TopicContext.Provider value={topicLogic}>
      {children}
    </TopicContext.Provider>
  );
}

export function useTopicContext() {
  const context = useContext(TopicContext);
  if (!context) {
    throw new Error('useTopicContext must be used within a TopicProvider');
  }
  return context;
}
