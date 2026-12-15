import { createContext, useContext, useState, useMemo, useCallback } from 'react';

export const BRANCHES = [
  {
    id: 'virar-west',
    bank: 'HDFC Bank',
    name: 'HDFC Bank, Virar West Branch',
    shortBranch: 'Virar West Branch',
    isOpen: true,
  },
  {
    id: 'vasai-road',
    bank: 'HDFC Bank',
    name: 'HDFC Bank, Vasai Road Branch',
    shortBranch: 'Vasai Road Branch',
    isOpen: true,
  },
  {
    id: 'borivali-west',
    bank: 'HDFC Bank',
    name: 'HDFC Bank, Borivali West Branch',
    shortBranch: 'Borivali West Branch',
    isOpen: true,
  },
];

export const SERVICES = [
  {
    id: 'cash',
    name: 'Cash Deposit & Withdrawal',
    countersLabel: 'Counters 1, 2, 4',
    defaultCounter: 4,
    prefix: 'A',
    icon: 'banknote',
    avgServiceMins: 3,
    baseWaiting: 7,
    baseWaitMins: 12,
  },
  {
    id: 'account',
    name: 'Account Opening',
    countersLabel: 'Counter 3',
    defaultCounter: 3,
    prefix: 'B',
    icon: 'user-plus',
    avgServiceMins: 4,
    baseWaiting: 3,
    baseWaitMins: 6,
  },
  {
    id: 'loan',
    name: 'Loan Enquiry',
    countersLabel: 'Counter 5',
    defaultCounter: 5,
    prefix: 'C',
    icon: 'landmark',
    avgServiceMins: 6,
    baseWaiting: 14,
    baseWaitMins: 28,
  },
];

const INITIAL_WAITING_QUEUE = [
  { token: 'A-042', customerName: 'Aarav Sharma', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 14, distanceMeters: 38 },
  { token: 'A-043', customerName: 'Sneha Patel', serviceId: 'cash', serviceLabel: 'Cash Withdrawal', waitMins: 12, distanceMeters: 24 },
  { token: 'A-044', customerName: 'Kabir Verma', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 9, distanceMeters: 41 },
  { token: 'A-045', customerName: 'Neha Joshi', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 7, distanceMeters: 19 },
  { token: 'A-046', customerName: 'Vikash Rao', serviceId: 'cash', serviceLabel: 'Cash Withdrawal', waitMins: 4, distanceMeters: 30 },
  { token: 'A-047', customerName: 'Ananya Iyer', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 2, distanceMeters: 32 },
  { token: 'A-048', customerName: 'Dev Mehta', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 1, distanceMeters: 22 },
  { token: 'A-049', customerName: 'Pooja Shah', serviceId: 'cash', serviceLabel: 'Cash Withdrawal', waitMins: 1, distanceMeters: 44 },
  { token: 'A-050', customerName: 'Ritu Desai', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 1, distanceMeters: 29 },
  { token: 'A-051', customerName: 'Karan Malhotra', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 1, distanceMeters: 18 },
  { token: 'A-052', customerName: 'Sanya Kapoor', serviceId: 'cash', serviceLabel: 'Cash Withdrawal', waitMins: 1, distanceMeters: 27 },
  { token: 'A-053', customerName: 'Arjun Nair', serviceId: 'cash', serviceLabel: 'Cash Deposit', waitMins: 1, distanceMeters: 35 },
];

const INITIAL_COUNTERS = [
  { id: 1, name: 'Counter 1', currentToken: 'A-039', waitingCount: 5, progress: 45, tone: 'primary' },
  { id: 2, name: 'Counter 2', currentToken: 'A-040', waitingCount: 4, progress: 35, tone: 'primary' },
  { id: 3, name: 'Counter 3', currentToken: 'B-014', waitingCount: 3, progress: 25, tone: 'success' },
  { id: 4, name: 'Counter 4', currentToken: 'A-041', waitingCount: 12, progress: 75, tone: 'primary' },
  { id: 5, name: 'Counter 5', currentToken: 'C-009', waitingCount: 10, progress: 65, tone: 'warning' },
];

