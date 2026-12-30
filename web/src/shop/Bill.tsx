import { exactMoney, money } from '../format';

interface Props {
  /** What the price is for, such as "Price". */
  what: string;
  /** Null while the server counts. */
  price: number | null;
  /** Null until the server has told it. */
  balance: number | null;
}

/** Prices are whole euros, but if one is not, nobody may wonder about a cent. The balance is written like on the bar. */
export const amount = (cents: number) => (cents % 100 === 0 ? money(cents) : exactMoney(cents));

export const missing = (price: number | null, balance: number | null) => (price === null || balance === null ? 0 : Math.max(0, price - Math.max(0, balance)));

/** What something costs, and what the bank account has afterwards. It stands beside each button that spends money. */
export function Bill({ what, price, balance }: Props) {
  const isTooMuch = missing(price, balance) > 0;
  return (
    <dl className="bill">
      <div><dt>{what}</dt><dd>{price === null ? '…' : price === 0 ? 'Free' : amount(price)}</dd></div>
      <div><dt>{isTooMuch ? 'In the bank now' : 'Left in the bank'}</dt><dd className={isTooMuch ? 'is-bad' : undefined}>{price === null || balance === null ? '…' : money(isTooMuch ? balance : balance - price)}</dd></div>
    </dl>
  );
}
