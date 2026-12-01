import type { Classifier } from "../../classifiers/contract.js";
import type { IosFacts } from "../extract.js";
import { containers, coordinators, dataRoles, dependencies, errors, reach, diContainers, flow, namingRoles, screens, services, stateHolders, tests } from "./architecture.js";
import { conformanceRule, frameworkAttributes, frameworkMembers, frameworkSupertypes, interfaceBuilder } from "./framework.js";
import { indexReferences, indexRelations, indexMacros, indexSymbols, macroExpansion, objcDecls, syntaxDecls, syntaxReferences, syntaxSupertypes } from "./language.js";
import { entitlementUsage, fsFiles, fsGenerated, fsTests, intentHandlers, manifestPlist, manifestSwiftpm, manifestXcode, projectKind, resourceContents } from "./structure.js";
import { deeplinks, injection, swiftuiComposition, swiftuiNavigation, swiftuiState, tcaRules, uikitComposition, uikitNavigation } from "./ui.js";
import { dynamicReferences } from "./dynamic.js";
import { backNavigation } from "./back.js";
import { delegateWiring, ioFacilities } from "./wiring.js";
import { notifications, uiEvents } from "./events.js";
import { objcIndexReferences, objcTextReferences } from "./objc-index.js";
import { concurrency } from "./concurrency.js";

/** The built-in iOS classifiers. Order is decided by `after` (topological), not by this list. */
export const IOS_CLASSIFIERS: Classifier<IosFacts>[] = [
  fsFiles, fsGenerated, fsTests, manifestSwiftpm, manifestXcode, manifestPlist, projectKind, resourceContents, entitlementUsage, intentHandlers,
  syntaxDecls, macroExpansion, indexMacros, indexSymbols, objcDecls, objcTextReferences, objcIndexReferences, syntaxSupertypes, indexRelations, syntaxReferences, indexReferences, conformanceRule, dynamicReferences, concurrency,
  frameworkSupertypes, frameworkAttributes, frameworkMembers, interfaceBuilder,
  swiftuiComposition, swiftuiNavigation, swiftuiState, uikitComposition, uikitNavigation, backNavigation, delegateWiring, ioFacilities, injection, tcaRules, deeplinks, uiEvents, notifications,
  containers, screens, stateHolders, coordinators, flow, dataRoles, services, diContainers, tests, namingRoles, dependencies, reach, errors,
];