const INITIAL_ALLOCATIONS = [
  {
    id: 'alloc-1',
    token: 'A-041',
    person: 'Rohan Kulkarni',
    counterNumber: 4,
    service: 'Cash Deposit & Withdrawal',
    allottedLabel: '10:00 min allotted',
    usageLabel: '06:40 used · 03:20 left',
    reachLabel: 'At counter · 0 min',
    reachTone: 'success',
    highlight: false,
    actionLabel: 'Complete & Allot A-042',
    doneLabel: 'Allotted A-042',
    status: 'active',
  },
  {
    id: 'alloc-2',
    token: 'A-042',
    person: 'Aarav Sharma',
    counterNumber: 4,
    service: 'Cash Deposit',
    allottedLabel: '10:00 min allotted',
    usageLabel: 'Ready when called',
    reachLabel: '~2 min to reach (38 m)',
    reachTone: 'success',
    highlight: true,
    actionLabel: 'Allot Counter 4',
    doneLabel: 'Allotted to Counter 4',
    status: 'pending',
  },
  {
    id: 'alloc-3',
    token: 'B-015',
    person: 'Meera Nair',
    counterNumber: 3,
    service: 'Account Opening',
    allottedLabel: '15:00 min allotted',
    usageLabel: 'Pending call',
    reachLabel: '~4 min to reach (85 m)',
    reachTone: 'warning',
    highlight: false,
    actionLabel: 'Allot Counter 3',
    doneLabel: 'Allotted to Counter 3',
    status: 'pending',
  },
];

const INITIAL_ACTIVITY = [
  { id: 'act-1', text: 'Token A-041 called at Counter 4', time: 'Just now' },
  { id: 'act-2', text: 'Token A-047 checked in (32 m)', time: '2m ago' },
  { id: 'act-3', text: 'Token B-013 completed at Counter 3', time: '4m ago' },
  { id: 'act-4', text: 'Token A-038 skipped at Counter 1', time: '7m ago' },
];

const QueueContext = createContext(null);

