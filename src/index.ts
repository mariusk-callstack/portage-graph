// Public API of portage-graph (iOS).
export { build, type BuildOptions, type BuildResult, type Decision, type Escalation } from "./build.js";
export { WorkspaceGraph, VIEW_LAYERS, type GraphView, type MaterialEdge, type MaterialNode, type NodeLabel, type Neighbor } from "./graph/workspace-graph.js";
export { readSnapshot, writeSnapshot, type SnapshotHeader } from "./graph/snapshot.js";
export { ClaimStore } from "./reconcile/store.js";
export { reconcileFact, combineIndependent, MARGIN } from "./reconcile/reconcile.js";
export { CALIBRATION, calibrate } from "./reconcile/calibration.js";
export { runClassifiers, topoSort, type Classifier, type ClassifierContext, type EmitOptions } from "./classifiers/contract.js";
export { CLASSIFIERS, type ClassifierSpec } from "./classifiers/catalog.js";
export * from "./ontology/index.js";
export type { Claim, Evidence, Fact, Finding, FindingStatus, Polarity } from "./model/claims.js";
export { TRUSTED, factKey, isTrusted } from "./model/claims.js";
export { NodeRegistry, ids, type GraphNode } from "./model/nodes.js";
export { extractIos, type IosFacts, type IosOptions } from "./ios/extract.js";
export { IOS_CLASSIFIERS } from "./ios/classifiers/index.js";
export { renderDocs } from "./docs/render.js";
export { prepareIndex, recordedIndex, pickScheme, buildContainer, type PrepareOptions, type PrepareResult, type IndexRecord } from "./ios/prepare.js";
export { serveStdio, createTools, LiveGraph, classifications } from "./mcp/server.js";
export { loadDomains, saveDomains, type DomainClassification } from "./build.js";
