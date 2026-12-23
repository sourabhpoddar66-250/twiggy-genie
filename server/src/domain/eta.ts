const EARTH_RADIUS_KM = 6371;
const AVG_CITY_SPEED_KMH = 18; // realistic urban scooter speed including traffic
const BASE_DISPATCH_BUFFER_MIN = 5;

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
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function estimateTravelMinutes(distanceKm: number): number {
  const rawMinutes = (distanceKm / AVG_CITY_SPEED_KMH) * 60 + BASE_DISPATCH_BUFFER_MIN;
  return Math.max(5, Math.min(45, Math.round(rawMinutes)));
}

export function calculateDeliveryEta(params: {
  prepMinutes: number;
  restaurantLat: number;
  restaurantLng: number;
  userLat: number;
  userLng: number;
}): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = haversineDistanceKm(
    params.userLat,
    params.userLng,
    params.restaurantLat,
    params.restaurantLng
  );
  const travelMinutes = estimateTravelMinutes(distanceKm);
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: Math.round(params.prepMinutes) + travelMinutes,
  };
}
