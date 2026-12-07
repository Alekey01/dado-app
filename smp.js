// Cliente SMP (MCUmgr) por Web Bluetooth: actualiza el firmware del dado.
// El dado tiene MCUboot: la imagen nueva se sube al segundo espacio, se marca «a prueba»,
// el dado se reinicia, MCUboot la intercambia y el dado la confirma al arrancar bien
// (si no arranca, MCUboot regresa a la anterior).
//
// Trama SMP: 8 bytes de encabezado (op, flags, largo, grupo, secuencia, id) + mapa CBOR.
'use strict';

const SMP = {
  SERVICIO: '8d53dc1d-1db7-4cd3-868b-8a527460aa84',
  CARACTERISTICA: 'da2e7828-fbce-4e01-ae9e-261174997c48',
};

// ---- CBOR mínimo: lo que usan las tramas de MCUmgr ----

const Cbor = (() => {
  function cabeza(mayor, n, out) {
    if (n < 24) out.push((mayor << 5) | n);
    else if (n < 0x100) out.push((mayor << 5) | 24, n);
    else if (n < 0x10000) out.push((mayor << 5) | 25, n >> 8, n & 0xff);
    else out.push((mayor << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
  }

  function codificar(v, out = []) {
    if (v === false) out.push(0xf4);
    else if (v === true) out.push(0xf5);
    else if (v === null) out.push(0xf6);
    else if (typeof v === 'number') {
      if (!Number.isInteger(v)) throw new Error('CBOR: solo enteros');
      if (v >= 0) cabeza(0, v, out);
      else cabeza(1, -1 - v, out);
    } else if (typeof v === 'string') {
      const b = new TextEncoder().encode(v);
      cabeza(3, b.length, out);
      for (const x of b) out.push(x);
    } else if (v instanceof Uint8Array) {
      cabeza(2, v.length, out);
      for (const x of v) out.push(x);
    } else if (Array.isArray(v)) {
      cabeza(4, v.length, out);
      for (const x of v) codificar(x, out);
    } else if (typeof v === 'object') {
      const ks = Object.keys(v);
      cabeza(5, ks.length, out);
      for (const k of ks) {
        codificar(k, out);
        codificar(v[k], out);
      }
    } else throw new Error(`CBOR: tipo ${typeof v}`);
    return out;
  }

  function decodificar(bytes) {
    let i = 0;
    function largo(info) {
      if (info < 24) return info;
      if (info === 24) return bytes[i++];
      if (info === 25) { const n = (bytes[i] << 8) | bytes[i + 1]; i += 2; return n; }
      if (info === 26) {
        const n = ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3];
        i += 4;
        return n;
      }
      if (info === 27) {
        let n = 0;
        for (let k = 0; k < 8; k++) n = n * 256 + bytes[i++];
        return n;
      }
      if (info === 31) return -1; // indefinido
      throw new Error('CBOR: largo inválido');
    }
    function uno() {
      const b = bytes[i++];
      const mayor = b >> 5, info = b & 0x1f;
      if (mayor === 7) {
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22 || info === 23) return null;
        throw new Error('CBOR: simple no soportado');
      }
      const n = largo(info);
      switch (mayor) {
        case 0: return n;
        case 1: return -1 - n;
        case 2: { const r = bytes.slice(i, i + n); i += n; return r; }
        case 3: { const r = new TextDecoder().decode(bytes.slice(i, i + n)); i += n; return r; }
        case 4: {
          const r = [];
          if (n < 0) { while (bytes[i] !== 0xff) r.push(uno()); i++; } else for (let k = 0; k < n; k++) r.push(uno());
          return r;
        }
        case 5: {
          const r = {};
          if (n < 0) { while (bytes[i] !== 0xff) { const k = uno(); r[k] = uno(); } i++; } else for (let k = 0; k < n; k++) { const c = uno(); r[c] = uno(); }
          return r;
        }
        case 6: return uno(); // etiqueta: se ignora
        default: throw new Error('CBOR: tipo mayor inválido');
      }
    }
    const v = uno();
    return v;
  }

  return { codificar, decodificar };
})();

// ---- Tramas y transporte ----

const OP = { LEER: 0, ESCRIBIR: 2 };
const GRUPO = { OS: 0, IMAGEN: 1 };
const ID = { OS_REINICIAR: 5, OS_PARAMETROS: 6, IMG_ESTADO: 0, IMG_SUBIR: 1 };
// Lo que mide cada escritura por Bluetooth: cabe en la MTU de iPhone (185) y Android (247).
// El dado vuelve a juntar los pedazos de una trama (reensamblado de MCUmgr).
const PEDAZO = 180;

function trama(op, grupo, id, seq, mapa) {
  const cuerpo = Cbor.codificar(mapa);
  const t = new Uint8Array(8 + cuerpo.length);
  t[0] = op & 7; // versión 0 de SMP: los errores llegan como «rc»
  t[1] = 0;
  t[2] = cuerpo.length >> 8;
  t[3] = cuerpo.length & 0xff;
  t[4] = grupo >> 8;
  t[5] = grupo & 0xff;
  t[6] = seq;
  t[7] = id;
  t.set(cuerpo, 8);
  return t;
}

