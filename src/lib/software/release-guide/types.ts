export type Change = "website" | "media" | "model" | "interaction" | "fields" | "catalogue" | "package" | "listing";
export type Scope = "local" | "live" | "draft";

export type Command = {
  purpose: "native" | "media" | "model" | "viewer" | "assets" | "receipt" | "templates" | "studio" | "catalogue" | "package" | "orion";
  repo: "native" | "viewer" | "studio";
  dir?: string;
  command: string;
  note?: string;
};

export type Scene = {
  id: string;
  name: string;
  /** Verified names under 3dnames/ and github.com/3dnames/ respectively. */
  folder: string;
  repository: string;
  branch: string;
  website: string;
  renderer?: string;
  customer?: string;
  customerRepo?: "viewer";
  blender?: string;
  output: string;
  orion?: string;
  /** Relative to the Viewer repository. */
  runbook: string;
  sources: string[];
  checks: string[];
  viewer: string[];
  packaging: string[];
  exceptions?: string[];
  commands: Command[];
};
