'use client';

import { DiscussionChatView } from '@/features/discussions/discussion-chat-view';
import { useParams } from 'next/navigation';

export default function ChatChannelRoutedPage() {
  const params = useParams();
  const serverId = Number(params?.serverId);
  const channelId = Number(params?.channelId);
  const validServer = Number.isInteger(serverId) && serverId > 0;
  const validChannel = Number.isInteger(channelId) && channelId > 0;

  return (
    <DiscussionChatView
      routeServerId={validServer ? serverId : undefined}
      routeChannelId={validChannel ? channelId : undefined}
    />
  );
}
