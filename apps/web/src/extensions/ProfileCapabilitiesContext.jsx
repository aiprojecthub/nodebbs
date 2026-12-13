'use client';

import { createContext, useContext } from 'react';

const EMPTY_CAPABILITIES = Object.freeze({});
const ProfileCapabilitiesContext = createContext(EMPTY_CAPABILITIES);

/**
 * 个人中心扩展运行时能力上下文（由 ProfileLayout 在服务端按需计算后注入）
 *
 * @param {object} props
 * @param {Record<string, boolean>} [props.capabilities]
 * @param {React.ReactNode} props.children
 */
export function ProfileCapabilitiesProvider({ capabilities, children }) {
  return (
    <ProfileCapabilitiesContext.Provider value={capabilities || EMPTY_CAPABILITIES}>
      {children}
    </ProfileCapabilitiesContext.Provider>
  );
}

/**
 * 读取个人中心当前可用的扩展能力映射（如 `{ recharge: true }`）
 * @returns {Record<string, boolean>}
 */
export function useProfileCapabilities() {
  return useContext(ProfileCapabilitiesContext);
}
