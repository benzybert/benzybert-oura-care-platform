/* element(tag, { attributes, onclick… }, …children): text is always text, never HTML. */
export function element(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'checked' || key === 'disabled' || key === 'value') node[key] = value;
    else if (value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
export const $ = (id) => document.getElementById(id);
export const heading = (text) => element('h1', { tabindex: '-1' }, text);
export const button = (text, onclick, kind = 'cta', more = {}) => element('button', { class: kind, type: 'button', onclick, ...more }, text);
export const linkTo = (text, href, kind = 'cta', more = {}) => element('a', { class: kind, href, ...more }, text);

/* Puts a screen on the page. After the first one, the heading takes the focus so a screen reader hears the change. */
export function show(view, nodes, focus) {
  view.replaceChildren(...nodes.filter(Boolean));
  if (focus) { view.querySelector('h1')?.focus({ preventScroll: true }); scrollTo(0, 0); }
}
/* Oura's own day, "2026-12-25": the morning the night ended. Never moved by the reader's time zone. */
export const nightDate = (text, month = 'long') => new Date(`${text}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month, timeZone: 'UTC' });
export const isToday = (text) => text === new Date().toLocaleDateString('en-CA');
export const day = (value) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
