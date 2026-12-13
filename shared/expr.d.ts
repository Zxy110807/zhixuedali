export const RESERVED: Set<string>;
export class ExprError extends Error {}
export type Env = Record<string, number>;
export function parse(src: string, names?: Set<string>): unknown;
export function compile(src: string, names?: Set<string>): (env: Env) => number;
export function varsOf(src: string): Set<string>;
export function interpolate(text: string, env: Env, digits?: number): string;
export function evaluate(spec: { derived?: { id: string; expr: string }[] }, params: Env, extra?: Env): Env;
