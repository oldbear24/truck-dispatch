import { useState } from 'react';
import { read, write } from '../storage';

/** Something that is on until the player switches it off, or the other way around. This browser remembers it. */
export function useSwitch(key: string, atFirst = true) {
  const [isOn, setIsOn] = useState(() => read(key) !== (atFirst ? 'off' : 'on') ? atFirst : !atFirst);
  const turn = (on: boolean) => {
    setIsOn(on);
    write(key, on ? 'on' : 'off');
  };
  return [isOn, turn] as const;
}
