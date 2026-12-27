import { useState } from 'react';
import { read, write } from '../desk/storage';

/** Something that is on until the player switches it off. This browser remembers it. */
export function useSwitch(key: string) {
  const [isOn, setIsOn] = useState(() => read(key) !== 'off');
  const turn = (on: boolean) => {
    setIsOn(on);
    write(key, on ? 'on' : 'off');
  };
  return [isOn, turn] as const;
}
