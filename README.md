# PlanoAR

App web (PWA) para hacer planos de viviendas con el móvil, al estilo de magicplan.

- **Escanear**: usa la cámara + realidad aumentada (WebXR/ARCore) para marcar las esquinas de cada habitación en el suelo. Funciona en **Chrome para Android** abriendo la app por **https**.
- **Escanear en iPhone** (o móviles sin ARCore): cámara + sensores de inclinación. Apuntas a cada esquina del suelo (🧲 se imanta sola a la esquina) y puedes cambiar de sitio con 🚶 Moverme apuntando a esquinas ya marcadas y la app calcula su posición con la altura del móvil y el ángulo de inclinación. La altura del móvil la mide la propia app con el acelerómetro (📏 Medir altura: lo levantas desde el suelo), y se puede afinar todo con una pared medida (📐 Corregir toda la habitación).
- **App de iPhone con LiDAR** (carpeta `ios/`): escaneo automático con RoomPlan de Apple. Ver `ios/README.md`.
- **Dibujar / Rectángulo**: crea habitaciones a mano o introduciendo medidas (útil en iPhone, donde Safari aún no admite WebXR).
- Editar paredes (longitud, dividir), mover esquinas y habitaciones (con imán entre ellas), puertas y ventanas.
- Resumen de superficies de suelo, paredes y volumen.
- Exportar PNG, SVG, PDF (imprimir) y JSON. Los proyectos se guardan en el propio móvil.

Para probarla en local: `python3 -m http.server` en esta carpeta y abrir `http://localhost:8000`.
Para usar la cámara desde el móvil hay que publicarla en un sitio con https (p. ej. GitHub Pages).
