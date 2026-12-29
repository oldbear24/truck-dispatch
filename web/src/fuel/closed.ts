// Why a stop is closed. The ids come from the server, which can know more of them than this page.

interface Reason {
  /** As a title. */
  name: string;
  /** What it means for somebody who wants to stop there. */
  about: string;
}

const reasons: Record<string, Reason> = {
  power_cut: { name: 'Power cut', about: 'There is no light and no pump works.' },
  burst_pipe: { name: 'Burst water pipe', about: 'The whole car park is under water.' },
  building_work: { name: 'Building work', about: 'They make it nicer, but not today.' },
  no_diesel: { name: 'No diesel', about: 'The tank truck is late, so there is nothing to fill up.' },
  pump_repair: { name: 'Broken pumps', about: 'Somebody repairs the pumps.' },
};

export const reasonName = (id: string) => reasons[id]?.name ?? 'Closed for now';
export const aboutReason = (id: string) => reasons[id]?.about ?? null;
/** One can still park there. */
export const isOnlyFuel = (id: string) => id === 'no_diesel' || id === 'pump_repair';
/** What is closed. */
export const closedText = (onlyFuel: boolean) => (onlyFuel ? 'No fuel here, but drivers can still take a break.' : 'Nobody can stop here, neither for a break nor for fuel.');
