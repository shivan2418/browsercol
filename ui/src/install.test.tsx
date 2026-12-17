// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vite-plus/test';
import {
  notInstalled,
  registerServiceWorker,
  syncThemeColor,
  TAKE_OVER_MS,
  updateFirst,
  type Registrar,
} from './install';
import { UpdatePrompt } from './update-prompt';

/** A browser with a service worker container, and the registration it hands back. */
function browser(controller: object | null, waiting: object | null) {
  const registration = Object.assign(new EventTarget(), {
    waiting,
    installing: null as object | null,
    active: null as object | null,
    update: vi.fn(),
  });
  const container = Object.assign(new EventTarget(), {
    controller,
    register: vi.fn().mockResolvedValue(registration),
    getRegistrations: vi.fn().mockResolvedValue([]),
  });
  return {
    registration,
    container,
    r: {
      production: true,
      container,
      loaded: () => [],
      reload: vi.fn(),
      reloads: vi.fn(() => 0),
      outdated: vi.fn(async () => false),
    } as unknown as Registrar,
  };
}

test('a dev server registers nothing and removes a worker left at its address', async () => {
  const unregister = vi.fn();
  const deleted = vi.fn();
  vi.stubGlobal('caches', { keys: async () => ['browsercol-abc', 'other'], delete: deleted });
  const b = browser(null, null);
  b.container.getRegistrations.mockResolvedValue([{ unregister }]);
  await registerServiceWorker(vi.fn(), { ...b.r, production: false });
  expect(b.container.register).not.toHaveBeenCalled();
  expect(unregister).toHaveBeenCalled();
  expect(deleted.mock.calls).toEqual([['browsercol-abc']]);
  vi.unstubAllGlobals();
});

test('a built site registers sw.js relative to the page', async () => {
  const b = browser(null, null);
  await registerServiceWorker(vi.fn(), b.r);
  expect(b.container.register).toHaveBeenCalledWith('./sw.js');
});

test('a new build waiting under a running one is offered, and Restart tells it to take over', async () => {
  const worker = { postMessage: vi.fn() };
  const b = browser({ postMessage: vi.fn() }, worker);
  const offer = vi.fn();
  await registerServiceWorker(offer, b.r);
  expect(offer).toHaveBeenCalledTimes(1);
  expect(worker.postMessage).not.toHaveBeenCalled();
  offer.mock.calls[0]![0]();
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'skip-waiting' });
});

/** A worker in a state, which a test moves on. */
function worker(state: string) {
  const w = Object.assign(new EventTarget(), { state, postMessage: vi.fn() });
  return Object.assign(w, {
    to: (next: string) => {
      w.state = next;
      w.dispatchEvent(new Event('statechange'));
    },
  });
}

test('Restart reloads the page when another tab has let the new build take over already', async () => {
  const w = worker('installed');
  const b = browser({ postMessage: vi.fn() }, w);
  const offer = vi.fn();
  await registerServiceWorker(offer, b.r);
  w.state = 'activated';
  offer.mock.calls[0]![0]();
  expect(b.r.reload).toHaveBeenCalledTimes(1);
  expect(w.postMessage).not.toHaveBeenCalled();
});

test('a page its worker runs asks for the rest of the copy; a new build taking over in another tab reloads nothing', async () => {
  const controller = { postMessage: vi.fn() };
  const b = browser(controller, null);
  await registerServiceWorker(vi.fn(), b.r);
  expect(controller.postMessage.mock.calls).toEqual([[{ type: 'finish-install' }]]);
  b.container.dispatchEvent(new Event('controllerchange'));
  expect(b.r.reload).not.toHaveBeenCalled();
  expect(controller.postMessage).toHaveBeenCalledTimes(1);
});

test('a build still coming in when the page registers is offered once it is in', async () => {
  const b = browser({ postMessage: vi.fn() }, null);
  const w = worker('installing');
  b.registration.installing = w;
  const offer = vi.fn();
  await registerServiceWorker(offer, b.r);
  expect(offer).not.toHaveBeenCalled();
  w.to('installed');
  expect(offer).toHaveBeenCalledTimes(1);
});

