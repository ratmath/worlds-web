import { REFERENCES } from './references.js';

// Small, shared browser affordances. The pages still need no build step.
export const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function sceneURL(hash) {
  const query = new URLSearchParams(location.search);
  query.delete('tourStep');
  query.delete('explorer');
  query.delete('ride');
  query.delete('plain');
  return location.pathname + (query.size ? '?' + query : '') + hash;
}

/**
 * How many pixels to draw. The picture is drawn at the screen's own
 * resolution whenever the machine keeps up, and coarser only when it does
 * not: while the picture moves, the time between frames steers the size, so
 * a light world stays sharp and a heavy one stays smooth. At rest one
 * frame is all that is needed, so it may take several times as long.
 */
export class RenderQuality {
  mode = 'auto';
  /** The share of the screen's resolution drawn while moving; null until first asked. */
  scale = null;
  /** The share last found to be too much. It eases back up, slowly. */
  ceiling = 1;
  lastFrame = null;
  lastChange = 0;
  frameTime = 16;
  /** Set when the browser itself draws only thirty frames a second. */
  throttled = false;

  /** Screen pixels to a CSS pixel, short of pictures too big to hold. */
  native(canvas) {
    const longest = Math.max(1, canvas.clientWidth, canvas.clientHeight);
    return Math.min(globalThis.devicePixelRatio || 1, (this.mode === 'high' ? 8192 : 4096) / longest);
  }

  /**
   * Drawn pixels to a CSS pixel. `supersample` lets a picture at rest be
   * drawn finer than the screen, to be averaged down for smooth edges.
   * `unhurried` settles for thirty frames a second, to draw each sharper.
   */
  ratio(canvas, moving, now = performance.now(), supersample = 1, unhurried = false) {
    if (document.hidden) { this.lastFrame = null; }
    const longest = Math.max(1, canvas.clientWidth, canvas.clientHeight);
    const native = this.native(canvas);
    if (this.scale === null) {
      // A first guess, before any frame has been timed.
      const coarse = globalThis.matchMedia?.('(pointer: coarse)').matches;
      this.scale = Math.min(1, (coarse ? 1000 : 1500) / (longest * native));
    }
    if (moving && this.mode === 'auto' && this.lastFrame !== null && now > this.lastFrame) {
      const gap = Math.min(now - this.lastFrame, 100);
      this.frameTime = this.frameTime * 0.8 + gap * 0.2;
      const [slow, quick] = this.throttled || unhurried ? [44, 37] : [23, 19];
      if (now - this.lastChange > 120) {
        if (this.frameTime > slow) {
          this.scale = Math.max(0.3, this.scale * 0.88);
          this.ceiling = this.scale;
          this.frameTime = 18;
          this.lastChange = now;
          if (this.scale <= 0.3 && !this.throttled && this.frameTime > 29 && this.frameTime < 38) {
            // Smaller pictures made no difference: the browser is holding
            // the page to thirty frames a second, as in a low power mode.
            this.throttled = true;
            this.scale = this.ceiling = Math.min(1, 1200 / (longest * native));
          }
        } else if (this.frameTime < quick && gap < quick) {
          this.ceiling = Math.min(1, this.ceiling * 1.003);
          this.scale = Math.min(1, this.ceiling, this.scale * 1.06);
          this.lastChange = now;
        }
      }
    }
    this.lastFrame = moving ? now : null;
    if (this.mode === 'economy') { return Math.min(native, 800 / longest); }
    if (this.mode === 'high') { return native * (moving ? 1 : supersample); }
    // Steps of about a twelfth, so the picture is not resized at every frame.
    const stepped = 1.08 ** Math.round(Math.log(this.scale) / Math.log(1.08));
    if (moving) { return native * Math.min(1, stepped); }
    // At rest: up to three times the pixels that were managed while moving.
    return native * Math.min(supersample, stepped * 1.75);
  }
}

const BOOKMARKS = 'ratmath-worlds.bookmarks.v1';
function readBookmarks() {
  try {
    const items = JSON.parse(localStorage.getItem(BOOKMARKS) || '[]');
    return Array.isArray(items) ? items.filter(item => typeof item.title === 'string' && typeof item.url === 'string' && item.url.startsWith(location.origin + '/')).slice(0, 100) : [];
  } catch { return []; }
}

