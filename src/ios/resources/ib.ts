// Interface Builder: storyboards and xibs are XML. Scenes (view controllers) with customClass, storyboard id and the
// initial scene; segues with their kind; storyboard references; xib top-level objects with customClass.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { XMLParser } from "fast-xml-parser";

export interface IbScene { id: string; element: string; customClass?: string; customModule?: string; storyboardId?: string; initial: boolean; line?: number; placeholder?: { storyboard?: string; referencedId?: string } }
export interface IbSegue { source: string; destination: string; kind: string; identifier?: string; relationship?: string; /** unwind segues: the action selector (`backFromPrint:`) the returning controller declares */ unwindAction?: string }
/** `<action selector="save:" destination="…" eventType="touchUpInside"/>` inside a control: which control sends what to whom. */
export interface IbAction { control: string; element: string; title?: string; selector: string; destination: string; event?: string; line?: number }
/** `<outlet property="saveButton" destination="…"/>` inside an owner (a scene or the File's Owner): property → object. */
export interface IbOutlet { owner: string; property: string; destination: string }
export interface IbDoc {
  file: string; kind: "storyboard" | "xib"; scenes: IbScene[]; segues: IbSegue[]; customViews: { id: string; element: string; customClass: string }[];
  actions: IbAction[]; outlets: IbOutlet[];
  /** Placeholder objects by id: File's Owner (with its class), First Responder. */
  placeholders: { id: string; role: string; customClass?: string }[];
}

const CONTROLLERS = new Set(["viewController", "tableViewController", "collectionViewController", "navigationController", "tabBarController", "pageViewController",
  "splitViewController", "hostingController", "avPlayerViewController", "glkViewController", "viewControllerPlaceholder", "viewControllerLayoutGuide"]);

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", allowBooleanAttributes: true, preserveOrder: false, parseAttributeValue: false, isArray: (_name: string, _jpath: unknown, _leaf: boolean, isAttribute: boolean) => !isAttribute });

type X = Record<string, unknown>;

export function readIb(root: string, file: string): IbDoc | undefined {
  let xml: string;
  try { xml = readFileSync(join(root, file), "utf8"); } catch { return undefined; }
  let doc: X;
  try { doc = parser.parse(xml) as X; } catch { return undefined; }
  const kind = file.endsWith(".xib") ? "xib" : "storyboard";
  const out: IbDoc = { file, kind, scenes: [], segues: [], customViews: [], actions: [], outlets: [], placeholders: [] };
  const top = ((doc.document as X[] | undefined) ?? [])[0];
  if (!top) return out;
  const initial = top["@initialViewController"] as string | undefined;
  // the element that holds a <connections> block: its own id, element name and title
  type Holder = { id: string; element: string; title?: string } | undefined;
  const walk = (node: X, el: string, owner: string | undefined, depth: number, holder: Holder) => {
    let me = owner;
    if (el === "placeholder" && typeof node["@id"] === "string") out.placeholders.push({ id: node["@id"] as string, role: String(node["@placeholderIdentifier"] ?? ""), ...(node["@customClass"] ? { customClass: String(node["@customClass"]) } : {}) });
    if (el === "action" && holder && typeof node["@selector"] === "string" && typeof node["@destination"] === "string")
      out.actions.push({ control: holder.id, element: holder.element, ...(holder.title ? { title: holder.title } : {}), selector: node["@selector"] as string, destination: node["@destination"] as string, ...(node["@eventType"] ? { event: String(node["@eventType"]) } : {}) });
    if (el === "outlet" && holder && typeof node["@property"] === "string" && typeof node["@destination"] === "string")
      out.outlets.push({ owner: holder.id, property: node["@property"] as string, destination: node["@destination"] as string });
    const title = (node["@title"] as string | undefined) ?? (((node.state as X[] | undefined)?.[0]?.["@title"]) as string | undefined);
    const nextHolder: Holder = el !== "connections" && typeof node["@id"] === "string" ? { id: node["@id"] as string, element: el, ...(title ? { title: String(title) } : {}) } : holder;
    if (CONTROLLERS.has(el) && el !== "viewControllerLayoutGuide" && typeof node["@id"] === "string") {
      const s: IbScene = { id: node["@id"] as string, element: el, initial: node["@id"] === initial };
      if (node["@customClass"]) s.customClass = String(node["@customClass"]);
      if (node["@customModule"]) s.customModule = String(node["@customModule"]);
      if (node["@storyboardIdentifier"]) s.storyboardId = String(node["@storyboardIdentifier"]);
      if (el === "viewControllerPlaceholder") s.placeholder = { storyboard: node["@storyboardName"] as string | undefined, referencedId: node["@referencedIdentifier"] as string | undefined };
      out.scenes.push(s);
      me = s.id;
    } else if (node["@customClass"] && typeof node["@id"] === "string" && el !== "placeholder") {
      out.customViews.push({ id: node["@id"] as string, element: el, customClass: String(node["@customClass"]) });
      if (kind === "xib" && depth <= 3 && /controller/i.test(el)) out.scenes.push({ id: node["@id"] as string, element: el, customClass: String(node["@customClass"]), initial: false });
      else if (kind === "xib" && depth === 2) out.scenes.push({ id: node["@id"] as string, element: el, customClass: String(node["@customClass"]), initial: false });
    } else if (kind === "xib" && depth === 2 && typeof node["@id"] === "string" && el !== "placeholder" && el !== "customObject") {
      out.scenes.push({ id: node["@id"] as string, element: el, initial: false }); // a top-level object without a custom class (a plain view, a gesture recognizer)
    }
    if (el === "segue" && me && typeof node["@destination"] === "string") {
      const sg: IbSegue = { source: me, destination: node["@destination"] as string, kind: String(node["@kind"] ?? "custom") };
      if (node["@identifier"]) sg.identifier = String(node["@identifier"]);
      if (node["@relationship"]) sg.relationship = String(node["@relationship"]);
      if (node["@unwindAction"]) sg.unwindAction = String(node["@unwindAction"]);
      out.segues.push(sg);
    }
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("@") || !Array.isArray(v)) continue;
      for (const child of v) if (child && typeof child === "object") walk(child as X, k, me, depth + 1, nextHolder);
    }
  };
  walk(top, "document", undefined, 0, undefined);
  return out;
}
