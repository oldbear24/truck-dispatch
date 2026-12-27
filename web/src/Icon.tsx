const paths = {
  home: 'M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5.5h4V20',
  freight: 'M4.5 4.5h15v10h-15zM10 4.5v4.5h4V4.5M2.5 19.5h19M5 14.5v5M12 14.5v5M19 14.5v5',
  trucks: 'M2 6h12v10.5h-3M2 6v10.5h2.5M14 9.5h4l4 4v3h-2.5M14 16.5h1.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M17.5 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5',
  map: 'M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20zM9 4v13.5M15 6.5V20',
  trips: 'M6 3.5h12v17l-3-1.75-3 1.75-3-1.75-3 1.75zM9 8h6M9 11.5h6M9 15h3.5',
  bank: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M15.5 8.8a4.2 4.2 0 1 0 0 6.4M7 11h5.5M7 13.2h5.5',
  notebook: 'M7 3.5h11a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H7zM4.5 7.5H9M4.5 12H9M4.5 16.5H9M12 8h4M12 11.5h4',
  admin: 'M4 7h9M17 7h3M15 9.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M4 17h3M11 17h9M9 19.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5',
  warning: 'M12 4 2.75 20h18.5zM12 10v4.5M12 17.25v.01',
  done: 'm5 12.5 4.5 4.5L19 7.5',
  more: 'M5.5 12v.01M12 12v.01M18.5 12v.01',
  back: 'm14.5 6-6 6 6 6',
  close: 'm7 7 10 10M17 7 7 17',
  in: 'M12 6v12M6 12h12',
  out: 'M6 12h12',
  all: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  // The kinds of places
  port: 'M12 8v12.5M12 8a2.25 2.25 0 1 0 0-4.5A2.25 2.25 0 0 0 12 8M8 11.5h8M4 13.5c.5 4 3.5 7 8 7s7.5-3 8-7',
  rail: 'M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v10a2.5 2.5 0 0 1-2.5 2.5H8A2.5 2.5 0 0 1 5.5 15V5A1.5 1.5 0 0 1 7 3.5M5.5 11h13M9 14.25v.01M15 14.25v.01M8.5 17.5l-2 3.5M15.5 17.5l2 3.5',
  industrial: 'M3.5 20.5V10l5.5 3.5V10l5.5 3.5V4h4l2 16.5zM8 17h.01M12 17h.01M16 17h.01',
  warehouse: 'M3.5 20.5V9L12 4l8.5 5v11.5M7.5 20.5v-8h9v8M7.5 16.5h9',
  market: 'M5 11v9.5h14V11M3.5 9 5.5 4h13l2 5M3.5 9a2.83 2.5 0 0 0 5.67 0 2.83 2.5 0 0 0 5.67 0 2.83 2.5 0 0 0 5.66 0M3.5 9h17',
  noRivals: 'M9 6h5v4.5M14 9.5h4l4 4v3M2 7v9.5h2.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M3.5 2.5l17 18.5',
} as const;

export type IconName = keyof typeof paths;

/** Plain line symbols, like the ones on the switches of a dashboard. */
export function Icon({ name }: { name: IconName }) {
  return <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}
