# Dado · app del celular

PWA para elegir el modo de juego del [dado e-paper del nRF54L15 TAG](https://github.com/Alekey01/epaper-dado-nrf54l15)
por Bluetooth. El dado muestra el ícono del modo (los mismos de la app) a la izquierda de la figura.

| Modo | En la app | Qué hace |
|---|---|---|
| Normal | Dado normal | El número sale directo |
| Alocado | Tiros engañosos | Las bolitas van más rápido y el número cambia una vez cada 1 a 3 tiros (a veces con dos números falsos) |
| Canicas | Inclínalo y los puntos ruedan | Al inclinarlo, los puntos del número ruedan y chocan como canicas; al dejarlo plano regresan a formar el número |

El dado guarda el modo y vale desde el siguiente tiro.

**https://alekey01.github.io/dado-app/**

- **Android:** abrirla en Chrome y tocar «Conectar al dado». Menú de Chrome → «Instalar app» para dejarla como ícono.
- **iPhone:** Safari no tiene Web Bluetooth; abrir la misma dirección en el navegador **Bluefy** (App Store).

## Cómo habla con el dado

El dado anuncia como «nrf_tag_dado» (antes de la 1.1.1, «Dado»). Servicio `c93e0001-d7b1-4ab6-9b5c-623fa53b3381`, característica
`c93e0002-d7b1-4ab6-9b5c-623fa53b3381`: 1 byte (1 normal, 2 alocado, 3 canicas), lectura y
escritura sin emparejar. Firmware: `src/ble.c` del repo del dado.

Característica `c93e0003-d7b1-4ab6-9b5c-623fa53b3381` (firmware 1.1.6+), «Probar» en el engrane:
1 byte de bits, 1 robo y 2 amago en el siguiente tiro, 4 castigo ya, 8 «Mano de dios» ya (1.1.24+). El dado borra cada bit al
cumplirlo y avisa por notificación; escribir 0 cancela.

Característica `c93e0004-d7b1-4ab6-9b5c-623fa53b3381` (firmware 1.1.14+): la pila, 2 bytes con los
milivoltios (little endian), lectura y notificación cada vez que el dado la mide (cada 30 s en
reposo). La app la muestra en por ciento con la tabla de una CR2032 (la misma del firmware) y avisa
por debajo del 20 %. El dado también tiene el servicio de batería estándar (0x180F).

## Archivos

- `index.html`, `estilo.css`, `app.js`: la app (sin dependencias ni compilación).
- `sw.js`: la guarda para usarla sin internet. **Subir `VERSION` al cambiar cualquier archivo.**
- `manifest.webmanifest`, `icono*`: instalación; los íconos salen de `tools/gen_iconos.py`.

GitHub Pages la publica desde `main` (raíz).

## Probar en local

Web Bluetooth solo funciona en https o en localhost:

```sh
python3 -m http.server 8000
```

- **Computadora** (Chrome o Edge): `http://localhost:8000`.
- **Android**: depuración por USB y, en Chrome de la computadora, `chrome://inspect/#devices` →
  *Port forwarding* `8000` → `localhost:8000`; luego `http://localhost:8000` en el celular.
- **iPhone**: Bluefy necesita https; usa la versión publicada.

Para ver los cambios al recargar: DevTools → Application → Service workers → *Update on reload*.
Antes de publicar, subir `VERSION` en `sw.js`.
