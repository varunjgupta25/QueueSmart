export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS !== 'false';
export const REALTIME = import.meta.env.VITE_REALTIME || (USE_MOCKS ? 'mock' : 'ws'); // 'mock' | 'ws'

// Mirrors the backend 120s no-show grace period for called tokens
export const GRACE_SECONDS = 120;
