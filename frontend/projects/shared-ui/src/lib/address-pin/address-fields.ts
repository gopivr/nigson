/** Framework-free helpers for the address map pin. */
export interface PinnedPoint { latitude: number; longitude: number; }
export interface PlaceAddress { line1: string; city: string; region: string; postalCode: string; }

/** Map view starting point only; it is never saved as an address location. */
export const LAGOS = { lat: 6.5244, lng: 3.3792 };

export const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** Turns Google Places address components into Nigson address fields. */
export function placeAddress(components: Array<{ longText?: string; long_name?: string; types: string[] }> | null | undefined): PlaceAddress {
  const find = (...types: string[]) => {
    for (const type of types) {
      const part = (components ?? []).find(c => c.types?.includes(type));
      const text = part?.longText ?? part?.long_name;
      if (text) return text;
    }
    return '';
  };
  const street = [find('street_number'), find('route')].filter(Boolean).join(' ');
  const premise = find('premise', 'establishment', 'point_of_interest');
  const area = find('sublocality_level_1', 'sublocality', 'neighborhood');
  const line1 = street || premise || area;
  const city = find('locality', 'administrative_area_level_2', 'sublocality_level_1', 'sublocality');
  const region = find('administrative_area_level_1').replace(/\s+State$/i, '');
  return { line1: street && area && !street.includes(area) ? `${street}, ${area}` : line1, city, region, postalCode: find('postal_code') };
}


/** API-249 result: whether PandaGo can deliver to a saved address. */
export type DeliveryCoverageStatus = 'DELIVERABLE' | 'NOT_SERVICEABLE' | 'NOT_LOCATED';

/** Short customer-facing text for a coverage result. */
export function coverageLabel(status: DeliveryCoverageStatus): string {
  switch (status) {
    case 'DELIVERABLE': return 'PandaGo delivers here';
    case 'NOT_SERVICEABLE': return 'Outside our delivery area';
    case 'NOT_LOCATED': return 'Pin needed: edit and drop a pin on the map';
  }
}
