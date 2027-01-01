import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { panels } from './address';
import type { Me, World } from './api';
import { Game } from './Game';
import { BrokenPanel, Guard } from './Guard';

// The map and the address need a page as soon as their files are loaded.
vi.hoisted(() => Object.assign(globalThis, { location: { origin: 'http://localhost', pathname: '/', search: '' } }));

vi.mock('./hooks/useMedia', () => ({ useMedia: () => false }));
vi.mock('./Messages', () => ({ Messages: () => null }));

/** Does what React does after a mistake below the guard, because there is no page here. */
function afterMistake(at: string | null) {
  const props = { at: '/bank', instead: 'broken', children: 'panel' };
  const guard = new Guard(props);
  const put = (next: string | null) => {
    Object.assign(guard, { props: { ...props, at: next } });
    guard.state = { ...guard.state, ...Guard.getDerivedStateFromProps(guard.props, guard.state) };
    return guard.render();
  };
  expect(guard.render()).toBe('panel');
  guard.state = { ...guard.state, ...Guard.getDerivedStateFromError() };
  expect(put('/bank')).toBe('broken');
  return { first: put(at), back: put('/bank') };
}

describe('a mistake in a panel', () => {
  it('shows a text in its place, and nothing while another panel is open', () => {
    expect(afterMistake(null)).toEqual({ first: null, back: 'panel' });
  });

  it('is tried again at another address', () => {
    expect(afterMistake('/bank?x=1').first).toBe('panel');
  });

  it('leaves a button to load again, where the keyboard finds the panel', () => {
    const page = (id: string, name: string) => renderToStaticMarkup(createElement(BrokenPanel, { id, name }));
    expect(page('bank', 'Bank')).toContain('Something went wrong in “Bank”. The rest of the game still works.');
    expect(page('bank', 'Bank')).toContain('Load the page again</button>');
    expect(page('bank', 'Bank')).toContain('data-panel="bank"');
    expect(page('map', 'Map')).toContain('WebGL 2');
  });

  it('cannot reach the bar from any panel', () => {
    // Every panel below its own guard, and the bar below none.
    const guard = vi.spyOn(Guard.prototype, 'render').mockImplementation(function (this: Guard) {
      return createElement('i', null, (this.props.instead as ReactElement<{ id: string }>).props.id) as ReactNode;
    });
    const world: World = { speed: 1, cities: [], epoch: 0, now: 0 };
    const me = { username: 'a', admin: true, company: { id: 1, name: 'Test', homeCity: 'prague' } } as unknown as Me;
    const html = renderToStaticMarkup(<Game world={world} me={me} onLeave={() => {}} />);
    guard.mockRestore();
    const found = [...html.matchAll(/<i>(\w+)<\/i>/g)].map((m) => m[1]);
    // The map is only built when somebody opens it, and the lines are only there on a server with own trains.
    expect(found.sort()).toEqual([...panels.filter((p) => p !== 'map' && p !== 'lines'), 'admin'].sort());
    expect(html.replace(/<main.*<\/main>/s, '')).toContain('href="/bank"');
  });
});