/** updateFirst with a worker coming in: the screen it was given, and whether the page went on. */
function opening(b: ReturnType<typeof browser>, checkMs?: number) {
  const screen = { progress: vi.fn(), ready: vi.fn() };
  const seen = { skip: undefined as (() => void) | undefined, playedOn: false, screen };
  const done = updateFirst(
    (skip) => {
      seen.skip = skip;
      return screen;
    },
    b.r,
    checkMs,
  ).then(() => void (seen.playedOn = true));
  return { seen, done };
}
const settle = () => new Promise((ok) => setTimeout(ok, 0));

test('opening the game reloads into a new build once it is in, following its download', async () => {
  const b = browser({ postMessage: vi.fn() }, null);
  const w = worker('installing');
  b.registration.installing = w;
  const { seen } = opening(b);
  await settle();
  b.container.dispatchEvent(
    new MessageEvent('message', { data: { type: 'offline-progress', needed: 4, neededTotal: 10 } }),
  );
  expect(seen.screen.progress).toHaveBeenCalledWith(4, 10);
  w.to('installed');
  expect(seen.screen.ready).toHaveBeenCalled();
  expect(w.postMessage).toHaveBeenCalledWith({ type: 'skip-waiting' });
  expect(b.r.reload).not.toHaveBeenCalled();
  b.container.dispatchEvent(new Event('controllerchange'));
  expect(b.r.reload).toHaveBeenCalledTimes(1);
  await settle();
  expect(seen.playedOn).toBe(false);
});

test('Restart reloads the page once, whether the new build takes over or is left waiting', async () => {
  vi.useFakeTimers();
  for (const takesOver of [true, false]) {
    const w = worker('installed');
    const b = browser({ postMessage: vi.fn() }, w);
    const offer = vi.fn();
    await registerServiceWorker(offer, b.r);
    offer.mock.calls[0]![0]();
    expect(b.r.reload).not.toHaveBeenCalled();
    if (takesOver) b.container.dispatchEvent(new Event('controllerchange'));
    vi.advanceTimersByTime(TAKE_OVER_MS);
    expect(b.r.reload).toHaveBeenCalledTimes(1);
  }
  vi.useRealTimers();
});

test('a page of another build than its worker reloads before anything else', async () => {
  const b = browser({ postMessage: vi.fn() }, null);
  vi.mocked(b.r.outdated).mockResolvedValue(true);
  const { seen } = opening(b);
  await settle();
  expect(b.r.reload).toHaveBeenCalledTimes(1);
  expect(b.container.register).not.toHaveBeenCalled();
  expect(seen.playedOn).toBe(false);
});

test('a build left waiting the last time is taken as the game opens', async () => {
  const w = worker('installed');
  const b = browser({ postMessage: vi.fn() }, w);
  opening(b);
  await settle();
  expect(w.postMessage).toHaveBeenCalledWith({ type: 'skip-waiting' });
});

test('a player who does not wait plays the build that is here, and it is not reloaded later', async () => {
  const b = browser({ postMessage: vi.fn() }, null);
  const w = worker('installing');
  b.registration.installing = w;
  const { seen, done } = opening(b);
  await settle();
  seen.skip!();
  await done;
  w.to('installed');
  expect(w.postMessage).not.toHaveBeenCalled();
  expect(seen.screen.ready).not.toHaveBeenCalled();
});

test('the game opens as it is when the download fails, offline, with no answer, or with nothing new', async () => {
  const failing = browser({ postMessage: vi.fn() }, null);
  const w = worker('installing');
  failing.registration.installing = w;
  const a = opening(failing);
  await settle();
  w.to('redundant');
  await a.done;

  const offline = browser({ postMessage: vi.fn() }, null);
  offline.registration.update.mockRejectedValue(new TypeError('no network'));
  const silent = browser({ postMessage: vi.fn() }, null);
  silent.registration.update.mockReturnValue(new Promise(() => {}));
  for (const b of [offline, silent, browser({ postMessage: vi.fn() }, null)]) {
    const o = opening(b, 10);
    await o.done;
    expect(o.seen.skip).toBeUndefined();
  }
});

