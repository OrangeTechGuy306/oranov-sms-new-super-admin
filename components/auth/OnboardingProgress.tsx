'use client';

import React from 'react';
import { CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import type { OnboardingStepDescriptor } from '@/lib/auth/onboardingFlow';
import { cn } from '@/lib/utils/cn';

interface OnboardingProgressProps {
  steps: OnboardingStepDescriptor[];
}

export function OnboardingProgress({ steps }: OnboardingProgressProps) {
  if (steps.length === 0) return null;

  const isMultiStep = steps.length > 1;

  return (
    <nav
      aria-label="Account security setup progress"
      className="rounded-xl border border-border bg-muted/40 p-3"
    >
      <ol
        className={cn(
          'grid gap-2.5',
          isMultiStep ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
        )}
      >
        {steps.map((step, index) => {
          const isCompleted = step.status === 'completed';
          const isCurrent = step.status === 'current';
          const Icon = step.id === 'password' ? Lock : ShieldCheck;

          return (
            <li
              key={step.id}
              aria-current={isCurrent ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-xs transition-colors',
                isCurrent && 'border-primary/40 bg-background text-foreground shadow-2xs',
                isCompleted &&
                  'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
                !isCurrent &&
                  !isCompleted &&
                  'border-transparent bg-transparent text-muted-foreground'
              )}
            >
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                  isCurrent && 'bg-primary text-primary-foreground',
                  isCompleted && 'bg-emerald-600 text-white dark:bg-emerald-500',
                  !isCurrent && !isCompleted && 'bg-muted text-muted-foreground'
                )}
              >
                {isCompleted ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  index + 1
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 font-semibold leading-tight">
                  <Icon className="h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="truncate">{step.label}</span>
                  {isMultiStep && (
                    <span className="sr-only">
                      {isCompleted
                        ? '(completed)'
                        : isCurrent
                          ? '(current step)'
                          : '(upcoming step)'}
                    </span>
                  )}
                </div>
                <p className="truncate text-[11px] opacity-80 mt-0.5">
                  {isCompleted ? 'Verified' : step.description}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
