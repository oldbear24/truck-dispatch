import { useEffect, useRef, useState } from 'react';
import { getRoadMap, type Truck } from '../api';
import { whereabouts } from '../fleet';
import { useLoaded } from '../hooks/useLoaded';

/** So long after an arrival, the server has drawn the trip, in milliseconds. */
const drawnAfter = 8000;

/** The roads that the company has driven. Loaded when somebody looks at them, and again after an arrival. */
export function useRoadMap(fleet: Truck[]) {
  const where = whereabouts(fleet);
  const [seen, setSeen] = useState(where);
  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) { isFirst.current = false; return; }
    const timer = setTimeout(() => setSeen(where), drawnAfter);
    return () => clearTimeout(timer);
  }, [where]);
  return useLoaded(getRoadMap, seen, true);
}

/** Reads a line in the "encoded polyline" format with 5 decimal places. Latitude comes first there, and longitude here. */
export function decodeLine(text: string): [lon: number, lat: number][] {
  const line: [number, number][] = [];
  let [i, lat, lon] = [0, 0, 0];
  const next = () => {
    let [value, shift, byte] = [0, 0, 0];
    do {
      byte = text.charCodeAt(i++) - 63;
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < text.length) {
    lat += next();
    lon += next();
    line.push([lon / 1e5, lat / 1e5]);
  }
  return line;
}

const oneDecimal = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
/** "12.4%" */
export const percent = (value: number): string => `${oneDecimal.format(value)}%`;
