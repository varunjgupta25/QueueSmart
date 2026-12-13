import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  LayoutDashboard,
  Monitor,
  QrCode,
  SkipForward,
  Users,
} from 'lucide-react';
import { BrandMark } from '../../components/BrandMark';
import { LiveBadge } from '../../components/LiveBadge';
import { useQueue } from '../../context/QueueContext';

export function ManagerDashboardPage() {
  const {
    branches,
    selectedBranchId,
    setSelectedBranchId,
    totalInQueue,
    stats,
    counters,
    allocations,
    allotAllocation,
    activityFeed,
  } = useQueue();

  const skipRate =
    stats.servedToday + stats.skippedToday > 0
      ? ((stats.skippedToday / (stats.servedToday + stats.skippedToday)) * 100).toFixed(1)
      : '0.0';

  const getBarColor = (tone) => {
    if (tone === 'success') return 'bg-success';
    if (tone === 'warning') return 'bg-warning';
    return 'bg-primary';
  };

  return (
    <div className="min-h-screen bg-background text-on-surface font-body flex">
      {/* Sidebar Navigation */}
      <aside className="w-64 bg-surface border-r border-border p-lg flex flex-col justify-between shrink-0 min-h-screen">
        <div className="flex flex-col gap-xl">
          <div className="flex items-center gap-sm">
            <div
              className="w-9 h-9 rounded-md bg-primary flex items-center justify-center text-on-primary shrink-0"
              aria-hidden="true"
            >
              <BrandMark size={20} />
            </div>
            <span className="font-title text-title-md text-on-surface">QueueSmart</span>
          </div>

          <nav aria-label="Organization navigation">
            <ul className="flex flex-col gap-xs">
              <li>
                <Link
                  to="/staff/dashboard"
                  aria-current="page"
                  className="flex items-center gap-sm h-[44px] px-md rounded-md bg-primary-soft text-primary font-label text-label-md"
                >
                  <LayoutDashboard className="w-5 h-5" aria-hidden="true" />
                  <span>Dashboard</span>
                </Link>
              </li>
              <li>
                <Link
                  to="/staff/counter"
                  className="flex items-center gap-sm h-[44px] px-md rounded-md text-muted hover:bg-background hover:text-on-surface font-label text-label-md transition-colors duration-state-change"
                >
                  <Monitor className="w-5 h-5" aria-hidden="true" />
                  <span>Counters</span>
                </Link>
              </li>
              <li>
                <Link
                  to="/staff/qr"
                  className="flex items-center gap-sm h-[44px] px-md rounded-md text-muted hover:bg-background hover:text-on-surface font-label text-label-md transition-colors duration-state-change"
                >
                  <QrCode className="w-5 h-5" aria-hidden="true" />
                  <span>QR</span>
                </Link>
              </li>
            </ul>
          </nav>
        </div>

        <div className="pt-lg border-t border-border flex flex-col gap-xs">
          <span className="font-label text-label-md text-on-surface">Vikram Mehta</span>
          <span className="font-body text-body-md text-muted">Branch Manager</span>
        </div>
      </aside>

      {/* Main Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navbar */}
        <header className="bg-surface border-b border-border px-xl py-md flex flex-wrap items-center justify-between gap-lg">
          <div className="flex flex-col">
            <h1 className="font-headline text-headline-md text-on-surface">Branch Operations</h1>
            <span className="font-body text-body-md text-muted">Sunday, Dec 13, 2026</span>
          </div>

          <div className="flex items-center gap-md">
            <label htmlFor="dashboard-branch" className="sr-only">
              Branch filter
            </label>
            <select
              id="dashboard-branch"
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="h-[44px] px-md rounded-md bg-surface border border-border text-body-md font-medium text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>

            <LiveBadge />
          </div>
        </header>

        <main className="p-xl flex flex-col gap-lg">
          {/* Top Row: 4 StatCards */}
          <section
            aria-label="Key queue metrics"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-lg"
          >
            <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-body text-body-md text-muted">Total in queue</span>
                <Users className="w-5 h-5 text-primary" aria-hidden="true" />
              </div>
              <div className="flex items-center justify-between gap-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {totalInQueue}
                </span>
                <span className="font-label text-label-md text-primary tabular-nums">
                  +6% vs avg
                </span>
              </div>
            </article>

            <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-body text-body-md text-muted">Average wait (min)</span>
                <Clock className="w-5 h-5 text-primary" aria-hidden="true" />
              </div>
              <div className="flex items-center justify-between gap-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {stats.avgWaitMins}
                </span>
                <span className="font-label text-label-md text-success bg-surface border border-success/40 px-sm py-xs rounded-full tabular-nums">
                  -2 min
                </span>
              </div>
            </article>

            <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-body text-body-md text-muted">Served today</span>
                <CheckCircle2 className="w-5 h-5 text-success" aria-hidden="true" />
              </div>
              <div className="flex items-center justify-between gap-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {stats.servedToday}
                </span>
                <span className="font-label text-label-md text-success bg-surface border border-success/40 px-sm py-xs rounded-full tabular-nums">
                  +14%
                </span>
              </div>
            </article>

            <article className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-sm">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-body text-body-md text-muted">Skipped today</span>
                <SkipForward className="w-5 h-5 text-warning" aria-hidden="true" />
              </div>
              <div className="flex items-center justify-between gap-sm">
                <span className="font-headline text-headline-lg text-on-surface tabular-nums">
                  {stats.skippedToday}
                </span>
                <span className="font-label text-label-md text-muted tabular-nums">
                  {skipRate}% rate
                </span>
              </div>
            </article>
          </section>

          {/* Active Turn & Candidate Allocation */}
          <section
            aria-label="Active turn and candidate allocation"
            className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
          >
            <header className="flex flex-wrap items-center justify-between gap-md">
              <div className="flex flex-col gap-xs">
                <h2 className="font-title text-title-md text-on-surface">
                  Active turn &amp; candidate allocation
                </h2>
                <p className="font-body text-body-md text-muted">
                  Track allotted counter time, travel time to reach each person, and allot the next
                  candidate to proceed.
                </p>
              </div>
              <span className="font-label text-label-md text-primary bg-primary-soft px-sm py-xs rounded-full tabular-nums">
                {allocations.filter((a) => a.status !== 'done').length} active allocations
              </span>
            </header>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border text-muted">
                    <th className="py-sm pr-md font-label text-label-md">
                      Candidate &amp; Counter
                    </th>
                    <th className="py-sm px-md font-label text-label-md">Time Allotted</th>
                    <th className="py-sm px-md font-label text-label-md">Time to Reach</th>
                    <th className="py-sm pl-md font-label text-label-md text-right">
                      Allocation Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {allocations.map((row) => {
                    const isDone = row.status === 'done';
                    return (
                      <tr key={row.id} className={row.highlight && !isDone ? 'bg-primary-soft' : ''}>
                        <td className={`py-md pr-md ${row.highlight && !isDone ? 'pl-sm rounded-l-md' : ''}`}>
                          <div className="flex flex-col">
                            <span className="font-label text-label-lg text-on-surface tabular-nums">
                              {row.token} · {row.person}
                            </span>
                            <span
                              className={`font-body text-body-md ${
                                row.highlight && !isDone ? 'text-on-surface' : 'text-muted'
                              }`}
                            >
                              Counter {row.counterNumber} · {row.service}
                            </span>
                          </div>
                        </td>
                        <td className="py-md px-md">
                          <div className="flex flex-col">
                            <span className="font-label text-label-md text-on-surface tabular-nums">
                              {row.allottedLabel}
                            </span>
                            <span
                              className={`font-body text-body-md tabular-nums ${
                                row.highlight && !isDone ? 'text-on-surface' : 'text-muted'
                              }`}
                            >
                              {row.usageLabel}
                            </span>
                          </div>
                        </td>
                        <td className="py-md px-md">
                          <span
                            className={`inline-flex items-center px-sm py-xs rounded-full bg-surface border font-label text-label-md tabular-nums ${
                              row.reachTone === 'warning'
                                ? 'border-warning/40 text-warning'
                                : 'border-success/40 text-success'
                            }`}
                          >
                            {row.reachLabel}
                          </span>
                        </td>
                        <td
                          className={`py-md pl-md text-right ${
                            row.highlight && !isDone ? 'pr-sm rounded-r-md' : ''
                          }`}
                        >
                          <button
                            type="button"
                            disabled={isDone}
                            onClick={() => allotAllocation(row.id)}
                            className={`inline-flex items-center justify-center h-[44px] px-md rounded-md font-label text-label-md whitespace-nowrap transition-opacity duration-state-change ${
                              isDone
                                ? row.id === 'alloc-1'
                                  ? 'bg-disabled text-on-disabled cursor-not-allowed'
                                  : 'bg-success text-on-primary cursor-default'
                                : row.id === 'alloc-3'
                                  ? 'bg-surface text-primary border border-primary hover:bg-primary-soft'
                                  : 'bg-primary text-on-primary hover:opacity-95'
                            }`}
                          >
                            {isDone ? row.doneLabel : row.actionLabel}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Middle: Queue per counter (Counters 1 to 5) */}
          <section
            aria-label="Queue per counter"
            className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
          >
            <header className="flex items-center justify-between gap-md">
              <h2 className="font-title text-title-md text-on-surface">Queue per counter</h2>
              <span className="font-body text-body-md text-muted">Counters 1 to 5</span>
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-md">
              {counters.map((counter) => {
                const isFocus = counter.id === 4;
                return (
                  <div
                    key={counter.id}
                    className={`p-md rounded-md border flex flex-col gap-xs ${
                      isFocus
                        ? 'bg-primary-soft border-primary/20'
                        : 'bg-background border-border'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-label text-label-md text-on-surface">
                        {counter.name}
                      </span>
                      <span className="font-label text-label-md text-primary tabular-nums">
                        {counter.currentToken}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface border border-border overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${getBarColor(
                          counter.tone
                        )}`}
                        style={{ width: `${counter.progress}%` }}
                      />
                    </div>
                    <span
                      className={`font-body text-body-md tabular-nums ${
                        isFocus ? 'text-on-surface' : 'text-muted'
                      }`}
                    >
                      {counter.waitingCount} waiting
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Bottom: Peak Hours Line Chart + Live Activity Feed */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-lg">
            {/* Peak Hours Chart */}
            <section
              aria-label="Peak hours chart"
              className="lg:col-span-2 bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <header className="flex items-center justify-between gap-md">
                <h2 className="font-title text-title-md text-on-surface">Peak hours</h2>
                <span className="font-body text-body-md text-muted">9 AM – 5 PM check-ins</span>
              </header>

              <div className="w-full">
                <svg
                  viewBox="0 0 640 220"
                  className="w-full h-56"
                  role="img"
                  aria-label="Line chart of queue volume from 9 AM to 5 PM peaking at 11 AM"
                >
                  <line x1="40" y1="30" x2="620" y2="30" stroke="#E2E8F0" strokeWidth="1" />
                  <line x1="40" y1="80" x2="620" y2="80" stroke="#E2E8F0" strokeWidth="1" />
                  <line x1="40" y1="130" x2="620" y2="130" stroke="#E2E8F0" strokeWidth="1" />
                  <line x1="40" y1="180" x2="620" y2="180" stroke="#E2E8F0" strokeWidth="1" />

                  <text x="10" y="35" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    60
                  </text>
                  <text x="10" y="85" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    40
                  </text>
                  <text x="10" y="135" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    20
                  </text>
                  <text x="18" y="185" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    0
                  </text>

                  <polyline
                    fill="none"
                    stroke="#1D4ED8"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points="60,145 130,95 200,45 270,70 340,115 410,85 480,65 550,110 610,150"
                  />

                  <circle cx="60" cy="145" r="4" fill="#1D4ED8" />
                  <circle cx="130" cy="95" r="4" fill="#1D4ED8" />
                  <circle cx="200" cy="45" r="5" fill="#1D4ED8" />
                  <circle cx="270" cy="70" r="4" fill="#1D4ED8" />
                  <circle cx="340" cy="115" r="4" fill="#1D4ED8" />
                  <circle cx="410" cy="85" r="4" fill="#1D4ED8" />
                  <circle cx="480" cy="65" r="4" fill="#1D4ED8" />
                  <circle cx="550" cy="110" r="4" fill="#1D4ED8" />
                  <circle cx="610" cy="150" r="4" fill="#1D4ED8" />

                  <text x="46" y="208" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    9 AM
                  </text>
                  <text x="182" y="208" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    11 AM
                  </text>
                  <text x="325" y="208" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    1 PM
                  </text>
                  <text x="465" y="208" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    3 PM
                  </text>
                  <text x="585" y="208" fill="#64748B" fontSize="14" fontFamily="Inter, sans-serif">
                    5 PM
                  </text>
                </svg>
              </div>
            </section>

            {/* Live Activity Feed */}
            <section
              aria-label="Live activity feed"
              className="bg-surface border border-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
            >
              <h2 className="font-title text-title-md text-on-surface">Live activity</h2>
              <ul className="divide-y divide-border">
                {activityFeed.map((item) => (
                  <li key={item.id} className="py-sm flex items-start justify-between gap-sm">
                    <span className="font-body text-body-md text-on-surface">{item.text}</span>
                    <span className="font-body text-body-md text-muted tabular-nums shrink-0">
                      {item.time}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
