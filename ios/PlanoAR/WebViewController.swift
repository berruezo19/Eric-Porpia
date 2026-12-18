import UIKit
import WebKit
import RoomPlan

/// Carga la web de PlanoAR y hace de puente con el escáner LiDAR.
/// La web llama a `window.webkit.messageHandlers.planoar.postMessage({cmd: "scan"})`
/// y recibe el resultado en `window.planoarReceiveScan(datos)`.
final class WebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    static let appURL = URL(string: "https://berruezo19.github.io/Eric-Porpia/")!

    private var webView: WKWebView!
    private var downloadURL: URL?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.12, green: 0.44, blue: 0.92, alpha: 1)

        let controller = WKUserContentController()
        controller.add(self, name: "planoar")
        let lidar = RoomCaptureSession.isSupported ? "true" : "false"
        controller.addUserScript(WKUserScript(
            source: "window.planoarNative = { lidar: \(lidar), version: 1 };",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true))

        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        view.addSubview(webView)
        webView.load(URLRequest(url: Self.appURL, cachePolicy: .reloadRevalidatingCacheData))
    }

    // MARK: - Mensajes desde la web

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        if cmd == "scan" { startScan() }
    }

    private func startScan() {
        guard RoomCaptureSession.isSupported else {
            showAlert("Este iPhone no tiene LiDAR", "El escaneo automático necesita un iPhone Pro (12 Pro o posterior).")
            return
        }
        let scan = ScanViewController()
        scan.modalPresentationStyle = .fullScreen
        scan.onFinish = { [weak self] json in
            self?.webView.evaluateJavaScript("window.planoarReceiveScan && window.planoarReceiveScan(\(json));", completionHandler: nil)
        }
        present(scan, animated: true)
    }

    private func showAlert(_ title: String?, _ message: String, done: (() -> Void)? = nil) {
        let a = UIAlertController(title: title, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in done?() })
        present(a, animated: true)
    }

    // MARK: - alert() y confirm() de la web

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        showAlert(nil, message, done: completionHandler)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "Aceptar", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }

    // Cámara para el modo sin LiDAR de la web
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    // MARK: - Descargas (exportar PNG / SVG / JSON) → menú Compartir

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(navigationAction.shouldPerformDownload ? .download : .allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(suggestedFilename)
        try? FileManager.default.removeItem(at: url)
        downloadURL = url
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloadURL else { return }
        DispatchQueue.main.async {
            let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            share.popoverPresentationController?.sourceView = self.view
            self.present(share, animated: true)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        showAlert("No se pudo exportar", error.localizedDescription)
    }
}
