import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Loader2, Mail } from 'lucide-react';
import { cn } from '../lib/utils';

/* ── Button ─────────────────────────────────────────────────────────────── */

type Variant = 'primary' | 'outline' | 'ghost' | 'subtle' | 'danger';
type Size = 'sm' | 'md';

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}) {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-3 text-[12px]' : 'h-9 px-4 text-[13px]',
        variant === 'primary' && 'bg-brand-600 text-white hover:bg-brand-700',
        variant === 'outline' &&
          'border border-brand-600 text-brand-700 hover:bg-brand-50',
        variant === 'ghost' && 'text-ink-500 hover:bg-[#F3F4F6] hover:text-ink-700',
        variant === 'subtle' && 'bg-[#F5F6F7] text-ink-700 hover:bg-[#EDEEF0]',
        variant === 'danger' && 'bg-red-50 text-red-600 hover:bg-red-100',
        className,
      )}
      disabled={loading || props.disabled}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
}

/* ── Icon button ────────────────────────────────────────────────────────── */

export function IconButton({
  className,
  children,
  label,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cn('icon-btn', className)}
      {...props}
    >
      {children}
    </button>
  );
}

/* ── Avatar ─────────────────────────────────────────────────────────────── */

export function Avatar({
  src,
  name,
  size = 30,
  className,
}: {
  src?: string | null;
  name: string;
  size?: number;
  className?: string;
}) {
  const style = { width: size, height: size };
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        style={style}
        className={cn('shrink-0 rounded-md object-cover', className)}
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <div
      style={style}
      className={cn(
        'grid shrink-0 place-items-center rounded-md bg-brand-500 text-[11px] font-semibold text-white',
        className,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

/* ── Spinner ────────────────────────────────────────────────────────────── */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin text-ink-400', className)} />;
}

/* ── Empty state ────────────────────────────────────────────────────────── */

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
      <div className="mb-4 grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-600">
        {icon ?? <Mail className="h-6 w-6" />}
      </div>
      <h3 className="text-[14px] font-semibold text-ink-900">{title}</h3>
      <p className="mt-1 max-w-[320px] text-[12.5px] leading-relaxed text-ink-500">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* ── Table skeleton ─────────────────────────────────────────────────────── */

export function RowSkeleton() {
  return (
    <div className="flex h-11 items-center gap-3 border-b border-[#F3F4F6] px-5">
      <div className="h-2.5 w-[86px] animate-pulse rounded bg-[#F0F1F3]" />
      <div className="h-5 w-[104px] animate-pulse rounded bg-[#F0F1F3]" />
      <div className="h-2.5 w-[140px] animate-pulse rounded bg-[#F0F1F3]" />
      <div className="h-2.5 flex-1 animate-pulse rounded bg-[#F0F1F3]" />
    </div>
  );
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div>
      {Array.from({ length: rows }).map((_, i) => (
        <RowSkeleton key={i} />
      ))}
    </div>
  );
}
