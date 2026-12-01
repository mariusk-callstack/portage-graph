import SwiftUI

// Two files each declare a private type of the same name: each file's code means its own.
struct PrivateHostA: View {
  @State private var shown = false
  var body: some View { Text("a").sheet(isPresented: $shown) { DetailPane() } }
}
private struct DetailPane: View { var body: some View { Text("pane a") } }
