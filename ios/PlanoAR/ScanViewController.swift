import UIKit
import RoomPlan

/// Pantalla de escaneo con LiDAR usando la vista de Apple (RoomCaptureView),
/// la misma tecnología que usan las apps profesionales de planos.
final class ScanViewController: UIViewController, RoomCaptureViewDelegate {
    var onFinish: ((String) -> Void)?

    private var captureView: RoomCaptureView!
    private let sessionConfig = RoomCaptureSession.Configuration()
    private var result: CapturedRoom?
    private var isScanning = false

    private let cancelButton = UIButton(type: .system)
    private let doneButton = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black

        captureView = RoomCaptureView(frame: view.bounds)
        captureView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        captureView.delegate = self
        view.addSubview(captureView)

        style(cancelButton, title: "Cancelar", filled: false)
        cancelButton.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)
        style(doneButton, title: "Terminar", filled: true)
        doneButton.addTarget(self, action: #selector(doneTapped), for: .touchUpInside)

        let bar = UIStackView(arrangedSubviews: [cancelButton, UIView(), doneButton])
        bar.axis = .horizontal
        bar.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            bar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !isScanning && result == nil {
            captureView.captureSession.run(configuration: sessionConfig)
            isScanning = true
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isScanning {
            captureView.captureSession.stop()
            isScanning = false
        }
    }

    private func style(_ button: UIButton, title: String, filled: Bool) {
        var c = filled ? UIButton.Configuration.filled() : UIButton.Configuration.gray()
        c.title = title
        c.cornerStyle = .capsule
        c.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 18, bottom: 10, trailing: 18)
        button.configuration = c
    }

    @objc private func cancelTapped() {
        dismiss(animated: true)
    }

    @objc private func doneTapped() {
        if let room = result {
            let json = PlanExporter.json(for: room)
            let finish = onFinish
            dismiss(animated: true) { finish?(json) }
        } else if isScanning {
            captureView.captureSession.stop()
            isScanning = false
            doneButton.configuration?.title = "Procesando…"
            doneButton.isEnabled = false
        }
    }

    // MARK: - RoomCaptureViewDelegate

    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        true
    }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        DispatchQueue.main.async {
            if let error = error {
                let a = UIAlertController(title: "Error al procesar el escaneo",
                                          message: error.localizedDescription, preferredStyle: .alert)
                a.addAction(UIAlertAction(title: "OK", style: .default))
                self.present(a, animated: true)
            }
            self.result = processedResult
            self.doneButton.configuration?.title = "Añadir al plano"
            self.doneButton.isEnabled = true
        }
    }
}
