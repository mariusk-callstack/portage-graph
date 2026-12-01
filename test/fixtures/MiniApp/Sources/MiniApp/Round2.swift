import SwiftUI
import UIKit

// back navigation, navigation wrappers, metatype pools, recursive drill-downs
final class ReaderController: UIViewController {
    func close() { dismiss(animated: true) }
}

final class LibraryController: UIViewController {
    func open() { present(ReaderController(), animated: true) }
    func showHelp() { presentInNav(HelpController()) }
    private func presentInNav(_ controller: UIViewController) {
        present(UINavigationController(rootViewController: controller), animated: true)
    }
}

final class HelpController: UIViewController {}

struct DemoDef {
    let title: String
    let controllerClass: UIViewController.Type
}

final class DemoListController: UIViewController {
    let defs = [DemoDef(title: "a", controllerClass: ChartAController.self), DemoDef(title: "b", controllerClass: ChartBController.self)]
    func pick(_ i: Int) {
        let vc = defs[i].controllerClass.init()
        navigationController?.pushViewController(vc, animated: true)
    }
}

final class ChartAController: UIViewController {}
final class ChartBController: UIViewController {}

final class FolderController: UIViewController {
    func openSub() { navigationController?.pushViewController(FolderController(), animated: true) }
}

struct EditorSheet: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View { Button("Done") { dismiss() } }
}

struct EditorHost: View {
    @State private var editing = false
    var body: some View { Text("Edit").sheet(isPresented: $editing) { EditorSheet() } }
}

// delegate wiring
protocol PickerDelegate: AnyObject { func picked() }

final class PickerController: UIViewController {
    weak var delegate: PickerDelegate?
}

final class FormController: UIViewController, PickerDelegate, UITableViewDataSource {
    let tableView = UITableView()
    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.dataSource = self
    }
    func pick() {
        let p = PickerController()
        p.delegate = self
        present(p, animated: true)
    }
    func picked() {}
    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { 0 }
    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell { UITableViewCell() }
}

// a view made its own delegate: the class declaring the property calls it back
final class SearchField: UITextField, UITextFieldDelegate {
    override init(frame: CGRect) {
        super.init(frame: frame)
        self.delegate = self
    }
    required init?(coder: NSCoder) { nil }
}

// I/O facilities
final class SettingsStore {
    func save(_ v: Bool) { UserDefaults.standard.set(v, forKey: "k") }
    func load() -> Bool { UserDefaults.standard.bool(forKey: "k") }
    func fetch() { URLSession.shared.dataTask(with: URL(string: "https://example.com")!).resume() }
}
