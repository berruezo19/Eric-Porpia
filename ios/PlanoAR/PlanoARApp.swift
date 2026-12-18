import SwiftUI

/// App nativa: muestra PlanoAR (la web) y añade el escáner LiDAR de Apple (RoomPlan).
@main
struct PlanoARApp: App {
    var body: some Scene {
        WindowGroup {
            WebContainer()
                .ignoresSafeArea()
        }
    }
}

struct WebContainer: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebViewController { WebViewController() }
    func updateUIViewController(_ uiViewController: WebViewController, context: Context) {}
}
