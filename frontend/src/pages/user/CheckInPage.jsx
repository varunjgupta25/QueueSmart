import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Camera, CheckCircle2, MapPin, Navigation } from 'lucide-react';
import { CircularProgress } from '../../components/CircularProgress';
import { useQueue } from '../../context/QueueContext';

export function CheckInPage() {
  const {
    locationAllowed,
    setLocationAllowed,
    distanceMeters,
    setDistanceMeters,
    selectedService,
    checkInCustomer,
  } = useQueue();
  const navigate = useNavigate();

  const isWithinRange = distanceMeters <= 50;
  const ringProgress = Math.max(0.1, Math.min(1, 1 - distanceMeters / 160));

  const handleScanCheckIn = () => {
    if (!isWithinRange) return;
    checkInCustomer(selectedService.id);
    navigate('/token');
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-md flex flex-col gap-lg">
        {/* Top Location Permission AlertBanner */}
        <div
          role="region"
          aria-label="Location permission prompt"
          className="flex items-center justify-between gap-sm w-full p-md rounded-lg bg-primary-soft border border-primary/20 text-on-surface"
        >
          <div className="flex items-start gap-sm">
            {locationAllowed ? (
              <CheckCircle2 className="w-6 h-6 text-success shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <MapPin className="w-6 h-6 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div>
              <h2 className="font-label text-label-md text-on-surface">Location permission</h2>
              <p className="font-body text-body-md text-on-surface">
                {locationAllowed
                  ? 'GPS verified within branch geofence.'
                  : 'Needed to verify 50 m range.'}
              </p>
            </div>
          </div>
          {!locationAllowed ? (
            <button
              type="button"
              onClick={() => setLocationAllowed(true)}
              className="inline-flex items-center justify-center h-[44px] px-md rounded-md bg-primary text-on-primary shrink-0"
            >
              <span className="font-label text-label-md">Allow</span>
            </button>
          ) : (
            <span className="font-label text-label-md text-success shrink-0 px-xs">Active</span>
          )}
        </div>

        {/* Header */}
        <header className="flex items-center gap-sm">
          <Link
            to="/services"
            aria-label="Back to services"
            className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-md bg-surface text-on-surface border border-border hover:bg-background shrink-0"
          >
            <ArrowLeft className="w-6 h-6" aria-hidden="true" />
          </Link>
          <div>
            <h1 className="font-headline text-headline-md text-on-surface">
              Check in to join the queue
            </h1>
            <p className="font-body text-body-md text-muted">{selectedService.name}</p>
          </div>
        </header>

        {/* Interactive Distance Range Card */}
        <section aria-label="Check-in proximity status" className="flex flex-col gap-md">
          {isWithinRange ? (
            <div className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col items-center text-center gap-md">
              <CircularProgress
                progress={ringProgress}
                strokeColor="#12883E"
                size={112}
                radius={48}
                strokeWidth={8}
              >
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {distanceMeters} m
                </span>
              </CircularProgress>

              <span
                role="status"
                className="inline-flex items-center px-sm py-xs rounded-full bg-surface border border-success/40 text-success font-label text-label-md"
              >
                Within range
              </span>

              <p className="font-title text-title-md text-on-surface tabular-nums">
                You are {distanceMeters} m from the counter
              </p>

              <button
                type="button"
                onClick={handleScanCheckIn}
                className="inline-flex items-center justify-center gap-xs w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
              >
                <Camera className="w-6 h-6 shrink-0" aria-hidden="true" />
                <span className="font-label text-label-lg">Scan entrance QR</span>
              </button>

              <p className="font-body text-body-md text-muted text-pretty">
                Scan the QR code at the branch entrance to confirm you&apos;re here. It refreshes
                every 30 seconds.
              </p>
            </div>
          ) : (
            <div className="bg-surface border border-border rounded-lg p-md shadow-sm flex flex-col gap-md">
              <div className="flex items-center gap-sm">
                <div className="w-11 h-11 rounded-full bg-surface border-2 border-warning flex items-center justify-center text-warning shrink-0">
                  <Navigation className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-label text-label-lg text-warning tabular-nums">
                    {distanceMeters} m away, move closer
                  </p>
                  <p className="font-body text-body-md text-muted">
                    Must be within 50 m to check in
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled
                className="inline-flex items-center justify-center gap-xs w-full h-[48px] px-lg rounded-md bg-disabled text-on-disabled cursor-not-allowed"
              >
                <Camera className="w-6 h-6 shrink-0" aria-hidden="true" />
                <span className="font-label text-label-lg">Scan entrance QR</span>
              </button>
            </div>
          )}
        </section>

        {/* Distance Simulator + Out-of-Range Reference */}
        <section aria-label="Simulate distance from branch" className="flex flex-col gap-xs pb-md">
          <div className="bg-surface border border-border rounded-lg p-md flex flex-col gap-sm">
            <div className="flex items-center justify-between gap-sm">
              <label htmlFor="distance-slider" className="font-label text-label-md text-muted">
                Simulate GPS distance
              </label>
              <span className="font-label text-label-md text-on-surface tabular-nums">
                {distanceMeters} m
              </span>
            </div>
            <input
              id="distance-slider"
              type="range"
              min="5"
              max="150"
              value={distanceMeters}
              onChange={(e) => setDistanceMeters(Number(e.target.value))}
              className="w-full accent-primary cursor-pointer"
            />
            <div className="flex items-center justify-between gap-xs">
              <button
                type="button"
                onClick={() => setDistanceMeters(38)}
                className={`flex-1 py-xs rounded-sm border font-label text-body-md transition-colors ${
                  distanceMeters <= 50
                    ? 'bg-primary-soft border-primary/30 text-primary'
                    : 'bg-background border-border text-muted'
                }`}
              >
                38 m (Within)
              </button>
              <button
                type="button"
                onClick={() => setDistanceMeters(120)}
                className={`flex-1 py-xs rounded-sm border font-label text-body-md transition-colors ${
                  distanceMeters > 50
                    ? 'bg-surface border-warning/40 text-warning'
                    : 'bg-background border-border text-muted'
                }`}
              >
                120 m (Outside)
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
