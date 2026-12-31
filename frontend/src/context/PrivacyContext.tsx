import React, { createContext, useCallback, useContext, useState } from 'react'

interface PrivacyContextValue {
  privacyMode: boolean
  togglePrivacy: () => void
  maskMoney: (formatted: string) => string
  maskShares: (formatted: string) => string
}

const PrivacyContext = createContext<PrivacyContextValue>({
  privacyMode: false,
  togglePrivacy: () => {},
  maskMoney: (s) => s,
  maskShares: (s) => s,
})

const STORAGE_KEY = 'pt_privacy_mode_v1'

export const PrivacyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [privacyMode, setPrivacyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })

  const togglePrivacy = useCallback(() => {
    setPrivacyMode((prev) => {
      const next = !prev
      try {
        localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  const maskMoney = useCallback(
    (formatted: string) => {
      if (!privacyMode) return formatted
      if (formatted.startsWith('USD ')) return 'USD ••••••'
      if (formatted.startsWith('MXN ')) return 'MXN ••••••'
      if (formatted.startsWith('+USD ') || formatted.startsWith('-USD ')) return '••••••'
      if (formatted.startsWith('+MXN ') || formatted.startsWith('-MXN ')) return '••••••'
      return '••••••'
    },
    [privacyMode],
  )

  const maskShares = useCallback(
    (formatted: string) => (privacyMode ? '••••' : formatted),
    [privacyMode],
  )

  return (
    <PrivacyContext.Provider value={{ privacyMode, togglePrivacy, maskMoney, maskShares }}>
      {children}
    </PrivacyContext.Provider>
  )
}

export function usePrivacy(): PrivacyContextValue {
  return useContext(PrivacyContext)
}
