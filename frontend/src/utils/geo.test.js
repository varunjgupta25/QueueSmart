import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateGeofence, haversineMeters } from './geo.js';

test('same point returns 0 meters', () => {
  assert.equal(haversineMeters(19.4564, 72.8119, 19.4564, 72.8119), 0);
});

test('points ~50 m apart', () => {
  // 0.00045 degrees latitude is ~50.04 m
  const d = haversineMeters(19.4564, 72.8119, 19.45685, 72.8119);
  assert.ok(d >= 48 && d <= 52, `Expected ~50 m, got ${d}`);
});

test('points ~1 km apart', () => {
  // 0.009 degrees latitude is ~1000.75 m
  const d = haversineMeters(19.4564, 72.8119, 19.4654, 72.8119);
  assert.ok(d >= 990 && d <= 1015, `Expected ~1000 m, got ${d}`);
});

test('points across the equator', () => {
  const d = haversineMeters(-0.0045, 72.0, 0.0045, 72.0);
  assert.ok(d >= 990 && d <= 1015, `Expected ~1000 m across equator, got ${d}`);
});

test('points across the antimeridian (179.999 to -179.999)', () => {
  const d = haversineMeters(0, 179.999, 0, -179.999);
  // 0.002 degrees along equator is ~222.4 m
  assert.ok(d >= 215 && d <= 230, `Expected ~222 m across antimeridian, got ${d}`);
});

test('evaluateGeofence follows distance - accuracy > radius_m rule', () => {
  const org = { lat: 19.4564, lng: 72.8119, radius_m: 50 };
  // ~120 m away with 18 m accuracy -> 120 - 18 = 102 > 50 -> clearly outside
  const outside = evaluateGeofence({
    userCoords: { lat: 19.45748, lng: 72.8119 },
    accuracy: 18,
    org,
  });
  assert.equal(outside.isClearlyOutside, true);
  assert.equal(outside.isWeakGps, false);

  // ~120 m away with 80 m weak accuracy -> 120 - 80 = 40 <= 50 -> allowed with weak GPS warning
  const weakAllowed = evaluateGeofence({
    userCoords: { lat: 19.45748, lng: 72.8119 },
    accuracy: 80,
    org,
  });
  assert.equal(weakAllowed.isClearlyOutside, false);
  assert.equal(weakAllowed.isWeakGps, true);
});
