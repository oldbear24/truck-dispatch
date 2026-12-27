const paths = {
  home: 'M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5.5h4V20',
  freight: 'M4.5 4.5h15v10h-15zM10 4.5v4.5h4V4.5M2.5 19.5h19M5 14.5v5M12 14.5v5M19 14.5v5',
  trucks: 'M2 6h12v10.5h-3M2 6v10.5h2.5M14 9.5h4l4 4v3h-2.5M14 16.5h1.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M17.5 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5',
  map: 'M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20zM9 4v13.5M15 6.5V20',
  trips: 'M6 3.5h12v17l-3-1.75-3 1.75-3-1.75-3 1.75zM9 8h6M9 11.5h6M9 15h3.5',
  bank: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M15.5 8.8a4.2 4.2 0 1 0 0 6.4M7 11h5.5M7 13.2h5.5',
  notebook: 'M7 3.5h11a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H7zM4.5 7.5H9M4.5 12H9M4.5 16.5H9M12 8h4M12 11.5h4',
  more: 'M5.5 12v.01M12 12v.01M18.5 12v.01',
  back: 'm14.5 6-6 6 6 6',
  close: 'm7 7 10 10M17 7 7 17',
  in: 'M12 6v12M6 12h12',
  out: 'M6 12h12',
  all: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  noRivals: 'M9 6h5v4.5M14 9.5h4l4 4v3M2 7v9.5h2.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M3.5 2.5l17 18.5',
} as const;

export type IconName = keyof typeof paths;

/** Plain line symbols, like the ones on the switches of a dashboard. */
export function Icon({ name }: { name: IconName }) {
  return <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}
