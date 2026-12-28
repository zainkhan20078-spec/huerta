import type { ReactElement } from "react";

type Element = ReactElement<Record<string, unknown> & { children?: unknown }>;

/** Every element under `node`, without rendering components. */
export function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}
