export const ROADS = 8, SPACING = 80, ROAD_W = 16, CURB = 0.16;
export const ORIGIN = -((ROADS - 1) * SPACING) / 2;
export const roadCoord = i => ORIGIN + i * SPACING;
export const EDGE = -ORIGIN + ROAD_W / 2;
export const BOUNDS = { minX: -EDGE - 5, maxX: EDGE + 22, minZ: -EDGE - 5, maxZ: EDGE + 5 };
export const SEA_X = EDGE + 30;
export const LANES = [2.3, 5.7];
export const DAY_LENGTH = 600;
export const LAYER_DETAIL = 1;