function formatCurrentTime() {
  return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function getOrdinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function QueueProvider({ children }) {
  const [customerEmail, setCustomerEmail] = useState('name@email.com');
  const [customerName, setCustomerName] = useState('Aarav');
  const [isCustomerVerified, setIsCustomerVerified] = useState(false);
  const [authToken, setAuthToken] = useState(null);
  const [authUser, setAuthUser] = useState(null);

  const [selectedBranchId, setSelectedBranchId] = useState(BRANCHES[0].id);
  const [selectedServiceId, setSelectedServiceId] = useState(SERVICES[0].id);
  const [locationAllowed, setLocationAllowed] = useState(false);
  const [distanceMeters, setDistanceMeters] = useState(38);

  const [waitingQueue, setWaitingQueue] = useState(INITIAL_WAITING_QUEUE);
  const [nowServing, setNowServing] = useState({
    token: 'A-041',
    customerName: 'Rohan',
    serviceName: 'Cash Deposit & Withdrawal',
    waitedMins: 11,
    calledAt: '10:28 AM',
  });

  // Customer's active token state: null | { token, serviceId, serviceName, counterNumber, status: 'waiting' | 'called' | 'on_my_way', issuedAt }
  const [customerToken, setCustomerToken] = useState({
    token: 'A-042',
    serviceId: 'cash',
    serviceName: 'Cash Deposit & Withdrawal',
    counterNumber: 4,
    status: 'waiting',
    expectedTurn: '10:42 AM',
  });

  const [staffUser, setStaffUser] = useState({
    name: 'Priya Sharma',
    email: 'priya.sharma@hdfcbank.com',
    counterNumber: 4,
    branchId: BRANCHES[0].id,
    signedIn: false,
  });

  const [stats, setStats] = useState({
    servedToday: 148,
    skippedToday: 4,
    avgWaitMins: 13,
  });

  const [counters, setCounters] = useState(INITIAL_COUNTERS);
  const [allocations, setAllocations] = useState(INITIAL_ALLOCATIONS);
  const [activityFeed, setActivityFeed] = useState(INITIAL_ACTIVITY);
  const [nextTokenSeq, setNextTokenSeq] = useState({ A: 54, B: 16, C: 10 });

  const selectedBranch = useMemo(
    () => BRANCHES.find((b) => b.id === selectedBranchId) || BRANCHES[0],
    [selectedBranchId]
  );

  const selectedService = useMemo(
    () => SERVICES.find((s) => s.id === selectedServiceId) || SERVICES[0],
    [selectedServiceId]
  );

  const pushActivity = useCallback((text) => {
    setActivityFeed((prev) => [
      { id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, time: 'Just now' },
      ...prev.slice(0, 7),
    ]);
  }, []);

  const loginCustomer = useCallback((email) => {
    const clean = email.trim() || 'name@email.com';
    setCustomerEmail(clean);
    const localPart = clean.split('@')[0] || 'Aarav';
    const derivedName =
      localPart.toLowerCase() === 'name'
        ? 'Aarav'
        : localPart
            .split(/[._-]/)
            .filter(Boolean)
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(' ');
    setCustomerName(derivedName || 'Aarav');
  }, []);

  const completeCustomerAuth = useCallback(
    ({ token, user }) => {
      if (user?.email) {
        loginCustomer(user.email);
      }
      setAuthToken(token || null);
      setAuthUser(user || null);
      setIsCustomerVerified(true);
    },
    [loginCustomer]
  );

  const checkInCustomer = useCallback(
    (serviceIdOverride) => {
      const svc = SERVICES.find((s) => s.id === (serviceIdOverride || selectedServiceId)) || SERVICES[0];

      // If customer doesn't have an active waiting token for this service yet, issue or reuse A-042
      if (customerToken && customerToken.serviceId === svc.id && customerToken.status === 'waiting') {
        return customerToken;
      }

      let tokenCode = 'A-042';
      if (svc.id !== 'cash' || waitingQueue.some((item) => item.token === 'A-042')) {
        const seq = nextTokenSeq[svc.prefix] || 10;
        tokenCode = `${svc.prefix}-${String(seq).padStart(3, '0')}`;
        setNextTokenSeq((prev) => ({ ...prev, [svc.prefix]: seq + 1 }));

        const newEntry = {
          token: tokenCode,
          customerName,
          serviceId: svc.id,
          serviceLabel: svc.name.split('&')[0].trim(),
          waitMins: Math.max(2, Math.round((waitingQueue.length + 1) * 1.2)),
          distanceMeters,
        };

        setWaitingQueue((prev) => [...prev, newEntry]);
        setCounters((prev) =>
          prev.map((c) =>
            c.id === svc.defaultCounter
              ? { ...c, waitingCount: c.waitingCount + 1, progress: Math.min(95, c.progress + 5) }
              : c
          )
        );
      }

      const expectedDate = new Date(Date.now() + 14 * 60 * 1000);
      const expectedTurn = expectedDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

      const newTokenObj = {
        token: tokenCode,
        serviceId: svc.id,
        serviceName: svc.name,
        counterNumber: svc.defaultCounter,
        status: 'waiting',
        expectedTurn,
      };
      setCustomerToken(newTokenObj);
      pushActivity(`Token ${tokenCode} checked in (${distanceMeters} m)`);
      return newTokenObj;
    },
    [selectedServiceId, customerToken, waitingQueue, nextTokenSeq, customerName, distanceMeters, pushActivity]
  );

  const leaveQueue = useCallback(() => {
    if (!customerToken) return;
    const leavingCode = customerToken.token;
    setWaitingQueue((prev) => prev.filter((item) => item.token !== leavingCode));
    setCounters((prev) =>
      prev.map((c) =>
        c.id === customerToken.counterNumber
          ? { ...c, waitingCount: Math.max(0, c.waitingCount - 1), progress: Math.max(10, c.progress - 5) }
          : c
      )
    );
    pushActivity(`Token ${leavingCode} left the queue`);
    setCustomerToken(null);
  }, [customerToken, pushActivity]);

  const acknowledgeCalled = useCallback(() => {
    setCustomerToken((prev) => (prev ? { ...prev, status: 'on_my_way' } : prev));
    if (customerToken) {
      pushActivity(`Token ${customerToken.token} confirmed on the way to Counter ${customerToken.counterNumber}`);
    }
  }, [customerToken, pushActivity]);

  const triggerCustomerCalled = useCallback(() => {
    setCustomerToken((prev) =>
      prev
        ? { ...prev, status: 'called' }
        : {
            token: 'A-042',
            serviceId: 'cash',
            serviceName: 'Cash Deposit & Withdrawal',
            counterNumber: 4,
            status: 'called',
            expectedTurn: formatCurrentTime(),
          }
    );
  }, []);

  const callNextAtCounter = useCallback(() => {
    if (nowServing) {
      setStats((prev) => ({ ...prev, servedToday: prev.servedToday + 1 }));
      pushActivity(`Token ${nowServing.token} completed at Counter ${staffUser.counterNumber}`);
    }

    if (waitingQueue.length === 0) {
      setNowServing(null);
      return;
    }

    const [nextUp, ...rest] = waitingQueue;
    setWaitingQueue(rest);
    setNowServing({
      token: nextUp.token,
      customerName: nextUp.customerName.split(' ')[0],
      serviceName:
        SERVICES.find((s) => s.id === nextUp.serviceId)?.name || nextUp.serviceLabel,
      waitedMins: nextUp.waitMins,
      calledAt: formatCurrentTime(),
    });

    setCounters((prev) =>
      prev.map((c) =>
        c.id === staffUser.counterNumber
          ? {
              ...c,
              currentToken: nextUp.token,
              waitingCount: rest.length,
              progress: Math.min(95, Math.max(15, rest.length * 6)),
            }
          : c
      )
    );

    setAllocations((prev) =>
      prev.map((a) =>
        a.token === nextUp.token
          ? { ...a, status: 'done', highlight: false }
          : a
      )
    );

    pushActivity(`Token ${nextUp.token} called at Counter ${staffUser.counterNumber}`);

    if (customerToken && customerToken.token === nextUp.token) {
      setCustomerToken((prev) => (prev ? { ...prev, status: 'called', counterNumber: staffUser.counterNumber } : prev));
    }
  }, [nowServing, waitingQueue, staffUser.counterNumber, customerToken, pushActivity]);

  const skipCurrentAtCounter = useCallback(() => {
    if (!nowServing) return;
    const skippedToken = nowServing.token;
    setStats((prev) => ({ ...prev, skippedToday: prev.skippedToday + 1 }));
    pushActivity(`Token ${skippedToken} skipped at Counter ${staffUser.counterNumber}`);
    setNowServing(null);
  }, [nowServing, staffUser.counterNumber, pushActivity]);

  const completeCurrentAtCounter = useCallback(() => {
    if (!nowServing) return;
    const completedToken = nowServing.token;
    setStats((prev) => ({ ...prev, servedToday: prev.servedToday + 1 }));
    pushActivity(`Token ${completedToken} completed at Counter ${staffUser.counterNumber}`);
    setNowServing(null);
  }, [nowServing, staffUser.counterNumber, pushActivity]);

  const allotAllocation = useCallback(
    (allocId) => {
      const target = allocations.find((a) => a.id === allocId);
      if (!target || target.status === 'done') return;

      setAllocations((prev) =>
        prev.map((a) => (a.id === allocId ? { ...a, status: 'done', highlight: false } : a))
      );

      if (target.token === 'A-041') {
        callNextAtCounter();
      } else {
        setCounters((prev) =>
          prev.map((c) =>
            c.id === target.counterNumber ? { ...c, currentToken: target.token } : c
          )
        );
        if (customerToken && customerToken.token === target.token) {
          setCustomerToken((prev) =>
            prev ? { ...prev, status: 'called', counterNumber: target.counterNumber } : prev
          );
        }
        pushActivity(`Token ${target.token} allotted to Counter ${target.counterNumber}`);
      }
    },
    [allocations, callNextAtCounter, customerToken, pushActivity]
  );

  const customerQueueInfo = useMemo(() => {
    if (!customerToken) return null;
    const idx = waitingQueue.findIndex((item) => item.token === customerToken.token);
    const position = idx >= 0 ? idx + 1 : 5;
    const estWait = idx >= 0 ? Math.max(2, (idx + 1) * 3 + 2) : 14;
    const progressPct = idx >= 0 ? Math.max(20, Math.min(95, 100 - idx * 8)) : 65;
    return {
      ...customerToken,
      position,
      positionLabel: `${getOrdinal(position)} in line`,
      estWait,
      progressPct,
    };
  }, [customerToken, waitingQueue]);

  const totalInQueue = useMemo(
    () => counters.reduce((acc, c) => acc + c.waitingCount, 0),
    [counters]
  );

  const value = {
    branches: BRANCHES,
    services: SERVICES,
    customerEmail,
    customerName,
    isCustomerVerified,
    setIsCustomerVerified,
    authToken,
    authUser,
    completeCustomerAuth,
    loginCustomer,
    selectedBranchId,
    setSelectedBranchId,
    selectedBranch,
    selectedServiceId,
    setSelectedServiceId,
    selectedService,
    locationAllowed,
    setLocationAllowed,
    distanceMeters,
    setDistanceMeters,
    waitingQueue,
    nowServing,
    customerToken: customerQueueInfo,
    checkInCustomer,
    leaveQueue,
    acknowledgeCalled,
    triggerCustomerCalled,
    staffUser,
    setStaffUser,
    stats,
    totalInQueue,
    counters,
    allocations,
    activityFeed,
    callNextAtCounter,
    skipCurrentAtCounter,
    completeCurrentAtCounter,
    allotAllocation,
  };

  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useQueue() {
  const ctx = useContext(QueueContext);
  if (!ctx) {
    throw new Error('useQueue must be used within a QueueProvider');
  }
  return ctx;
}
