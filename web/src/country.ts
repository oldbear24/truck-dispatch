/** The countries of the map, with the letters that cars from there carry. */
const countries: Record<string, { sign: string; name: string }> = {
  AT: { sign: 'A', name: 'Austria' },
  CZ: { sign: 'CZ', name: 'Czechia' },
  DE: { sign: 'D', name: 'Germany' },
  FI: { sign: 'FIN', name: 'Finland' },
  HU: { sign: 'H', name: 'Hungary' },
  PL: { sign: 'PL', name: 'Poland' },
  SK: { sign: 'SK', name: 'Slovakia' },
};

/** What to show for a country code of the server. A country from a later version keeps its code. */
export const countryOf = (code: string) => countries[code] ?? { sign: code, name: code };
