import React from 'react';
import type { PostLabel, Tier } from '../../types';
import { copy } from '../../copy';
import { Pill } from './Pill';

/** Tier badge per RUL-011: neutral shows nothing. */
export function TierBadge({
  tier,
  className = '',
}: {
  tier: Tier;
  className?: string;
}): React.ReactElement | null {
  if (tier === 'neutral') return null;
  if (tier === 'trusted') {
    return (
      <Pill tone="positive" className={className} title={copy.tier.trusted}>
        {copy.tier.trusted}
      </Pill>
    );
  }
  return (
    <Pill tone="warning" className={className} title={copy.tier.low}>
      {copy.tier.low}
    </Pill>
  );
}

const labelTone: Record<
  Exclude<PostLabel, 'none'>,
  'positive' | 'negative' | 'warning' | 'neutral'
> = {
  fact_checked_true: 'positive',
  fact_checked_false: 'negative',
  auto_flagged: 'warning',
  unverifiable: 'neutral',
};

/** Post label per RUL-012 and Section 1.8 copy; `none` renders nothing unless under appeal. */
export function PostLabelBadge({
  label,
  underAppeal = false,
  className = '',
}: {
  label: PostLabel;
  underAppeal?: boolean;
  className?: string;
}): React.ReactElement | null {
  if (label === 'none' && !underAppeal) return null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      {label !== 'none' ? <Pill tone={labelTone[label]}>{copy.postLabel[label]}</Pill> : null}
      {underAppeal ? <Pill tone="neutral">{copy.post.underAppeal}</Pill> : null}
    </span>
  );
}

/** Displays a user's credibility score (q) prominently inline beside their name. */
export function ScoreBadge({
  q,
  size = 'sm',
  className = '',
}: {
  q: string;
  size?: 'sm' | 'md';
  className?: string;
}): React.ReactElement | null {
  const value = parseFloat(q);
  if (isNaN(value)) return null;
  const formatted = (value >= 0 ? '+' : '') + value.toFixed(1);

  // Status-driven styling consistent with platform Bayesian reputation boundaries [-1.0, +1.0]
  let toneClass = 'bg-accent-tint text-accent-ink border-accent/30';
  if (value > 0.1) {
    toneClass = 'bg-positive-bg text-positive-ink border-positive/30';
  } else if (value < -0.1) {
    toneClass = 'bg-negative-bg text-negative-ink border-negative/30';
  }

  const sizeClass =
    size === 'md'
      ? 'h-6 px-2.5 text-small gap-1.5'
      : 'h-[20px] px-1.5 text-[11px] gap-1';

  return (
    <span
      className={`inline-flex flex-none items-center rounded-chip border font-medium whitespace-nowrap select-none ${toneClass} ${sizeClass} ${className}`}
      title={`Credibility Score: ${q}`}
      aria-label={`Score ${q}`}
    >
      <span className="text-[10px] uppercase font-bold tracking-wider opacity-70">Score</span>
      <span className="num font-mono font-semibold">{formatted}</span>
    </span>
  );
}