test('a page no worker runs, or one that has reloaded twice for an update, does not look for one', async () => {
  const first = browser(null, null);
  await opening(first).done;
  expect(first.container.register).not.toHaveBeenCalled();
  const again = browser({ postMessage: vi.fn() }, worker('installed'));
  vi.mocked(again.r.reloads).mockReturnValue(2);
  await opening(again).done;
  expect(again.container.register).not.toHaveBeenCalled();
});

test('the first install is not offered as a new version', async () => {
  const worker = { postMessage: vi.fn() };
  const b = browser(null, worker);
  const offer = vi.fn();
  await registerServiceWorker(offer, b.r);
  expect(offer).not.toHaveBeenCalled();
  expect(worker.postMessage).not.toHaveBeenCalled();
});

test('a page loaded past the worker tells a new build waiting under an older one to take over, with no reload', async () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  const worker = { postMessage: vi.fn() };
  const b = browser(null, worker);
  b.registration.active = {};
  const offer = vi.fn();
  await registerServiceWorker(offer, b.r);
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'skip-waiting' });
  expect(offer).not.toHaveBeenCalled();
  b.container.dispatchEvent(new Event('controllerchange'));
  expect(reload).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('a build that finishes installing later is offered', async () => {
  const b = browser({ postMessage: vi.fn() }, null);
  const offer = vi.fn();
  await registerServiceWorker(offer, b.r);
  const worker = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
  b.registration.installing = worker;
  b.registration.dispatchEvent(new Event('updatefound'));
  worker.state = 'installed';
  worker.dispatchEvent(new Event('statechange'));
  expect(offer).toHaveBeenCalledTimes(1);
});

test('on a first visit, what the page loaded goes through the worker once it takes over', async () => {
  const fetched = vi.fn().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', fetched);
  const b = browser(null, null);
  await registerServiceWorker(vi.fn(), {
    ...b.r,
    loaded: () => ['https://x/play/strings/FreeColMessages_de.properties'],
  });
  b.container.dispatchEvent(new Event('controllerchange'));
  expect(fetched.mock.calls).toEqual([['https://x/play/strings/FreeColMessages_de.properties']]);
  vi.unstubAllGlobals();
});

test('a page a worker already ran loads nothing again when a new build takes over', async () => {
  const fetched = vi.fn();
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal('location', { reload: vi.fn() });
  const b = browser({ postMessage: vi.fn() }, null);
  await registerServiceWorker(vi.fn(), { ...b.r, loaded: () => ['https://x/play/a.ogg'] });
  b.container.dispatchEvent(new Event('controllerchange'));
  expect(fetched).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('the prompt says a new version is ready and Restart restarts', () => {
  const restart = vi.fn();
  render(<UpdatePrompt onRestart={restart} />);
  expect(screen.getByRole('status').textContent).toContain('A new version is ready');
  fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
  expect(restart).toHaveBeenCalled();
});

test('the theme colour follows the menu bar token', () => {
  document.documentElement.style.setProperty('--menubar', '#0b0b0c');
  syncThemeColor();
  expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content).toBe('#0b0b0c');
  document.documentElement.style.setProperty('--menubar', '#3b2a17');
  syncThemeColor();
  expect(document.querySelectorAll('meta[name="theme-color"]')).toHaveLength(1);
  expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content).toBe('#3b2a17');
});

test('when the worker takes over, the page loads again only what the install leaves out: translations and audio', () => {
  const folder = 'https://x/play/';
  expect(
    notInstalled(
      [
        'https://x/play/assets/data-CBaD6zy_.json',
        'https://x/play/art/default/resources/images/terrain.png',
        'https://x/play/strings/FreeColMessages_de.properties',
        'https://x/play/audio/sound/intro.ogg',
        'https://other/play/strings/x.properties',
      ],
      folder,
    ),
  ).toEqual(['https://x/play/strings/FreeColMessages_de.properties', 'https://x/play/audio/sound/intro.ogg']);
});
