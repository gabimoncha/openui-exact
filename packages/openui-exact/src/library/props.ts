// Readers for evaluated prop values, which can be any JSON value or null.
import { isElementNode, type ElementNode } from '@openuidev/lang-core';

export const text = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
};

export const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const elements = (value: unknown, typeName?: string): ElementNode[] =>
  list(value).filter((v): v is ElementNode => isElementNode(v) && (!typeName || v.typeName === typeName));

export const isNumeric = (values: unknown[]): boolean =>
  values.length > 0 && values.every((v) => typeof v === 'number' || v === null);
