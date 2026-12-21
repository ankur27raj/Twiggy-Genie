const EARTH_RADIUS_KM = 6371;
const MIN_PER_KM = 2.5;
const HANDOFF_BUFFER_MINUTES = 3;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const p1 = toRadians(lat1);
  const p2 = toRadians(lat2);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  const km = 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(km * 100) / 100;
}

export function estimateDeliveryMinutes(
  prepMinutes: number,
  distanceKm: number
): number {
  return prepMinutes + Math.ceil(distanceKm * MIN_PER_KM) + HANDOFF_BUFFER_MINUTES;
}
