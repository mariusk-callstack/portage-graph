# Role-truth sample for held-out apps: the research's stratified sampler (research/ios-ontology/truth/roles.py), with a
# new seed, so the sample is fresh. Excerpts carry no library output; labels are made blind to the graph.
#   python3 -I eval/truth/tools/roles_sample.py <app> <root> [n]  -> eval/truth/roles-heldout/<app>.sample.json
import os, sys, json, re, random, collections
HERE = os.path.dirname(os.path.abspath(__file__)); TRUTH = os.path.dirname(HERE); OUT = os.path.join(TRUTH, "roles-heldout")
ROLES = {
    "ui.screen": "A full destination the user navigates to: one place in the app's navigation. A view controller or SwiftUI view that the app puts in front of the user as a destination of its own: pushed, presented (sheet, full-screen cover, popover), shown as the root of a window, tab, split column or app extension, or one page of a flow. A view controller that only hosts a SwiftUI screen still counts. Not a screen: containers that only own destinations, abstract base classes, children embedded in part of another screen, rows/cells/cards/buttons, bars, overlays, alerts/menus/toasts, previews, tests, modifiers and styles, coordinators, models.",
    "ui.screen.modal": "A screen shown in a separate presentation context: a sheet, full-screen cover, modal or popover destination (choose this instead of ui.screen when the excerpt shows it is presented modally).",
    "ui.component": "A reusable piece of UI that is not a destination: a custom view, cell, row, card, button, bar, overlay, a SwiftUI view used inside screens, a view modifier or style.",
    "ui.navigation": "A navigator: a UI container that owns destinations and decides how they relate (a navigation, tab or split controller subclass, a SwiftUI root that only hosts a NavigationStack/TabView of destinations). Never a screen.",
    "ui.dialog": "An alert, confirmation dialog, action sheet, menu or toast: a window that is not a screen.",
    "ui.preview": "A design-time preview (PreviewProvider and similar); never shipped.",
    "navigation.coordinator": "A non-UI object that decides navigation: it creates, pushes or presents view controllers or views (a Coordinator, Router, Flow controller, Navigator).",
    "state.holder.view-model": "A state holder scoped to one screen or navigation entry: a view model or presenter that owns and exposes the state one screen reads and writes.",
    "state.holder.store": "An app-wide (or feature-wide) store of state, usually from a state library: a Redux-style store, a reducer-based store, an app state container.",
    "state.holder": "Owns and exposes state the UI reads and writes, but is neither a screen's view model nor an app-wide store.",
    "service": "Business logic that is none of the more specific roles: a manager, controller object or helper that performs app work.",
    "service.use-case": "A use case or interactor: one business operation.",
    "data.repository": "Mediates between data sources and the rest of the app (fetches from network/database/cache and hands domain data to the app).",
    "data.source.api": "Talks to the outside world over the network: a network API client.",
    "data.source.database": "A database or its connection, or a data-access object querying one table.",
    "data.source.key-value": "Key-value storage: a wrapper around UserDefaults, Keychain or similar.",
    "data.source.file": "File-system storage: a cache or store that reads and writes files.",
    "data.model.dto": "A data shape that crosses a boundary: a request or response body, an API payload.",
    "data.model.entity": "A persisted data shape: a database row, Core Data / SwiftData model, GRDB record.",
    "data.model.error": "An error type of the app's domain.",
    "data.model": "Any other data shape: a domain model or value type carrying data (not persisted, not an API payload).",
    "di.container": "A container or service locator that holds built dependencies.",
    "test": "Test code: a test case, test suite or test helper.",
    "test.mock": "A mock, stub or fake used by tests.",
    "none": "None of the above: a utility, extension holder, formatter, constants namespace, protocol-witness helper, generic algorithm, or anything else.",
}
TEST_PATH = re.compile(r"(^|/)([^/]*Tests?|[^/]*UITests|TestSupport|TestHelpers?|Mocks?|Fixtures|Snapshots?)(/|$)|Tests?\.swift$|Mocks?\.swift$", re.I)
PATTERNS = [
    ("viewmodel", r"(ViewModel|VM|Presenter)$"), ("store", r"(Store|AppState|State)$"), ("coordinator", r"(Coordinator|Router|Flow|Navigator)$"),
    ("repository", r"(Repository|Repo)$"), ("service", r"(Service|Manager|Client|Provider|API|Api|Controller(?<!ViewController))$"),
    ("model", r"(Model|DTO|Dto|Response|Request|Entity|Record|Envelope|Payload|Item)$"), ("usecase", r"(UseCase|Interactor)$"),
    ("di", r"(Container|Assembly|Dependencies|Environment|Locator|Resolver)$"),
]

def excerpt(root, t, max_lines=70):
    try: lines = open(os.path.join(root, t["file"]), encoding="utf8", errors="ignore").read().split("\n")
    except Exception: return ""
    a = max(0, t["line"] - 1 - 3); b = min(len(lines), max(t["endLine"], t["line"]), t["line"] - 1 + max_lines)
    body = [l[:160] for l in lines[a:b]]
    more = max(t["endLine"], t["line"]) - (t["line"] - 1 + max_lines)
    imports = [l.strip() for l in lines[:60] if l.strip().startswith(("import ", "@testable import"))][:12]
    s = "\n".join(imports) + ("\n...\n" if imports else "") + "\n".join(body)
    if more > 0: s += f"\n... ({more} more lines in this declaration)"
    return s

def sample(app, root, n):
    truth = json.load(open(os.path.join(TRUTH, f"{app}.json")))
    rng = random.Random("portage-graph-heldout-roles-" + app)  # a new seed: not the research sample
    types = [t for t in truth["types"] if t["kind"] != "protocol"]
    prod = [t for t in types if not TEST_PATH.search(t["file"])]
    test = [t for t in types if TEST_PATH.search(t["file"])]
    chosen, seen = [], set()
    def take(pool, k, stratum):
        pool = [t for t in pool if (t["file"], t["q"]) not in seen]
        rng.shuffle(pool)
        for t in pool[:k]:
            seen.add((t["file"], t["q"])); chosen.append(dict(t, stratum=stratum))
    scale = n / 40
    take([t for t in prod if "ios.uikit.view-controller" in t["concepts"]], round(6 * scale), "view-controller")
    take([t for t in prod if "ui.swiftui" in t["concepts"]], round(6 * scale), "swiftui-view")
    take([t for t in prod if "ios.uikit.view" in t["concepts"] or "ios.texture.node" in t["concepts"]], round(3 * scale), "uikit-view")
    for name, rx in PATTERNS:
        take([t for t in prod if re.search(rx, t["q"].split(".")[-1])], round(2 * scale) if name in ("usecase", "di", "repository") else round(3 * scale), "name:" + name)
    take([t for t in test if re.search(r"(Mock|Fake|Stub|Spy)", t["q"])], max(1, round(1 * scale)), "test-mock-name")
    take(test, max(1, round(1 * scale)), "test-random")
    take(prod, max(0, n - len(chosen)), "random")
    for t in chosen: t["excerpt"] = excerpt(root, t)
    os.makedirs(OUT, exist_ok=True)
    out = {"app": app, "root": root, "commit": truth.get("commit"), "n": len(chosen), "strata": collections.Counter(t["stratum"] for t in chosen),
           "items": [{k: t[k] for k in ("q", "file", "line", "endLine", "kind", "stratum", "excerpt")} for t in chosen]}
    json.dump(out, open(os.path.join(OUT, f"{app}.sample.json"), "w"), indent=1)
    print(app, len(chosen), dict(out["strata"]))


if __name__ == "__main__":
    sample(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 40)
