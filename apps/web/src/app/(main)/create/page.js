import { Suspense } from 'react';
import CreateTopicContent from './components/CreateTopicContent';

export const metadata = {
  title: '发布话题',
  description: '分享你的想法，开启一场精彩的讨论。',
};

export default function CreateTopic() {
  return (
    <Suspense fallback={null}>
      <CreateTopicContent />
    </Suspense>
  );
}

