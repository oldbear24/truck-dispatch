import { describe, expect, it } from 'vitest';
import { filesOf, isOther } from './update';

const page = (script: string, style = 'index-aa11.css') => `<html><head>
  <script type="module" crossorigin src="/assets/${script}"></script><link rel="stylesheet" crossorigin href="/assets/${style}"></head></html>`;

describe('a new version', () => {
  const mine = filesOf(page('index-DTXaeW_f.js'));

  it('has other scripts or styles', () => {
    expect(isOther(mine, page('index-Zz-19x.js'))).toBe(true);
    expect(isOther(mine, page('index-DTXaeW_f.js', 'index-bb22.css'))).toBe(true);
  });

  it('is not there while the server sends the same page', () => {
    expect(isOther(mine, page('index-DTXaeW_f.js'))).toBe(false);
  });

  it('is not announced for the page of a proxy or a hotel', () => {
    expect(isOther(mine, '<h1>Bad gateway</h1>')).toBe(false);
  });

  it('is not looked for during development, where files have no hash', () => {
    expect(isOther(filesOf('<script type="module" src="/src/main.tsx"></script>'), page('index-DTXaeW_f.js'))).toBe(false);
  });
});