/** The world a page shows: the name of its file. */
const pageName = () => location.pathname.split('/').pop().replace(/\.html$/, '');

/** Where to read on about a world: a heading and a list of links. */
function furtherReading(world) {
  const links = REFERENCES[world];
  if (!links) { return null; }
  const box = document.createElement('section');
  box.className = 'reading';
  const title = document.createElement('h3');
  title.textContent = 'Further reading';
  const list = document.createElement('ul');
  for (const [name, note, address] of links) {
    const item = document.createElement('li');
    const anchor = document.createElement('a');
    anchor.href = address;
    anchor.target = '_blank';
    anchor.rel = 'noopener';
    anchor.textContent = name;
    const about = document.createElement('span');
    about.className = 'caption';
    about.textContent = note;
    item.append(anchor, about);
    list.append(item);
  }
  box.append(title, list);
  return box;
}

export function mountTools(parent, { link, quality, invalidate = () => {} } = {}) {
  const box = document.createElement('section');
  box.className = 'site-tools';
  const buttons = document.createElement('div');
  buttons.className = 'row';
  const status = document.createElement('p');
  status.className = 'caption';
  status.setAttribute('role', 'status');
  const url = () => new URL(link ? link() : sceneURL(location.hash), location.origin).href;
  if (link) {
    const share = document.createElement('button');
    share.textContent = 'Share view';
    share.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url()); status.textContent = 'Link copied.'; }
      catch {
        status.replaceChildren();
        const fallback = document.createElement('input');
        fallback.type = 'text'; fallback.readOnly = true; fallback.value = url();
        fallback.setAttribute('aria-label', 'Link to this view');
        status.append('Copy this link: ', fallback); fallback.select();
      }
    });
    const save = document.createElement('button');
    save.textContent = 'Bookmark view';
    save.addEventListener('click', () => {
      const items = readBookmarks();
      const address = url();
      const title = document.title.replace('RatMath Worlds: ', '');
      const next = [{ title, url: address }, ...items.filter(item => item.url !== address)].slice(0, 100);
      try { localStorage.setItem(BOOKMARKS, JSON.stringify(next)); status.textContent = 'Saved in this browser. Open Bookmarks to return.'; }
      catch { status.textContent = 'This browser cannot save bookmarks. Use Share view to keep a link.'; }
    });
    buttons.append(share, save);
  }
  const browse = document.createElement('button');
  browse.textContent = 'Bookmarks';
  browse.addEventListener('click', () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'bookmark-dialog panel';
    const title = document.createElement('h2'); title.textContent = 'Saved views';
    const note = document.createElement('p'); note.className = 'caption'; note.textContent = 'Bookmarks stay in this browser.';
    const list = document.createElement('div'); list.className = 'stack';
    const items = readBookmarks();
    if (!items.length) { list.textContent = 'No saved views yet. Bookmark a view from its controls.'; }
    for (const item of items) {
      const row = document.createElement('div'); row.className = 'row';
      const anchor = document.createElement('a'); anchor.href = item.url; anchor.textContent = item.title;
      const remove = document.createElement('button'); remove.textContent = 'Remove'; remove.className = 'small';
      remove.setAttribute('aria-label', 'Remove bookmark for ' + item.title);
      remove.addEventListener('click', () => {
        try { localStorage.setItem(BOOKMARKS, JSON.stringify(readBookmarks().filter(saved => saved.url !== item.url))); row.remove(); }
        catch { note.textContent = 'This browser cannot change saved bookmarks.'; }
      });
      row.append(anchor, remove); list.append(row);
    }
    const close = document.createElement('button'); close.textContent = 'Close'; close.addEventListener('click', () => dialog.close());
    dialog.append(title, note, list, close); document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove()); dialog.showModal();
  });
  buttons.append(browse); box.append(buttons);
  if (quality) {
    const label = document.createElement('label'); label.className = 'row'; label.append('Picture quality ');
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Picture quality');
    for (const [value, name] of [['auto', 'Auto'], ['economy', 'Economy'], ['high', 'High']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = name; select.append(option);
    }
    select.addEventListener('change', () => { quality.mode = select.value; quality.lastFrame = null; invalidate(); });
    label.append(select); box.append(label);
  }
  box.append(status);
  const reading = furtherReading(pageName());
  if (reading) { parent.append(reading); }
  parent.append(box);
}
