import { XMLParser, XMLValidator } from "fast-xml-parser";

export type OrderedXmlNode = Record<string, unknown>;

export function assertSafeXml(xml: string): void {
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) {
    throw new Error("XML_DTD_REJECTED");
  }
}

export function parseOrderedXml(xml: string): OrderedXmlNode[] {
  assertSafeXml(xml);
  const validation = XMLValidator.validate(xml, { allowBooleanAttributes: true });
  if (validation !== true) {
    throw new Error(`XML_INVALID: ${validation.err.msg}`);
  }
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    allowBooleanAttributes: true,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
    processEntities: true,
  });
  return parser.parse(xml) as OrderedXmlNode[];
}

export function nodeName(entry: OrderedXmlNode): string | null {
  for (const key of Object.keys(entry)) {
    if (key === ":@" || key === "#text") continue;
    return key;
  }
  return null;
}

export function nodeValue(entry: OrderedXmlNode): unknown {
  return entry["#text"];
}

export function nodeChildren(value: unknown): OrderedXmlNode[] {
  return Array.isArray(value) ? (value as OrderedXmlNode[]) : [];
}

export function collectText(value: unknown): string {
  const children = nodeChildren(value);
  let output = "";
  for (const child of children) {
    const text = child["#text"];
    if (typeof text === "string" || typeof text === "number") output += String(text);
    const name = nodeName(child);
    if (name && name !== "#text") output += collectText(child[name]);
  }
  return output;
}

export function flattenXmlText(nodes: OrderedXmlNode[], maxChars: number, maxDepth = 30): string {
  const lines: string[] = [];
  let chars = 0;
  const walk = (items: OrderedXmlNode[], pathParts: string[], depth: number): void => {
    if (chars >= maxChars || depth > maxDepth) return;
    for (const item of items) {
      if (chars >= maxChars) return;
      const text = item["#text"];
      if (typeof text === "string" && text.trim().length > 0) {
        const line = `${pathParts.slice(-4).join(" > ")}: ${text.trim()}`;
        lines.push(line);
        chars += line.length + 1;
        continue;
      }
      const name = nodeName(item);
      if (!name) continue;
      walk(nodeChildren(item[name]), [...pathParts, name], depth + 1);
    }
  };
  walk(nodes, [], 0);
  return lines.join("\n");
}
