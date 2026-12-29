import React from 'react';

export function SkeletonBox({ className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-md bg-slate-200/75 animate-pulse motion-reduce:animate-none ${className}`}
    />
  );
}

export function SkeletonLine({ className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`h-3.5 rounded bg-slate-200/80 animate-pulse motion-reduce:animate-none ${className}`}
    />
  );
}

export function AuthCardSkeleton({ label = 'Processing…' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-lg border border-border bg-background/80 p-sm flex flex-col gap-xs"
    >
      <div className="flex items-center justify-between gap-xs">
        <SkeletonLine className="w-32 h-3" />
        <span className="text-[11px] font-medium text-muted">{label}</span>
      </div>
      <SkeletonBox className="h-9 w-full" />
    </div>
  );
}

export function BranchSelectorSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="h-[48px] w-full rounded-md bg-surface border border-border px-md flex items-center justify-between"
    >
      <SkeletonLine className="w-44 h-4" />
      <SkeletonBox className="w-4 h-4 rounded-sm" />
    </div>
  );
}

export function ServiceListSkeleton({ count = 3 }) {
  return (
    <div role="status" aria-live="polite" aria-label="Loading branch services" className="flex flex-col gap-sm">
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="rounded-lg bg-surface border border-border p-md flex flex-col gap-sm"
        >
          <div className="flex items-start justify-between gap-sm">
            <div className="flex items-center gap-sm min-w-0 flex-1">
              <SkeletonBox className="w-10 h-10 rounded-lg shrink-0" />
              <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                <SkeletonLine className="w-36 h-4" />
                <SkeletonLine className="w-48 max-w-full h-3" />
              </div>
            </div>
            <SkeletonBox className="w-16 h-6 rounded-full shrink-0" />
          </div>
          <div className="flex items-center justify-between gap-sm pt-xs border-t border-border/70">
            <SkeletonLine className="w-24 h-3" />
            <SkeletonBox className="w-24 h-9 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CheckInCardSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading check-in status" className="flex flex-col gap-md">
      <div className="bg-surface border border-border rounded-lg p-md flex flex-col gap-sm">
        <div className="flex items-center justify-between gap-sm">
          <div className="flex items-center gap-xs">
            <SkeletonBox className="w-2.5 h-2.5 rounded-full" />
            <SkeletonLine className="w-36 h-4" />
          </div>
          <SkeletonBox className="w-16 h-6 rounded-full" />
        </div>
        <SkeletonLine className="w-full h-3" />
        <SkeletonLine className="w-2/3 h-3" />
      </div>
      <div className="bg-surface border border-border rounded-lg p-md flex flex-col gap-md">
        <div className="flex flex-col gap-1.5">
          <SkeletonLine className="w-44 h-5" />
          <SkeletonLine className="w-full h-3.5" />
        </div>
        <SkeletonBox className="h-44 sm:h-52 w-full rounded-lg" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-xs">
          <SkeletonBox className="h-11 w-full rounded-md" />
          <SkeletonBox className="h-11 w-full rounded-md" />
        </div>
      </div>
    </div>
  );
}

export function LiveTokenSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading live token" className="flex flex-col gap-md">
      <div className="rounded-lg bg-surface border border-border p-lg flex flex-col items-center gap-md">
        <SkeletonBox className="w-24 h-6 rounded-full" />
        <SkeletonBox className="w-32 h-14 rounded-lg" />
        <SkeletonLine className="w-40 h-4" />
        <div className="w-full grid grid-cols-2 gap-sm pt-sm border-t border-border">
          <div className="flex flex-col items-center gap-1.5">
            <SkeletonLine className="w-20 h-3" />
            <SkeletonLine className="w-14 h-5" />
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <SkeletonLine className="w-20 h-3" />
            <SkeletonLine className="w-16 h-5" />
          </div>
        </div>
        <SkeletonBox className="h-10 w-full rounded-md" />
      </div>
      <div className="rounded-lg bg-surface border border-border p-md flex items-center justify-between gap-sm">
        <div className="flex flex-col gap-1.5 flex-1">
          <SkeletonLine className="w-32 h-4" />
          <SkeletonLine className="w-48 h-3" />
        </div>
        <SkeletonBox className="w-20 h-9 rounded-md shrink-0" />
      </div>
    </div>
  );
}

export function QueueListSkeleton({ rows = 3 }) {
  return (
    <div role="status" aria-live="polite" aria-label="Loading queue" className="flex flex-col gap-xs">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-14 rounded-md bg-surface border border-border px-md flex items-center justify-between gap-sm"
        >
          <div className="flex items-center gap-sm">
            <SkeletonBox className="w-10 h-6 rounded" />
            <div className="flex flex-col gap-1.5">
              <SkeletonLine className="w-24 h-3.5" />
              <SkeletonLine className="w-16 h-2.5" />
            </div>
          </div>
          <SkeletonBox className="w-14 h-5 rounded-full" />
        </div>
      ))}
    </div>
  );
}

export function CounterWorkspaceSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading counter workspace" className="grid grid-cols-1 lg:grid-cols-3 gap-lg">
      <div className="lg:col-span-2 rounded-lg bg-surface border border-border p-lg flex flex-col gap-md">
        <div className="flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-1.5">
            <SkeletonLine className="w-40 h-5" />
            <SkeletonLine className="w-28 h-3.5" />
          </div>
          <SkeletonBox className="w-20 h-6 rounded-full" />
        </div>
        <SkeletonBox className="h-32 w-full rounded-lg" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
          <SkeletonBox className="h-11 w-full rounded-md" />
          <SkeletonBox className="h-11 w-full rounded-md" />
          <SkeletonBox className="h-11 w-full rounded-md" />
        </div>
      </div>
      <div className="rounded-lg bg-surface border border-border p-md flex flex-col gap-sm">
        <SkeletonLine className="w-32 h-4" />
        <QueueListSkeleton rows={4} />
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-label="Loading branch dashboard" className="flex flex-col gap-lg">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-md">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-lg bg-surface border border-border p-md flex flex-col gap-sm">
            <SkeletonLine className="w-24 h-3" />
            <SkeletonBox className="w-16 h-8 rounded" />
          </div>
        ))}
      </div>

      <div className="rounded-lg bg-surface border border-border p-lg flex flex-col gap-md">
        <SkeletonLine className="w-44 h-5" />
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-xs">
            <div className="flex items-center justify-between gap-sm">
              <SkeletonLine className="w-28 h-4" />
              <SkeletonLine className="w-36 h-3.5" />
            </div>
            <SkeletonBox className="h-2.5 w-full rounded-full" />
          </div>
        ))}
      </div>

      <div className="rounded-lg bg-surface border border-border p-lg flex flex-col gap-md">
        <div className="flex items-center justify-between gap-sm">
          <SkeletonLine className="w-40 h-5" />
          <SkeletonBox className="w-28 h-9 rounded-md" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-sm">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="rounded-md border border-border p-md flex flex-col gap-sm">
              <div className="flex items-center justify-between">
                <SkeletonLine className="w-28 h-4" />
                <SkeletonBox className="w-14 h-5 rounded-full" />
              </div>
              <SkeletonLine className="w-20 h-3" />
              <SkeletonBox className="h-8 w-full rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