class ClienteSmp {
  constructor(caracteristica) {
    this.c = caracteristica;
    this.seq = 0;
    this.buffer = new Uint8Array(0);
    this.esperando = null;
    this.alNotificar = (e) => this.recibir(new Uint8Array(e.target.value.buffer.slice(
      e.target.value.byteOffset, e.target.value.byteOffset + e.target.value.byteLength)));
  }

  async iniciar() {
    this.c.addEventListener('characteristicvaluechanged', this.alNotificar);
    await this.c.startNotifications();
  }

  detener() {
    this.c.removeEventListener('characteristicvaluechanged', this.alNotificar);
    if (this.esperando) this.esperando.mal(new Error('Se perdió la conexión'));
    this.esperando = null;
  }

  recibir(bytes) {
    const junto = new Uint8Array(this.buffer.length + bytes.length);
    junto.set(this.buffer);
    junto.set(bytes, this.buffer.length);
    this.buffer = junto;
    while (this.buffer.length >= 8) {
      const largo = (this.buffer[2] << 8) | this.buffer[3];
      if (this.buffer.length < 8 + largo) return; // falta el resto de la trama
      const t = this.buffer.slice(0, 8 + largo);
      this.buffer = this.buffer.slice(8 + largo);
      const seq = t[6];
      if (this.esperando && this.esperando.seq === seq) {
        const e = this.esperando;
        this.esperando = null;
        clearTimeout(e.reloj);
        try {
          e.bien(largo ? Cbor.decodificar(t.slice(8)) : {});
        } catch (err) {
          e.mal(err);
        }
      }
    }
  }

  async pedir(op, grupo, id, mapa = {}, espera = 5000) {
    const seq = this.seq = (this.seq + 1) & 0xff;
    const t = trama(op, grupo, id, seq, mapa);
    const respuesta = new Promise((bien, mal) => {
      const reloj = setTimeout(() => {
        if (this.esperando && this.esperando.seq === seq) this.esperando = null;
        mal(new Error('El dado no respondió'));
      }, espera);
      this.esperando = { seq, bien, mal, reloj };
    });
    for (let k = 0; k < t.length; k += PEDAZO) {
      const p = t.slice(k, k + PEDAZO);
      if (this.c.writeValueWithoutResponse) await this.c.writeValueWithoutResponse(p);
      else await this.c.writeValue(p);
    }
    const r = await respuesta;
    if (r && typeof r.rc === 'number' && r.rc !== 0) {
      throw new Error(`El dado respondió con error ${r.rc}`);
    }
    return r;
  }

  // ---- Comandos ----

  async imagenes() {
    const r = await this.pedir(OP.LEER, GRUPO.IMAGEN, ID.IMG_ESTADO);
    return r.images || [];
  }

  async parametros() {
    try {
      return await this.pedir(OP.LEER, GRUPO.OS, ID.OS_PARAMETROS);
    } catch {
      return null;
    }
  }

  // Sube la imagen al segundo espacio; progreso(0..1).
  async subir(imagen, progreso) {
    const p = await this.parametros();
    // Lo que cabe de datos en una trama: el búfer del dado menos encabezado y CBOR.
    const porTrama = Math.max(128, Math.min(2048, ((p && p.buf_size) || 384) - 96));
    let off = 0;
    while (off < imagen.length) {
      const datos = imagen.slice(off, off + porTrama);
      const mapa = off === 0 ? { image: 0, len: imagen.length, off, data: datos } : { off, data: datos };
      let r, intentos = 0;
      for (;;) {
        try {
          r = await this.pedir(OP.ESCRIBIR, GRUPO.IMAGEN, ID.IMG_SUBIR, mapa, 10000);
          break;
        } catch (e) {
          if (++intentos >= 3 || /conexión/.test(e.message)) throw e;
        }
      }
      off = typeof r.off === 'number' ? r.off : off + datos.length;
      progreso(Math.min(1, off / imagen.length));
    }
  }

  // Marca la imagen subida para probarla al reiniciar (el dado la confirma al arrancar bien).
  async probar(hash) {
    return this.pedir(OP.ESCRIBIR, GRUPO.IMAGEN, ID.IMG_ESTADO, { hash, confirm: false });
  }

  async reiniciar() {
    try {
      await this.pedir(OP.ESCRIBIR, GRUPO.OS, ID.OS_REINICIAR, {}, 3000);
    } catch {
      // Puede reiniciarse antes de alcanzar a responder.
    }
  }
}

// «1.2.3» o «1.2.3.4» → comparable; negativo si a < b.
function compararVersion(a, b) {
  const pa = String(a).split(/[.+]/).map(Number), pb = String(b).split(/[.+]/).map(Number);
  for (let k = 0; k < 4; k++) {
    const d = (pa[k] || 0) - (pb[k] || 0);
    if (d) return d;
  }
  return 0;
}

if (typeof module !== 'undefined') module.exports = { SMP, Cbor, trama, ClienteSmp, compararVersion };
