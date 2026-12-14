import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Banknote, Landmark, QrCode, UserPlus } from 'lucide-react';
import { LiveBadge } from '../../components/LiveBadge';
import { useQueue } from '../../context/QueueContext';

const SERVICE_ICONS = {
  banknote: Banknote,
  'user-plus': UserPlus,
  landmark: Landmark,
};

export function QrScannerPage() {
  const { branches, selectedBranch, setSelectedBranchId, services, waitingQueue } = useQueue();
  const [scanning, setScanning] = useState(false);
  const navigate = useNavigate();

  const handleSimulateScan = () => {
    setScanning(true);
    setTimeout(() => {
      setScanning(false);
    }, 650);
  };

  const getWaitTone = (mins) => {
    if (mins < 10) return 'text-success';
    if (mins <= 25) return 'text-warning';
    return 'text-danger';
  };

  const getServiceWait = (svc) => {
    if (svc.id === 'cash') {
      return Math.max(4, waitingQueue.length);
    }
    return svc.baseWaitMins;
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body">
      <main className="min-h-screen w-full max-w-[390px] mx-auto px-md py-md flex flex-col gap-md">
        {/* Top Header */}
        <header className="flex items-center justify-between gap-sm">
          <div className="flex items-center gap-sm">
            <Link
              to="/otp"
              aria-label="Back to OTP entry"
              className="inline-flex items-center justify-center w-[44px] h-[44px] rounded-md bg-surface text-on-surface border border-border hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0"
            >
              <ArrowLeft className="w-6 h-6" aria-hidden="true" />
            </Link>
            <h1 className="font-headline text-headline-md text-on-surface">
              Scan branch QR
            </h1>
          </div>

          <LiveBadge ariaLabel="Camera scanner active" />
        </header>

        {/* QR Code Lens Viewfinder */}
        <section aria-label="QR code camera lens" className="flex flex-col gap-sm">
          <div
            onClick={handleSimulateScan}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') handleSimulateScan();
            }}
            className="relative w-full h-64 rounded-lg bg-on-surface border border-border overflow-hidden flex flex-col items-center justify-center p-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {/* Viewfinder Frame */}
            <div className="relative w-44 h-44 flex items-center justify-center">
              <span
                className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-on-primary rounded-tl-sm"
                aria-hidden="true"
              />
              <span
                className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-on-primary rounded-tr-sm"
                aria-hidden="true"
              />
              <span
                className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-on-primary rounded-bl-sm"
                aria-hidden="true"
              />
              <span
                className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-on-primary rounded-br-sm"
                aria-hidden="true"
              />

              {/* Subtle Scan Line */}
              <div
                className={`w-36 h-0.5 bg-primary transition-transform duration-300 ${
                  scanning ? 'translate-y-12 scale-x-110' : ''
                }`}
                aria-hidden="true"
              />

              <QrCode
                className={`w-16 h-16 text-on-primary/80 absolute transition-opacity ${
                  scanning ? 'opacity-100 text-primary-soft' : ''
                }`}
                aria-hidden="true"
              />
            </div>

            <div className="mt-md px-md py-xs rounded-full bg-surface text-on-surface">
              <span className="font-label text-label-md">
                {scanning ? 'Scanning QR code...' : 'Point camera at branch entrance QR'}
              </span>
            </div>
          </div>

          {/* Quick branch simulation pills for testing */}
          <div className="flex items-center justify-between gap-xs">
            <span className="font-body text-body-md text-muted">Simulate QR:</span>
            <div className="flex items-center gap-xs overflow-x-auto">
              {branches.map((branch) => (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => {
                    setSelectedBranchId(branch.id);
                    handleSimulateScan();
                  }}
                  className={`px-sm py-xs rounded-full font-label text-body-md border transition-colors whitespace-nowrap ${
                    selectedBranch.id === branch.id
                      ? 'bg-primary-soft border-primary/30 text-primary'
                      : 'bg-surface border-border text-muted hover:text-on-surface'
                  }`}
                >
                  {branch.shortBranch.replace(' Branch', '')}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Detected Branch & Available Services */}
        <section aria-label="Detected branch and available services" className="flex flex-col gap-md pb-md">
          <article className="bg-surface border border-border rounded-lg p-md shadow-sm flex flex-col gap-md">
            <div className="flex items-start justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="font-label text-label-md text-primary">
                  Branch detected
                </span>
                <h2 className="font-title text-title-md text-on-surface">
                  {selectedBranch.name}
                </h2>
              </div>
              <span
                role="status"
                className="inline-flex items-center px-sm py-xs rounded-full bg-surface border border-success/40 text-success font-label text-label-md shrink-0"
              >
                Open
              </span>
            </div>

            <div className="flex flex-col gap-xs pt-sm border-t border-border">
              <p className="font-label text-label-md text-on-surface">
                Services available at this branch
              </p>

              <ul className="divide-y divide-border">
                {services.map((svc) => {
                  const Icon = SERVICE_ICONS[svc.icon] || Banknote;
                  const waitMins = getServiceWait(svc);
                  return (
                    <li key={svc.id} className="py-xs flex items-center justify-between gap-sm">
                      <div className="flex items-center gap-xs">
                        <Icon className="w-5 h-5 text-primary shrink-0" aria-hidden="true" />
                        <span className="font-body text-body-md text-on-surface">{svc.name}</span>
                      </div>
                      <span
                        className={`font-label text-label-md tabular-nums shrink-0 ${getWaitTone(waitMins)}`}
                      >
                        ~{waitMins} min
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => navigate('/services')}
              className="inline-flex items-center justify-center w-full h-[48px] px-lg rounded-md bg-primary text-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-opacity duration-state-change"
            >
              <span className="font-label text-label-lg">Select a service</span>
            </button>
          </article>

          <div className="text-center">
            <Link
              to="/services"
              className="inline-flex items-center justify-center min-h-[44px] px-md text-primary hover:underline rounded-md"
            >
              <span className="font-label text-label-md">Choose branch manually</span>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
