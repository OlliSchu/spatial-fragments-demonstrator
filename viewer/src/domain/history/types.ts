import type { Matrix4 } from "@spot-demonstrator/spatial-core";

export type SpatialHistoryChangeType =
  "space-registered" | "placement-created" | "placement-updated";

export interface SpatialHistoryChange {
  type: SpatialHistoryChangeType;
  resourceId: string;
  assertionId: string;
  appearanceId?: string;
  matrix?: Matrix4;
  matrixLiteral?: string;
}

export interface SpatialHistoryActivity {
  id: string;
  label: string;
  time: string;
  agentId?: string;
  agentLabel?: string;
  changes: SpatialHistoryChange[];
  affectedResourceIds: string[];
}

export interface SpatialHistory {
  activities: SpatialHistoryActivity[];
  registeredSpaceIds: Set<string>;
  spaceIds: Set<string>;
  historicalAppearanceIds: Set<string>;
  warnings: string[];
}

export interface SpatialHistoryState {
  cursor: number;
  visibleSpaceIds: Set<string>;
  activeMatrices: Map<string, Matrix4>;
  activeMatrixLiterals: Map<string, string>;
  historicalAppearanceIds: Set<string>;
  currentActivity?: SpatialHistoryActivity;
  affectedResourceIds: string[];
  warnings: string[];
}
