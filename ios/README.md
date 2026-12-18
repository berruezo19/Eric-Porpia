# PlanoAR para iPhone (LiDAR)

App nativa que abre PlanoAR y añade el escáner **LiDAR** de Apple (RoomPlan): recorres la habitación con el
móvil y detecta sola paredes, puertas y ventanas. Al pulsar **Añadir al plano**, la habitación aparece en tu
proyecto de PlanoAR, lista para editar y exportar.

Requisitos: iPhone **Pro / Pro Max** (12 Pro o posterior) con iOS 17+, un Mac con **Xcode 16** o posterior.

## Instalarla en tu iPhone

1. En el Mac, descarga el repositorio (botón verde **Code → Download ZIP** en GitHub, o `git clone`).
2. Abre `ios/PlanoAR.xcodeproj` con Xcode.
3. Pulsa en el proyecto **PlanoAR** (barra izquierda) → pestaña **Signing & Capabilities**:
   - **Team**: elige tu Apple ID (si no aparece: *Add an Account…* e inicia sesión).
   - **Bundle Identifier**: cámbialo por algo tuyo, p. ej. `com.tunombre.planoar`.
4. Conecta el iPhone por cable, desbloquéalo y pulsa **Confiar**.
5. En el iPhone activa **Ajustes › Privacidad y seguridad › Modo de desarrollador** (se reinicia).
6. En Xcode, arriba, elige tu iPhone como destino y pulsa **▶ (Run)**.
7. La primera vez: en el iPhone ve a **Ajustes › General › VPN y gestión de dispositivos**, toca tu Apple ID y **Confiar**.

Con un Apple ID gratuito la app caduca a los **7 días** (vuelve a pulsar ▶ en Xcode para renovarla).
Con la cuenta de desarrollador de Apple (99 $/año) dura un año y se puede distribuir por TestFlight.

## Cómo funciona

- `WebViewController.swift`: carga https://berruezo19.github.io/Eric-Porpia/ y hace de puente con la web.
- `ScanViewController.swift`: pantalla de escaneo de RoomPlan.
- `PlanExporter.swift`: convierte el modelo 3D en plano 2D (contorno, altura, puertas y ventanas).

Como la app carga la web, cualquier mejora que se suba a la web aparece en la app sin reinstalar.
