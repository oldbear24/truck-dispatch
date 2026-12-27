import type { Look } from './kit';

/** Surfaces and colours that several models use. */
export const plastic: Look = { gloss: 0.3, dirt: 0.9 };
export const steel: Look = { gloss: 0.35, metal: 0.2, rust: 0.8 };
export const chrome: Look = { gloss: 0.92, metal: 0.85, dirt: 0.6, rust: 0.35 };
export const lens: Look = { gloss: 1, dirt: 0.5 };
export const cloth: Look = { gloss: 0.05, dirt: 0 };
export const dark = '#252b31';
export const iron = '#3a4149';
export const bright = '#e3e9ee';
export const orange = '#ff9620';
export const red = '#c8281f';
/** Light of the lamps. */
export const white: Look = { ...lens, glow: '#fff3d6', glowPower: 0.6 };
export const amber: Look = { ...lens, glow: '#ff8a14', glowPower: 0.55 };
export const tail: Look = { ...lens, glow: '#ff2a1a', glowPower: 0.7 };
