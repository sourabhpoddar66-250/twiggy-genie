import { CITY_CENTERS, config, type City } from "../config.js";
import { normalizeCity } from "../auth/auth.js";

export { CITY_CENTERS, config };

export function normalizeCitySafe(city?: string): City {
  return normalizeCity(city);
}
