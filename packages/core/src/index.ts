// @justnoted/core: pure TypeScript shared by the web app and the mobile app.
// Rules for this package (docs/mobile/PLAN.md §1):
// - no React, DOM, Node or React Native imports; anything platform-specific is
//   injected by the caller
// - relative imports only (no "@/" alias)
// - react is never a dependency here
export * from "./combined-notes";
export * from "./notebook";
export * from "./tag";
export * from "./subscription";
export * from "./empty-line-marker";
export * from "./html-utils";
export * from "./note-preview";
export * from "./notebook-tree";
export * from "./notes-utils";
export * from "./filter-notes";
export * from "./readable-text";
export type { Database, Tables, TablesInsert, TablesUpdate, Enums, Json } from "./database.types";
export * from "./format-date";
export * from "./background-conflict";
export * from "./editor-save-decision";
export * from "./version-resolve";
export * from "./notes-merge";
export * from "./pending-deletes";
export * from "./outbox-rules";
export * from "./roadmap-tabs";
export * from "./notebook-stats";
export * from "./list-options";
export * from "./collab-people";
export * from "./startup-setting";
export * from "./notebook-covers";
