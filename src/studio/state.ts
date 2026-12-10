/**
 * 实验室的全局世界对象：仿真每帧直接改它，页面、器材外观、读数面板都从这里拿。
 * 单独放一个文件，是为了器材（items/*）不必反过来依赖 store（store 要读器材登记表）。
 */
import { createWorld, type World } from '../../shared/studio/world';

export const world: World = createWorld();
