import { request } from '../api';
import type { Line, WagonKind } from './api';

export interface WagonWish { kind: WagonKind; stop: string; count: number }
/** @param price Of all of them together, as the player has seen it. */
export const buyWagons = (line: Line['id'], wish: WagonWish, price: number, key: string) => request<unknown>(`/api/lines/${line}/wagons`, { ...wish, price, key });
export const sellWagons = (line: Line['id'], wish: WagonWish, price: number, key: string) => request<unknown>(`/api/lines/${line}/wagons/sell`, { ...wish, price, key });
/** What the dealer pays for so many of those that stand free there. */
export const quoteWagons = (line: Line['id'], wish: WagonWish) => request<{ price: number }>(`/api/lines/${line}/wagons/sell/quote`, wish);
