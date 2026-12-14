import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../../components/BrandMark';
import { CircularProgress } from '../../components/CircularProgress';
import { LiveBadge } from '../../components/LiveBadge';
import { useQueue } from '../../context/QueueContext';

function buildQrModules(epoch) {
  const modules = [];
  for (let y = 9; y < 20; y++) {
    for (let x = 9; x < 20; x++) {
      const hash = ((x * 31 + y * 17 + epoch * 13) % 7);
      if (hash < 3) {
        modules.push({ x, y });
      }
    }
  }
  return modules;
}

export function EntranceQrDisplayPage() {
  const { selectedBranch } = useQueue();
  const [secondsLeft, setSecondsLeft] = useState(23);
  const [epoch, setEpoch] = useState(1);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setEpoch((e) => e + 1);
          return 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const dynamicModules = useMemo(() => buildQrModules(epoch), [epoch]);

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full max-w-[1440px] mx-auto px-xl py-xl flex flex-col items-center justify-between gap-xl">
        {/* Top Branch Header */}
        <header className="w-full flex flex-wrap items-center justify-between gap-md">
          <div className="flex items-center gap-sm">
            <div
              className="w-10 h-10 rounded-md bg-primary flex items-center justify-center text-on-primary shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={22} />
            </div>
            <div className="flex flex-col">
              <span className="font-headline text-headline-md text-on-surface">
                {selectedBranch.name}
              </span>
              <span className="font-body text-body-md text-muted">
                QueueSmart Entrance Check-in
              </span>
            </div>
          </div>

          <div className="flex items-center gap-md">
            <Link
              to="/staff/dashboard"
              className="font-label text-label-md text-primary hover:underline"
            >
              Manager Dashboard
            </Link>
            <LiveBadge large ariaLabel="Live QR rotation active" />
          </div>
        </header>

        {/* Centered QrDisplay Card */}
        <section aria-label="Entrance check-in QR code" className="my-auto">
          <article className="bg-surface border border-border rounded-lg p-2xl shadow-sm flex flex-col items-center text-center gap-xl">
            <h1 className="font-display text-display-lg text-on-surface">Scan to check in</h1>

            {/* High-Contrast Vector QR Code */}
            <div className="p-lg bg-surface border-2 border-on-surface rounded-lg">
              <svg
                width="280"
                height="280"
                viewBox="0 0 29 29"
                shapeRendering="crispEdges"
                role="img"
                aria-label={`Rotating check-in QR code rotation ${epoch}`}
              >
                <rect width="29" height="29" fill="#FFFFFF" />
                {/* Top-left finder */}
                <rect x="1" y="1" width="7" height="7" fill="#0F172A" />
                <rect x="2" y="2" width="5" height="5" fill="#FFFFFF" />
                <rect x="3" y="3" width="3" height="3" fill="#0F172A" />
                {/* Top-right finder */}
                <rect x="21" y="1" width="7" height="7" fill="#0F172A" />
                <rect x="22" y="2" width="5" height="5" fill="#FFFFFF" />
                <rect x="23" y="3" width="3" height="3" fill="#0F172A" />
                {/* Bottom-left finder */}
                <rect x="1" y="21" width="7" height="7" fill="#0F172A" />
                <rect x="2" y="22" width="5" height="5" fill="#FFFFFF" />
                <rect x="3" y="23" width="3" height="3" fill="#0F172A" />
                {/* Timing & static anchor modules */}
                <rect x="10" y="1" width="2" height="2" fill="#0F172A" />
                <rect x="14" y="1" width="3" height="2" fill="#0F172A" />
                <rect x="18" y="2" width="2" height="3" fill="#0F172A" />
                <rect x="1" y="10" width="2" height="3" fill="#0F172A" />
                <rect x="5" y="10" width="3" height="2" fill="#0F172A" />
                <rect x="21" y="10" width="2" height="4" fill="#0F172A" />
                <rect x="25" y="10" width="3" height="2" fill="#0F172A" />
                <rect x="2" y="15" width="3" height="2" fill="#0F172A" />
                <rect x="23" y="15" width="4" height="3" fill="#0F172A" />
                <rect x="20" y="20" width="3" height="3" fill="#0F172A" />
                <rect x="25" y="20" width="3" height="2" fill="#0F172A" />
                <rect x="10" y="24" width="4" height="3" fill="#0F172A" />
                <rect x="16" y="23" width="2" height="4" fill="#0F172A" />
                <rect x="20" y="25" width="2" height="3" fill="#0F172A" />
                <rect x="24" y="24" width="4" height="3" fill="#0F172A" />
                {/* Rotating payload modules */}
                {dynamicModules.map((mod) => (
                  <rect
                    key={`${mod.x}-${mod.y}`}
                    x={mod.x}
                    y={mod.y}
                    width="1"
                    height="1"
                    fill="#0F172A"
                  />
                ))}
              </svg>
            </div>

            {/* Circular Countdown Ring */}
            <div className="flex items-center gap-lg">
              <CircularProgress
                progress={secondsLeft / 30}
                strokeColor="#1D4ED8"
                size={80}
                radius={34}
                strokeWidth={6}
              >
                <span className="font-label text-label-lg text-on-surface tabular-nums">
                  0:{String(secondsLeft).padStart(2, '0')}
                </span>
              </CircularProgress>

              <div className="text-left flex flex-col gap-xs">
                <p className="font-headline text-headline-md text-on-surface tabular-nums">
                  Refreshes in 0:{String(secondsLeft).padStart(2, '0')}
                </p>
                <p className="font-body text-body-lg text-muted">
                  This code changes every 30 seconds
                </p>
              </div>
            </div>
          </article>
        </section>

        <footer className="text-center">
          <p className="font-body text-body-md text-muted">
            Open QueueSmart on your phone and scan when within 50 m of the entrance.
          </p>
        </footer>
      </main>
    </div>
  );
}
