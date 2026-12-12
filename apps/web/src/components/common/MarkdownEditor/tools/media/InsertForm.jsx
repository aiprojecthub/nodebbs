import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

// URL 输入表单面板（供 Popover 复用）
export const InsertUrlForm = ({ title, placeholder, onConfirm }) => {
  const [url, setUrl] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const trimmed = url.trim();
    if (trimmed) {
      onConfirm(trimmed);
      setUrl('');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2">
      <h4 className="font-medium leading-none text-sm mb-1">插入{title}</h4>
      <div className="flex gap-2">
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder={placeholder || '请输入链接地址'}
          className="h-8 text-sm"
          autoFocus
        />
        <Button type="submit" size="sm" className="h-8 px-2">
          <Check className="h-4 w-4" />
        </Button>
      </div>
    </form>
  );
};

// 插入弹窗组件
export const InsertForm = ({ title, placeholder, onConfirm, Icon, disabled }) => {
  const [isOpen, setIsOpen] = useState(false);

  const handleConfirm = (url) => {
    onConfirm(url);
    setIsOpen(false);
  };

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          title={title}
          disabled={disabled}
        >
          <Icon className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-3" align="start">
        <InsertUrlForm
          title={title}
          placeholder={placeholder}
          onConfirm={handleConfirm}
        />
      </PopoverContent>
    </Popover>
  );
};
