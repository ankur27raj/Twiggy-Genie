import {
  CITY_LOCATIONS,
  SUPPORTED_CITIES,
  type CityLocation,
  type Diet,
  type SupportedCity,
} from "./constants.js";

const DIET_ALIASES: Record<string, Diet> = {
  jain: "jain",
  "jain-friendly": "jain",
  veg: "veg",
  vegetarian: "veg",
  eggetarian: "eggetarian",
  egg: "eggetarian",
  "egg-friendly": "eggetarian",
  nonveg: "nonveg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  non_veg: "nonveg",
  "non-vegetarian": "nonveg",
};

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  "tree-nut": "tree_nut",
  "tree-nuts": "tree_nut",
  nuts: "tree_nut",
  nut: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  paneer: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  fish: "fish",
};

const CITY_ALIASES: Record<string, SupportedCity> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  blr: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  bom: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  del: "Delhi",
  hyderabad: "Hyderabad",
  hyd: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
};

export function normalizeDiet(input: string): Diet {
  const key = input.trim().toLowerCase();
  const resolved = DIET_ALIASES[key];
  if (!resolved) {
    throw new Error(
      `Unsupported diet "${input}". Expected one of: jain, veg, eggetarian, nonveg.`
    );
  }
  return resolved;
}

export function normalizeAllergen(input: string): string {
  const key = input.trim().toLowerCase().replace(/\s+/g, " ");
  return ALLERGEN_ALIASES[key] ?? key.replace(/\s+/g, "_");
}

export function normalizeAllergens(inputs: readonly string[] | undefined): string[] {
  if (!inputs?.length) return [];
  const unique = new Set<string>();
  for (const raw of inputs) {
    const normalized = normalizeAllergen(raw);
    if (normalized) unique.add(normalized);
  }
  return [...unique].sort();
}

export function normalizeCity(input: string): SupportedCity | null {
  const key = input.trim().toLowerCase();
  if (CITY_ALIASES[key]) return CITY_ALIASES[key];
  const exact = SUPPORTED_CITIES.find((c) => c.toLowerCase() === key);
  return exact ?? null;
}

export function resolveCityLocation(input: string): CityLocation {
  const city = normalizeCity(input);
  if (!city) {
    throw new Error(
      `Unsupported city "${input}". Supported cities: ${SUPPORTED_CITIES.join(", ")}.`
    );
  }
  return CITY_LOCATIONS[city];
}
