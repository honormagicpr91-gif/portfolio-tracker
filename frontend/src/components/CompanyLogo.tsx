import React, { useEffect, useState } from 'react'

interface Props {
  symbol: string
  domain?: string
  size?: number
  className?: string
}

/**
 * Crisp company logo with graceful 3-stage fallback:
 * 1) Parqet stock/ETF symbol logo (high-res PNG)
 * 2) Official website HD favicon via Google S2 (when domain is available)
 * 3) Clean monogram badge (never shows a broken image icon)
 */
export const CompanyLogo: React.FC<Props> = ({
  symbol,
  domain,
  size = 24,
  className = '',
}) => {
  const cleanSym = symbol.toUpperCase().trim()
  const [stage, setStage] = useState<0 | 1 | 2>(0)

  useEffect(() => {
    setStage(0)
  }, [cleanSym, domain])

  if (cleanSym === 'CASH' || stage === 2) {
    return (
      <span
        style={{ width: size, height: size, fontSize: Math.max(9, Math.floor(size * 0.42)) }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-black/35 font-bold text-white ring-1 ring-white/20 ${className}`}
      >
        {cleanSym === 'CASH' ? '$' : cleanSym.slice(0, 2)}
      </span>
    )
  }

  const src =
    stage === 0
      ? `https://assets.parqet.com/logos/symbol/${encodeURIComponent(cleanSym)}?format=png`
      : domain
        ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`
        : ''

  if (!src) {
    return (
      <span
        style={{ width: size, height: size, fontSize: Math.max(9, Math.floor(size * 0.42)) }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-black/35 font-bold text-white ring-1 ring-white/20 ${className}`}
      >
        {cleanSym.slice(0, 2)}
      </span>
    )
  }

  return (
    <img
      src={src}
      alt={cleanSym}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      onError={() => {
        if (stage === 0 && domain) {
          setStage(1)
        } else {
          setStage(2)
        }
      }}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-full bg-white object-contain p-[2px] shadow-sm ring-1 ring-black/25 ${className}`}
    />
  )
}
