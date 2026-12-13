export type Lab = 'physics' | 'chemistry' | 'biology';
export type Env = { temp: number; humidity: number; hour: number; g: number; pressure: number; speed: number };
export type Host = { id: number; slot: string };
export type Item = { id: number; type: string; x: number; z: number; rot: number; host: Host | null; state: Record<string, any> };
export type Term = { id: number; t: string };
export type Wire = { id: number; a: Term; b: Term };
export type World = { lab: Lab; env: Env; items: Item[]; wires: Wire[]; time: number; nextId: number };

export const BENCH: { x0: number; x1: number; z0: number; z1: number };
export const ENV_DEFAULT: Env;

export function createWorld(lab?: Lab): World;
export function itemById(w: World, id: number): Item | null;
export function childrenOf(w: World, id: number): Item[];
export function clamp(v: number, lo: number, hi: number): number;
export function fin(v: unknown, d?: number): number;

export function addItem(w: World, type: string, x: number, z: number, state?: Record<string, any>): Item;
export function removeItem(w: World, id: number): void;
export function attach(w: World, id: number, hostId: number, slot: string): boolean;
export function detach(w: World, id: number, x: number, z: number): void;
export function connect(w: World, a: Term, b: Term): Wire | null;
export function disconnect(w: World, wireId: number): void;
export function serialize(w: World): unknown;
export function restore(w: World, data: unknown, known: Set<string>): boolean;
