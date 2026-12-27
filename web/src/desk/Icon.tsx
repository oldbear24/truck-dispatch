const paths = {
  freight: 'M4.5 4.5h15v10h-15zM10 4.5v4.5h4V4.5M2.5 19.5h19M5 14.5v5M12 14.5v5M19 14.5v5',
  trucks: 'M2 6h12v10.5h-3M2 6v10.5h2.5M14 9.5h4l4 4v3h-2.5M14 16.5h1.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M17.5 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5',
  trips: 'M6 3.5h12v17l-3-1.75-3 1.75-3-1.75-3 1.75zM9 8h6M9 11.5h6M9 15h3.5',
  bank: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M15.5 8.8a4.2 4.2 0 1 0 0 6.4M7 11h5.5M7 13.2h5.5',
  notebook: 'M7 3.5h11a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H7zM4.5 7.5H9M4.5 12H9M4.5 16.5H9M12 8h4M12 11.5h4',
  plan: 'M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7',
  close: 'm7 7 10 10M17 7 7 17',
  minimise: 'M7 16h10',
  place: 'M4 5h16v14H4zM12 5v14',
  tidy: 'M3.5 5h5.5v14H3.5zM15 5h5.5v6H15zM15 14h5.5v5H15z',
  grow: 'm7 14 5-5 5 5',
  shrink: 'm7 10 5 5 5-5',
  in: 'M12 6v12M6 12h12',
  out: 'M6 12h12',
  home: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  rivals: 'M2 6h12v10.5h-3M2 6v10.5h2.5M14 9.5h4l4 4v3h-2.5M14 16.5h1.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M17.5 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5',
  noRivals: 'M9 6h5v4.5M14 9.5h4l4 4v3M2 7v9.5h2.5M7.75 19a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5M3.5 2.5l17 18.5',
  grip: 'M9 6v.01M15 6v.01M9 12v.01M15 12v.01M9 18v.01M15 18v.01',
} as const;

export type IconName = keyof typeof paths;

/** Plain line symbols, like the ones on the switches of a dashboard. */
export function Icon({ name }: { name: IconName }) {
  return <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}
