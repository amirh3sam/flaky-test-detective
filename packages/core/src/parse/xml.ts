import { XMLParser, XMLValidator } from "fast-xml-parser";

const MAX_NESTED_TAGS = 100;

// Entities stay raw in the tree (processEntities/htmlEntities off) and are decoded by
// decodeXmlEntities, so a DOCTYPE can never expand anything. preserveOrder keeps repeated
// elements (same testcase twice, retry elements) in document order.
const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  cdataPropName: "__cdata",
  processEntities: false,
  htmlEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  maxNestedTags: MAX_NESTED_TAGS,
});

export type XmlNode = Record<string, unknown>;

const ATTRIBUTE_PREFIX = "@_";
const ATTRIBUTES_KEY = ":@";
const TEXT_KEY = "#text";
const CDATA_KEY = "__cdata";

/**
 * Finds markup we refuse: a DOCTYPE or ENTITY declaration, or a CDATA section or comment that
 * never closes. Comments and CDATA are skipped because test output may hold HTML with
 * "<!DOCTYPE". A single indexOf walk keeps this linear (a lazy regex is quadratic on unclosed input).
 */
export function findForbiddenMarkup(xml: string): string | undefined {
  let at = xml.indexOf("<!");
  while (at !== -1) {
    const skipTo = skipInertSection(xml, at);
    if (skipTo === -1) return "unterminated CDATA section or comment";
    if (skipTo === at) {
      if (/^<!(?:DOCTYPE|ENTITY)/i.test(xml.slice(at, at + 9))) {
        return "DOCTYPE and ENTITY are not allowed";
      }
      at = xml.indexOf("<!", at + 2);
    } else {
      at = xml.indexOf("<!", skipTo);
    }
  }
  return undefined;
}

/** Index after the CDATA/comment starting at "at", "at" itself if there is none, -1 if unclosed. */
function skipInertSection(xml: string, at: number): number {
  const closer = xml.startsWith("<![CDATA[", at) ? "]]>" : xml.startsWith("<!--", at) ? "-->" : "";
  if (!closer) return at;
  const end = xml.indexOf(closer, at + 4);
  return end === -1 ? -1 : end + closer.length;
}

/** Returns the syntax error message, or undefined when the XML is well-formed. */
export function findSyntaxError(xml: string): string | undefined {
  const result = XMLValidator.validate(xml);
  return result === true ? undefined : result.err.msg;
}

export function parseXmlTree(xml: string): XmlNode[] {
  return parser.parse(xml) as XmlNode[];
}

const NAMED_ENTITIES = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
} as const;

const ENTITY = /&(?:#(x[0-9a-fA-F]+|[0-9]+)|(lt|gt|amp|quot|apos));/g;

function isValidCodePoint(code: number): boolean {
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
}

/** Single pass, so "&amp;lt;" becomes "&lt;" and not "<". Invalid references stay literal. */
export function decodeXmlEntities(text: string): string {
  return text.replace(ENTITY, (match, numeric?: string, named?: keyof typeof NAMED_ENTITIES) => {
    if (named) return NAMED_ENTITIES[named];
    const code = numeric?.startsWith("x")
      ? Number.parseInt(numeric.slice(1), 16)
      : Number.parseInt(numeric ?? "", 10);
    return isValidCodePoint(code) ? String.fromCodePoint(code) : match;
  });
}

export function tagName(node: XmlNode): string | undefined {
  return Object.keys(node).find((key) => key !== ATTRIBUTES_KEY);
}

export function childrenOf(node: XmlNode): XmlNode[] {
  const tag = tagName(node);
  const children = tag === undefined ? undefined : node[tag];
  return Array.isArray(children) ? (children as XmlNode[]) : [];
}

export function attribute(node: XmlNode, name: string): string | undefined {
  const attributes = node[ATTRIBUTES_KEY] as Record<string, string> | undefined;
  const value = attributes?.[`${ATTRIBUTE_PREFIX}${name}`];
  return value === undefined ? undefined : decodeXmlEntities(value);
}

/** Direct text and CDATA of an element, concatenated in order. CDATA is never decoded. */
export function textOf(node: XmlNode): string {
  let text = "";
  for (const child of childrenOf(node)) {
    if (TEXT_KEY in child) text += decodeXmlEntities(String(child[TEXT_KEY]));
    else if (CDATA_KEY in child) {
      for (const part of child[CDATA_KEY] as XmlNode[]) text += String(part[TEXT_KEY] ?? "");
    }
  }
  return text;
}
