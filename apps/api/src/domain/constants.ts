export type Diet = "jain" | "veg" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";
export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export const DIETS: readonly Diet[] = ["jain", "veg", "eggetarian", "nonveg"];

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export interface CityLocation {
  city: SupportedCity;
  lat: number;
  lng: number;
  defaultAddress: string;
}

/**
 * Centroids computed from the 20 restaurants per city in data/twiggy_genie_v1.
 * Used as default coordinates when a user or eval token only supplies a city name.
 */
export const CITY_LOCATIONS: Record<SupportedCity, CityLocation> = {
  Bengaluru: {
    city: "Bengaluru",
    lat: 12.96801,
    lng: 77.5871,
    defaultAddress: "Indiranagar 100 Feet Rd, Bengaluru",
  },
  Mumbai: {
    city: "Mumbai",
    lat: 19.0725,
    lng: 72.8797,
    defaultAddress: "Bandra West, Linking Rd, Mumbai",
  },
  Delhi: {
    city: "Delhi",
    lat: 28.6182,
    lng: 77.2077,
    defaultAddress: "Connaught Place, Inner Circle, Delhi",
  },
  Hyderabad: {
    city: "Hyderabad",
    lat: 17.3915,
    lng: 78.487,
    defaultAddress: "Banjara Hills, Road No. 12, Hyderabad",
  },
  Chennai: {
    city: "Chennai",
    lat: 13.0813,
    lng: 80.2821,
    defaultAddress: "T. Nagar, Usman Rd, Chennai",
  },
  Pune: {
    city: "Pune",
    lat: 18.5212,
    lng: 73.8661,
    defaultAddress: "Koregaon Park, Lane 7, Pune",
  },
};

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const FREE_DELIVERY_SUBTOTAL_INR = 499;
export const STANDARD_DELIVERY_FEE_INR = 29;
export const GST_RATE = 0.05;

export const MAX_QTY_PER_ITEM = 50;
export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "PLACED",
  "ACCEPTED",
]);
