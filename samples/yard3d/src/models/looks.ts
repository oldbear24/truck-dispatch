import type { Look } from './kit';

/** Surfaces and colours that several models use. */
export const plastic: Look = { gloss: 0.3, dirt: 0.9 };
export const glass: Look = { gloss: 1, metal: 0.1, dirt: 0.45 };
export const steel: Look = { gloss: 0.35, metal: 0.2, rust: 1 };
export const shiny: Look = { gloss: 0.85, metal: 0.85, dirt: 0.8, rust: 0.35 };
export const dark = '#2a3037';
export const window = '#1b2a39';
