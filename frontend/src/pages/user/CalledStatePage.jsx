import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import { CircularProgress } from '../../components/CircularProgress';
import { useQueue } from '../../context/QueueContext';

export function CalledStatePage() {
  const { customerToken, acknowledgeCalled, leaveQueue } = useQueue();
  const [secondsLeft, setSecondsLeft] = useState(120);
  const [confirmed, setConfirmed] = useState(customerToken?.status === 'on_my_way');
  const navigate = useNavigate();

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const timer = setInterval(() => {
      setSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const tokenNumber = customerToken?.token || 'A-042';
  const counterNumber = customerToken?.counterNumber || 4;

  const handleOnMyWay = () => {
    acknowledgeCalled();
    setConfirmed(true);
  };

  const handleLeave = () => {
    leaveQueue();
    navigate('/services');
  };

  return (
    <div className="min-h-screen bg-success text-on-primary font-body">
      <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-xl flex flex-col justify-center gap-lg">
        {/* Called State TokenCard */}
        <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-lg text-on-surface">
          <div
            className="w-14 h-14 rounded-full bg-success text-on-primary flex items-center justify-center"
            aria-hidden="true"
          >
            <Check className="w-7 h-7" />
          </div>

          <div className="flex flex-col gap-xs">
            <h1 className="font-headline text-headline-lg text-success">
              It&apos;s your turn!
            </h1>
            <p className="font-headline text-headline-md text-on-surface">
              Go to Counter {counterNumber}
            </p>
          </div>

          <div className="w-full py-md px-lg rounded-md bg-background border border-border">
            <p className="font-body text-body-md text-muted mb-xs">Token</p>
            <p className="font-display text-display-lg text-on-surface tabular-nums">
              {tokenNumber}
            </p>
          </div>

          {/* 2:00 Countdown Ring */}
          <div className="flex flex-col items-center gap-sm">
            <CircularProgress
              progress={secondsLeft / 120}
              strokeColor={secondsLeft <= 30 ? '#DC2626' : '#12883E'}
              size={112}
              radius={48}
              strokeWidth={8}
            >
              <span className="font-headline text-headline-md text-on-surface tabular-nums">
                {mins}:{secs}
              </span>
            </CircularProgress>
            <p className="font-body text-body-md text-muted text-pretty">
              Please reach the counter within 2 minutes or your token may be skipped.
            </p>
          </div>

          <div className="w-full flex flex-col gap-sm">
            <button
              type="button"
              onClick={handleOnMyWay}
              className={`inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md transition-opacity duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                confirmed
                  ? 'bg-success text-on-primary'
                  : 'bg-primary text-on-primary hover:opacity-95'
              }`}
            >
              <span className="font-label text-label-lg">
                {confirmed ? 'Counter notified — see you there!' : "I'm on my way"}
              </span>
            </button>

            <button
              type="button"
              onClick={handleLeave}
              className="inline-flex items-center justify-center min-h-[44px] px-md text-danger hover:underline rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
            >
              <span className="font-label text-label-md">Can&apos;t make it? Leave queue</span>
            </button>
          </div>
        </article>
      </main>
    </div>
  );
}
