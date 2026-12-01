import SwiftUI

struct PrivateHostB: View {
  @State private var shown = false
  var body: some View { Text("b").sheet(isPresented: $shown) { DetailPane() } }
}
private struct DetailPane: View { var body: some View { Text("pane b") } }
