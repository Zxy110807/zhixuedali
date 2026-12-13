import type { ReactNode } from 'react';
import type { Item } from '../../shared/studio/world';

export type Vec3 = [number, number, number];
export type Tone = 'plain' | 'warn' | 'ok';

/** 卡位：别的器材可以挂在这件器材的哪个位置。pos 是相对器材原点的坐标。 */
export type SlotDef = {
  name: string; label: string; pos: Vec3; accepts: string[]; rot?: number;
  /** 卡位会动的时候用（天平的托盘跟着横梁倾斜）：返回相对器材原点的坐标，优先于 pos。 */
  dyn?: (it: Item) => Vec3;
  /** 这个卡位现在能不能挂东西（测力计的挂钩只有挂在铁架台上时才露出来）。不写就是一直能挂。 */
  open?: (host: Item) => boolean;
};
/** 接线柱：导线从一个接线柱拖到另一个接线柱就连通。 */
export type TerminalDef = { name: string; label: string; pos: Vec3 };

export type Action = { label: string; tone?: 'sun' | 'tomato' | ''; run: (it: Item) => void };
export type ReadRow = [string, ReactNode];
/** 场景里的读数标签：text 每帧取一次，直接写进 DOM。 */
export type TagDef = { at: Vec3; text: () => string; tone?: () => Tone; show?: () => boolean };

/**
 * 一件器材的完整定义：外观（View）、可挂的卡位、接线柱、初始状态，以及选中后的操作和读数。
 * 仿真本身在 shared/studio/*.js 里按 type 推进 state；这里只管「长什么样、能做什么」。
 */
export type ItemDef = {
  type: string;
  name: string;
  cat: string;
  hint: string;
  /** 点击框的宽、高、深（世界单位，1 = 10 cm），原点在脚印中心的台面高度 */
  size: Vec3;
  slots?: SlotDef[];
  terminals?: TerminalDef[];
  init: () => Record<string, any>;
  actions?: (it: Item) => Action[];
  read?: (it: Item) => ReadRow[];
  tags?: (it: Item) => TagDef[];
  /** 每帧调用一次，用来更新读数标签等不需要重绘的状态 */
  tick?: (it: Item, dt: number) => void;
  View: (p: { it: Item }) => ReactNode;
};
