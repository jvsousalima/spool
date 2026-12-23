import type { Shop } from '../shop/price';

export const money = (value: number, shop: Pick<Shop, 'currency'>) => `${shop.currency} ${value.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const weight = (grams: number) => (grams >= 1000 ? `${(grams / 1000).toFixed(2)} kg` : `${grams < 10 ? grams.toFixed(1) : Math.round(grams)} g`);
export function lasts(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
export function day(at: number, now = Date.now()): string {
  const date = new Date(at), today = new Date(now), tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameDay(date, today)) return 'today';
  if (sameDay(date, tomorrow)) return 'tomorrow';
  return date.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' });
}
export const hour = (at: number) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Makes an element. Text goes in as text, so nothing that a file or a client wrote can become HTML. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, about: { class?: string; text?: string } & Record<string, unknown> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(about)) {
    if (name === 'class') element.className = String(value);
    else if (name === 'text') element.textContent = String(value);
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value as EventListener);
    else if (value === true) element.setAttribute(name, '');
    else if (value !== false && value !== undefined) element.setAttribute(name, String(value));
  }
  element.append(...inside);
  return element;
}
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
