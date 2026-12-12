import React from 'react';
import { Link as LinkIcon, Video as VideoIcon, Music as MusicIcon } from 'lucide-react';
import { InsertForm } from '@/components/common/MarkdownEditor/tools/media/InsertForm';

// 音视频插入工具单一配置源（供独立按钮与「+ 插入」菜单共用）
export const MEDIA_TOOL_CONFIG = {
  video: {
    title: '视频',
    placeholder: '支持 Bilibili/YouTube/MP4',
    buildBlock: (url) => `\n::video{src="${url}" width="100%"}\n`,
  },
  audio: {
    title: '音频',
    placeholder: '支持网易云音乐 / MP3 URL...',
    buildBlock: (url) => `\n::audio{src="${url}" width="100%"}\n`,
  },
};

export const LinkTool = ({ editor, disabled }) => {
  return (
    <InsertForm
      title="链接"
      placeholder="输入链接地址..."
      Icon={LinkIcon}
      disabled={disabled}
      onConfirm={(url) => editor.insertText('[', `](${url})`)}
    />
  );
};

export const VideoTool = ({ editor, disabled }) => {
  const { title, placeholder, buildBlock } = MEDIA_TOOL_CONFIG.video;
  return (
    <InsertForm
      title={title}
      placeholder={placeholder}
      Icon={VideoIcon}
      disabled={disabled}
      onConfirm={(url) => editor.insertBlock(buildBlock(url))}
    />
  );
};

export const AudioTool = ({ editor, disabled }) => {
  const { title, placeholder, buildBlock } = MEDIA_TOOL_CONFIG.audio;
  return (
    <InsertForm
      title={title}
      placeholder={placeholder}
      Icon={MusicIcon}
      disabled={disabled}
      onConfirm={(url) => editor.insertBlock(buildBlock(url))}
    />
  );
};
