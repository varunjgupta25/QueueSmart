import assert from 'node:assert/strict';
import test from 'node:test';
import { getApiBaseUrl, getWsBaseUrl } from './config.js';

test('getApiBaseUrl and getWsBaseUrl resolve localhost when window is http://localhost:5173', () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: { hostname: 'localhost', host: 'localhost:5173', port: '5173', protocol: 'http:' },
  };
  try {
    assert.equal(getApiBaseUrl(), 'http://localhost:8000');
    assert.equal(getWsBaseUrl(), 'ws://localhost:8000');
  } finally {
    globalThis.window = prevWindow;
  }
});

test('getApiBaseUrl and getWsBaseUrl derive LAN IP on port 8000 for http LAN dev origins', () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: {
      hostname: '192.168.137.1',
      host: '192.168.137.1:5173',
      port: '5173',
      protocol: 'http:',
    },
  };
  try {
    assert.equal(getApiBaseUrl(), 'http://192.168.137.1:8000');
    assert.equal(getWsBaseUrl(), 'ws://192.168.137.1:8000');
  } finally {
    globalThis.window = prevWindow;
  }
});

test('getApiBaseUrl and getWsBaseUrl use same-origin Vite proxy URLs on https origins', () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: {
      hostname: '10.157.223.216',
      host: '10.157.223.216:5173',
      port: '5173',
      protocol: 'https:',
    },
  };
  try {
    assert.equal(getApiBaseUrl(), '');
    assert.equal(getWsBaseUrl(), 'wss://10.157.223.216:5173');

    globalThis.window = {
      location: { hostname: 'localhost', host: 'localhost:5173', port: '5173', protocol: 'https:' },
    };
    assert.equal(getApiBaseUrl(), '');
    assert.equal(getWsBaseUrl(), 'wss://localhost:5173');
  } finally {
    globalThis.window = prevWindow;
  }
});

test('getApiBaseUrl and getWsBaseUrl stay relative/proxy when no external VITE_API_BASE is set on vercel-like https origin', () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: { hostname: 'queuesmart.vercel.app', host: 'queuesmart.vercel.app', protocol: 'https:' },
  };
  try {
    assert.equal(getApiBaseUrl(), '');
    assert.equal(getWsBaseUrl(), 'wss://queuesmart.vercel.app');
  } finally {
    globalThis.window = prevWindow;
  }
});

test('getApiBaseUrl and getWsBaseUrl use same-origin URLs in single-container production serving', () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: { hostname: 'localhost', host: 'localhost:8000', port: '8000', protocol: 'http:' },
  };
  try {
    assert.equal(getApiBaseUrl(), '');
    assert.equal(getWsBaseUrl(), 'ws://localhost:8000');
  } finally {
    globalThis.window = prevWindow;
  }
});
