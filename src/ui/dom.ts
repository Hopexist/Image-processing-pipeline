type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

function apply(el: Element, props: Props, children: Child[]) {
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
}

/** Create an HTML element. Strings become text nodes, never markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  apply(el, props, children);
  return el;
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  apply(el, props, children);
  return el;
}

/** Box for a wide table. It takes focus, so that the arrow keys can scroll it. */
export const scroller = (label: string, ...children: Child[]) => h('div', { class: 'scroll', role: 'group', tabindex: 0, 'aria-label': label }, ...children);

/** Three significant digits, a true minus sign, and no exponent in the everyday range. */
export function fmt(v: number, digits = 3): string {
  if (Number.isNaN(v)) return '–';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  if (Math.abs(v) < 1e-9) return '0';
  const a = Math.abs(v);
  let s: string;
  if (a >= 1e6 || a < 1e-4) {
    const [m, e] = v.toExponential(digits - 1).split('e');
    s = `${Number(m)}×10${[...String(Number(e))].map((c) => (c === '-' ? '⁻' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])).join('')}`;
  } else if (a >= Math.pow(10, digits)) s = String(Math.round(v));
  else s = String(Number(v.toPrecision(digits)));
  return s.replace('-', '−');
}

/** A whole number with every digit and a true minus sign. */
export const whole = (v: number) => String(v).replace('-', '−');

export const withUnit = (v: number, unit: string) => (Number.isFinite(v) ? `${fmt(v)}${unit === '°' ? '' : ' '}${unit}` : fmt(v));
