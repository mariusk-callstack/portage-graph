import type { Classifier } from "../../classifiers/contract.js";
import type { IosFacts } from "../extract.js";
import { containers, coordinators, dataRoles, diContainers, flow, namingRoles, screens, services, stateHolders, tests } from "./architecture.js";
import { containment, counterEvidence, shapeCounter } from "./containment.js";
import { conformanceRule, delegateMethods, frameworkAttributes, frameworkSupertypes, interfaceBuilder } from "./framework.js";
import { indexReferences, indexRelations, indexMacros, indexSymbols, macroExpansion, objcDecls, syntaxDecls, syntaxReferences, syntaxSupertypes } from "./language.js";
import { fsFiles, fsGenerated, fsTests, manifestPlist, manifestSwiftpm, manifestXcode, projectKind } from "./structure.js";
import { deeplinks, injection, swiftuiComposition, swiftuiNavigation, swiftuiState, tcaRules, uikitComposition, uikitNavigation } from "./ui.js";
import { unifyLabels, unifyReach } from "./unify.js";

/** The built-in iOS classifiers. Order is decided by `after` (topological), not by this list. */
export const IOS_CLASSIFIERS: Classifier<IosFacts>[] = [
  fsFiles, fsGenerated, fsTests, manifestSwiftpm, manifestXcode, manifestPlist, projectKind,
  syntaxDecls, macroExpansion, indexMacros, indexSymbols, objcDecls, syntaxSupertypes, indexRelations, syntaxReferences, indexReferences, conformanceRule,
  frameworkSupertypes, delegateMethods, frameworkAttributes, interfaceBuilder,
  swiftuiComposition, swiftuiNavigation, swiftuiState, uikitComposition, uikitNavigation, injection, tcaRules, deeplinks,
  containers, containment, screens, counterEvidence, shapeCounter, stateHolders, coordinators, flow, dataRoles, services, diContainers, tests, namingRoles,
  unifyLabels, unifyReach,
];
