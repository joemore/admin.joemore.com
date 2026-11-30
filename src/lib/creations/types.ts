export type CreationRow = {
  id: string;
  sceneId: string;
  state: "staging" | "ready" | "deleting";
  stagedAt: string;
  publishedAt: string | null;
  expiresAt: string | null;
};

export type CreationCursor = { beforeTime: string; beforeId: string };

export type CreationPage = {
  rows: CreationRow[];
  nextCursor: CreationCursor | null;
  serverNow: string;
  summary: {
    activeCreations: number;
    trackedCreations: number;
    maxCreations: number;
    reservedBytes: number;
    maxBytes: number;
  };
};

export type CreationRecord = {
  id: string;
  scene_id: string;
  template_revision: string;
  state: CreationRow["state"];
  staged_at: string;
  published_at: string | null;
  expires_at: string | null;
};

export type CreationListResult = {
  rows: CreationRecord[];
  has_more: boolean;
  server_now: string;
  summary: {
    active_creations: number;
    tracked_creations: number;
    creation_limit: number;
    reserved_delivery_bytes: number;
    delivery_byte_limit: number;
  };
};

export type PreviewGrant = {
  token: string;
  scene_id: string;
  template_revision: string;
  expires_at: string;
};
