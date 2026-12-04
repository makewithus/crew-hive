/**
 * apps/mobile/src/services/locationService.js
 * Location permission and coarse coordinates resolution conforming to DPDP privacy mandates.
 */

import * as Location from "expo-location";
import { LAUNCH_CITIES, KERALA_DISTRICTS } from "@crew-hive/shared";

export class MobileLocationService {
  /**
   * Requests foreground location permission specifically for availability broadcast.
   * Returns rounded coarse coordinates (2 decimal places ~ 1.1km) or triggers manual fallback.
   */
  async requestCoarseLocation() {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        return {
          granted: false,
          fallbackRequired: true,
          reason: "Permission denied",
        };
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Low,
      });

      // Strict DPDP privacy mandate: round to 2 decimal places
      const coarseLat = Math.round(position.coords.latitude * 100) / 100;
      const coarseLng = Math.round(position.coords.longitude * 100) / 100;

      let detectedCity = "Kochi";
      try {
        const reverse = await Location.reverseGeocodeAsync({
          latitude: coarseLat,
          longitude: coarseLng,
        });
        if (reverse && reverse.length > 0) {
          detectedCity = reverse[0].city || reverse[0].district || reverse[0].subregion || "Kochi";
        }
      } catch (_) {}

      return {
        granted: true,
        coarseLocation: {
          lat: coarseLat,
          lng: coarseLng,
          city: detectedCity,
        },
      };
    } catch (err) {
      return {
        granted: false,
        fallbackRequired: true,
        reason: err.message,
      };
    }
  }

  /**
   * Resolves coarse location with automatic city fallback for 7-day availability broadcasts.
   */
  async getCoarseLocation(fallbackCity = "Kochi") {
    const safeCity = typeof fallbackCity === "object"
      ? (fallbackCity.nameEn || fallbackCity.name || "Kochi")
      : String(fallbackCity || "Kochi");

    try {
      const res = await this.requestCoarseLocation();
      if (res.granted && res.coarseLocation) {
        return {
          coarseLat: res.coarseLocation.lat,
          coarseLng: res.coarseLocation.lng,
          coarseCity: res.coarseLocation.city || safeCity,
        };
      }
    } catch (_) {}

    const matchedDistrict = KERALA_DISTRICTS.find(
      (d) =>
        d.nameEn.toLowerCase() === safeCity.toLowerCase() ||
        d.id === safeCity.toLowerCase()
    );
    const launchMatch = LAUNCH_CITIES.find(
      (c) => c.nameEn.toLowerCase() === safeCity.toLowerCase()
    );
    const districtCoords = matchedDistrict || (launchMatch && KERALA_DISTRICTS.find((d) => d.nameEn === launchMatch.district));
    const coords = districtCoords
      ? { coarseLat: Math.round(districtCoords.lat * 100) / 100, coarseLng: Math.round(districtCoords.lng * 100) / 100 }
      : { coarseLat: 9.98, coarseLng: 76.30 };
    return {
      coarseLat: coords.coarseLat,
      coarseLng: coords.coarseLng,
      coarseCity: safeCity,
    };
  }

  getAvailableLaunchCities() {
    return LAUNCH_CITIES;
  }

  async clearCachedLocation() {
    this._cachedLocation = null;
    return true;
  }
}

export const locationService = new MobileLocationService();
export default locationService;

