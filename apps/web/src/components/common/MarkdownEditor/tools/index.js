import { FormatTool, HeadingTool } from '@/components/common/MarkdownEditor/tools/format';
import { LinkTool, VideoTool, AudioTool } from '@/components/common/MarkdownEditor/tools/media';
import { TableTool } from '@/components/common/MarkdownEditor/tools/table';
import { ImageTool } from '@/components/common/MarkdownEditor/tools/image';
import { EmojiTool } from '@/components/common/MarkdownEditor/tools/emoji';
import { ProtectedTool } from '@/components/common/MarkdownEditor/tools/protected';
import { PollTool } from '@/components/common/MarkdownEditor/tools/poll';
import { LotteryTool } from '@/components/common/MarkdownEditor/tools/lottery';
import { AttachmentTool } from '@/components/common/MarkdownEditor/tools/attachment';
import { InsertMenu } from '@/components/common/MarkdownEditor/tools/insert';

export { InsertMenu };

// 工具注册表
export const ToolRegistry = {
  // 基础格式化
  bold: (props) => <FormatTool type="bold" {...props} />,
  italic: (props) => <FormatTool type="italic" {...props} />,
  strike: (props) => <FormatTool type="strike" {...props} />,
  code: (props) => <FormatTool type="code" {...props} />,
  codeBlock: (props) => <FormatTool type="codeBlock" {...props} />,
  quote: (props) => <FormatTool type="quote" {...props} />,
  bulletList: (props) => <FormatTool type="bulletList" {...props} />,
  orderedList: (props) => <FormatTool type="orderedList" {...props} />,
  checklist: (props) => <FormatTool type="checklist" {...props} />,
  horizontalRule: (props) => <FormatTool type="horizontalRule" {...props} />,
  
  // 复杂交互
  heading: HeadingTool,
  table: TableTool,
  link: LinkTool,
  video: VideoTool,
  audio: AudioTool,
  image: ImageTool,
  emoji: EmojiTool,
  protected: ProtectedTool,
  poll: PollTool,
  lottery: LotteryTool,
  attachment: AttachmentTool,
};
