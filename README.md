# Dado · app del celular

PWA para elegir el modo de juego del [dado e-paper del nRF54L15 TAG](https://github.com/Alekey01/epaper-dado-nrf54l15)
por Bluetooth. El modo decide qué tan seguido el dado te engaña: forma un número y al final lo
cambia por el resultado.

| Modo | Amagos |
|---|---|
| Tranquilo | Nunca: el número sale directo |
| Normal | Uno cada 5 a 8 tiros |
| Alocado | Uno cada 1 a 3 tiros (a veces con dos números falsos) |

El dado guarda el modo y vale desde el siguiente tiro.

**https://alekey01.github.io/dado-app/**

- **Android:** abrirla en Chrome y tocar «Conectar al dado». Menú de Chrome → «Instalar app» para dejarla como ícono.
- **iPhone:** Safari no tiene Web Bluetooth; abrir la misma dirección en el navegador **Bluefy** (App Store).

## Cómo habla con el dado

El dado anuncia como «Dado». Servicio `c93e0001-d7b1-4ab6-9b5c-623fa53b3381`, característica
`c93e0002-d7b1-4ab6-9b5c-623fa53b3381`: 1 byte (0 tranquilo, 1 normal, 2 alocado), lectura y
escritura sin emparejar. Firmware: `src/ble.c` del repo del dado.

## Archivos

- `index.html`, `estilo.css`, `app.js`: la app (sin dependencias ni compilación).
- `sw.js`: la guarda para usarla sin internet. **Subir `VERSION` al cambiar cualquier archivo.**
- `manifest.webmanifest`, `icono*`: instalación; los íconos salen de `tools/gen_iconos.py`.

GitHub Pages la publica desde `main` (raíz).
