/**
 * A small reader for the XML inside a Word file (Batch 32), so the office needs no outside parser.
 *
 * It is strict on purpose: a document type declaration (<!DOCTYPE>, <!ENTITY>) is refused outright,
 * so no entity can expand and nothing outside the file is ever fetched. Only the five standard
 * entities and numeric character references are understood.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;

export class XmlRefused extends Error {}

const decode = (text: string) =>
  text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, code: string) => {
    if (code === 'lt') return '<';
    if (code === 'gt') return '>';
    if (code === 'amp') return '&';
    if (code === 'quot') return '"';
    if (code === 'apos') return "'";
    const n = code.startsWith('#x') ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });

const ATTR = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** The whole document as a tree. Throws XmlRefused for anything the office does not accept. */
export function parseXml(xml: string, most = 2_000_000): XmlElement {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new XmlRefused('A declaration inside the file.');
  const root: XmlElement = { name: '#root', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let count = 0;
  const tag =
    /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let last = 0;
  for (const m of xml.matchAll(tag)) {
    const between = xml.slice(last, m.index);
    if (between !== '') stack[stack.length - 1]!.children.push(decode(between));
    last = m.index + m[0].length;
    if (m[5] !== undefined) {
      stack[stack.length - 1]!.children.push(m[5]);
      continue;
    }
    if (m[2] === undefined) continue; // a processing instruction or a comment
    count += 1;
    if (count > most) throw new XmlRefused('Too many parts.');
    if (m[1] === '/') {
      const open = stack.pop();
      if (open === undefined || open.name !== m[2] || stack.length === 0)
        throw new XmlRefused('The parts do not close in order.');
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(ATTR)) attrs[a[1]!] = decode(a[3] ?? a[4] ?? '');
    const element: XmlElement = { name: m[2], attrs, children: [] };
    stack[stack.length - 1]!.children.push(element);
    if (m[4] !== '/') stack.push(element);
  }
  if (stack.length !== 1) throw new XmlRefused('A part is never closed.');
  return root;
}

export const isElement = (node: XmlNode): node is XmlElement => typeof node !== 'string';

/** The direct children with this name. */
export const childrenNamed = (el: XmlElement, name: string): XmlElement[] =>
  el.children.filter((c): c is XmlElement => isElement(c) && c.name === name);

export const childNamed = (el: XmlElement, name: string): XmlElement | undefined =>
  childrenNamed(el, name)[0];

/** The first element with this name anywhere below. */
export function findFirst(el: XmlElement, name: string): XmlElement | undefined {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.name === name) return c;
    const deeper = findFirst(c, name);
    if (deeper !== undefined) return deeper;
  }
  return undefined;
}
