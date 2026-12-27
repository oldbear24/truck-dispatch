/** The scripts and styles that a page consists of, as one text. Their names change with every version. */
export const filesOf = (html: string): string => [...new Set(html.match(/\/assets\/[\w.-]+/g))].sort().join();

/** Whether the server has another version than this page. An error page of a proxy is none. */
export function isOther(mine: string, html: string): boolean {
  const theirs = filesOf(html);
  return mine !== '' && theirs !== '' && theirs !== mine;
}
