import { Check, Lock } from 'lucide-react';

export function CheckInSteps({ steps = [] }) {
  return (
    <ol
      aria-label="Check-in steps"
      className="bg-surface border border-border rounded-lg p-md shadow-sm flex flex-col gap-sm"
    >
      {steps.map((step, index) => {
        const isDone = step.status === 'done';
        const isBlocked = step.status === 'blocked';
        const isCurrent = step.status === 'current';

        return (
          <li key={step.id} className="flex items-center justify-between gap-sm">
            <div className="flex items-center gap-sm min-w-0">
              <span
                aria-hidden="true"
                className={`w-7 h-7 rounded-full flex items-center justify-center font-label text-body-md shrink-0 ${
                  isDone
                    ? 'bg-success text-on-primary'
                    : isBlocked
                      ? 'bg-surface border border-danger text-danger'
                      : isCurrent
                        ? 'bg-primary text-on-primary'
                        : 'bg-background border border-border text-muted'
                }`}
              >
                {isDone ? (
                  <Check className="w-4 h-4" />
                ) : isBlocked ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  index + 1
                )}
              </span>
              <span
                className={`font-label text-label-md truncate ${
                  isBlocked
                    ? 'text-danger'
                    : isCurrent || isDone
                      ? 'text-on-surface'
                      : 'text-muted'
                }`}
              >
                {step.label}
              </span>
            </div>

            <span
              className={`font-body text-body-md capitalize shrink-0 ${
                isDone
                  ? 'text-success font-medium'
                  : isBlocked
                    ? 'text-danger font-medium'
                    : isCurrent
                      ? 'text-primary font-medium'
                      : 'text-muted'
              }`}
            >
              {step.status}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
