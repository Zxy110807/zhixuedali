export const BATTERY_E: number;
export const BATTERY_R: number;
export const SHORT_I: number;
export const AMMETER_R: number;
export const VOLTMETER_R: number;
export const SWITCH_R_CLOSED: number;
export const SWITCH_R_OPEN: number;
export const RHEOSTAT_RMAX: number[];
export const RESISTOR_R: number[];
export const BULB_RATED: { U: number; I: number; P: number };
export const BULB_RCOLD: number;
export const BULB_RHOT: number;
export const BULB_U0: number;
export const AMMETER_RANGE: { min: number; max: number };
export const VOLTMETER_RANGE: { min: number; max: number };
export const TERMINALS: Record<string, string[]>;

export function bulbR(u: number): number;
export function stepCircuit(w: import("./core").World, dt: number): void;
