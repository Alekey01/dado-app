#!/usr/bin/env python3
"""Íconos de la PWA: un dado negro con el cinco sobre papel, como la pantalla.

Sin dependencias (PNG con zlib). Escribe icono.svg, icono-192.png e icono-512.png en la raíz del repo.
El dado ocupa el 56 % del lado: queda dentro de la zona segura de los íconos «maskable».
"""
import os
import struct
import zlib

PAPEL = (0xF2, 0xEF, 0xE6)
TINTA = (0x14, 0x14, 0x14)
LADO = 0.56      # el dado, fracción del ícono
RADIO = 0.12     # esquinas, fracción del dado
PUNTO = 0.105    # radio de cada punto, fracción del dado
SEP = 0.27       # puntos a esta distancia del centro, fracción del dado
SUPER = 4        # submuestreo para suavizar bordes

APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


def puntos():
    return [(0, 0), (-SEP, -SEP), (SEP, -SEP), (-SEP, SEP), (SEP, SEP)]


def tinta_en(x, y):
    """x, y en coordenadas del dado (-0.5..0.5): True si es tinta negra."""
    if abs(x) > 0.5 or abs(y) > 0.5:
        return False
    cx, cy = max(abs(x) - (0.5 - RADIO), 0), max(abs(y) - (0.5 - RADIO), 0)
    if cx * cx + cy * cy > RADIO * RADIO:
        return False
    for px, py in puntos():
        if (x - px) ** 2 + (y - py) ** 2 <= PUNTO * PUNTO:
            return False
    return True


def png(n, ruta):
    filas = []
    for j in range(n):
        fila = bytearray([0])
        for i in range(n):
            t = 0
            for sj in range(SUPER):
                for si in range(SUPER):
                    u = (i + (si + 0.5) / SUPER) / n - 0.5
                    v = (j + (sj + 0.5) / SUPER) / n - 0.5
                    t += tinta_en(u / LADO, v / LADO)
            a = t / (SUPER * SUPER)
            fila += bytes(round(p + (k - p) * a) for p, k in zip(PAPEL, TINTA))
        filas.append(bytes(fila))

    def trozo(tipo, datos):
        c = tipo + datos
        return struct.pack(">I", len(datos)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    with open(ruta, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(trozo(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0)))
        f.write(trozo(b"IDAT", zlib.compress(b"".join(filas), 9)))
        f.write(trozo(b"IEND", b""))


def svg(ruta):
    lado = 100 * LADO
    o = (100 - lado) / 2
    hex_ = lambda c: "#%02x%02x%02x" % c
    circ = "".join(
        f'<circle cx="{50 + px * lado:.2f}" cy="{50 + py * lado:.2f}" r="{PUNTO * lado:.2f}" fill="{hex_(PAPEL)}"/>'
        for px, py in puntos()
    )
    with open(ruta, "w") as f:
        f.write(
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
            f'<rect width="100" height="100" rx="22" fill="{hex_(PAPEL)}"/>'
            f'<rect x="{o:.2f}" y="{o:.2f}" width="{lado:.2f}" height="{lado:.2f}" '
            f'rx="{RADIO * lado:.2f}" fill="{hex_(TINTA)}"/>{circ}</svg>\n'
        )


if __name__ == "__main__":
    svg(os.path.join(APP, "icono.svg"))
    for n in (192, 512):
        png(n, os.path.join(APP, f"icono-{n}.png"))
    print("icono.svg, icono-192.png, icono-512.png")
