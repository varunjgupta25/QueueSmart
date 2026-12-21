const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Pure Haversine distance in meters between two WGS-84 coordinates.
 * Handles equator and antimeridian crossings cleanly.
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRadians(lat2 - lat1);
  let deltaLng = lng2 - lng1;
  // Normalize longitude difference across the antimeridian (-180..180)
  if (deltaLng > 180) deltaLng -= 360;
  if (deltaLng < -180) deltaLng += 360;
  const dLng = toRadians(deltaLng);

  const phi1 = toRadians(lat1);
  const phi2 = toRadians(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Client-side geofence eligibility check ("clearly outside" rule):
 * The "Scan QR" button is DISABLED only when `distance - accuracy > radius_m`
 * (the user is clearly outside the branch radius even after accounting for GPS uncertainty).
 * Otherwise it remains enabled and the backend server is the authoritative check.
 */
export function evaluateGeofence({ userCoords, accuracy, org }) {
  if (!userCoords || !org) {
    return {
      distanceMeters: null,
      accuracyMeters: accuracy ?? null,
      radiusMeters: org?.radius_m ?? null,
      isClearlyOutside: true,
      isWeakGps: false,
      metersToGo: null,
    };
  }

  const distanceMeters = haversineMeters(
    userCoords.lat,
    userCoords.lng,
    org.lat,
    org.lng
  );
  const accuracyMeters = typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : 0;
  const radiusMeters = org.radius_m;

  const isClearlyOutside = distanceMeters - accuracyMeters > radiusMeters;
  const isWeakGps = accuracyMeters > radiusMeters;
  const metersToGo = Math.max(0, Math.ceil(distanceMeters - radiusMeters));

  return {
    distanceMeters,
    accuracyMeters,
    radiusMeters,
    isClearlyOutside,
    isWeakGps,
    metersToGo,
  };
}
