'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { userApi } from '@/lib/api';
import { toast } from 'sonner';

/**
 * 底座隐私设置 Hook
 * 管理通用内容可见性（站内信权限已解耦至 extensions/conversations 插槽）
 */
export function usePrivacySettings() {
  const { user, refreshUser } = useAuth();

  const [formData, setFormData] = useState({
    contentVisibility: 'everyone',
  });
  const [loading, setLoading] = useState(false);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (user && !initialized) {
      setFormData({
        contentVisibility: user.contentVisibility || 'everyone',
      });
      setInitialized(true);
    }
  }, [user, initialized]);

  const updateField = useCallback((field, value) => {
    if (value === '' || value === undefined || value === null) {
      return;
    }
    setFormData((prev) => ({ ...prev, [field]: value }));
  }, []);

  const handleSubmit = useCallback(async (e) => {
    e.preventDefault();

    setLoading(true);

    try {
      await userApi.updateProfile({
        contentVisibility: formData.contentVisibility,
      });

      toast.success('隐私设置更新成功');
      setLoading(false);
      refreshUser();
    } catch (err) {
      console.error('更新隐私设置失败:', err);
      toast.error(err.message || '更新失败');
      setLoading(false);
    }
  }, [formData, refreshUser]);

  return {
    formData,
    updateField,
    handleSubmit,
    loading,
  };
}
