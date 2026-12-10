// El modo de juego del dado por Web Bluetooth (src/ble.c en el firmware) y la actualización
// de su firmware (smp.js, con la versión publicada en firmware/version.json).
// Característica «caos»: 1 byte, 1 normal, 2 alocado, 3 canicas (el 0, el antiguo «tranquilo», ya no).
// Característica «prueba» (firmware 1.1.6+): 1 byte de bits, 1 robo y 2 amago en el siguiente
// tiro, 4 castigo ya, 8 «Mano de dios» ya (1.1.24+). El dado borra cada bit al cumplirlo y lo avisa por notificación.
'use strict';

const SERVICIO = 'c93e0001-d7b1-4ab6-9b5c-623fa53b3381';
const CAOS = 'c93e0002-d7b1-4ab6-9b5c-623fa53b3381';
const PRUEBA = 'c93e0003-d7b1-4ab6-9b5c-623fa53b3381';
// La pila (firmware 1.1.14+): 2 bytes, milivoltios; se notifica cada vez que el dado la mide.
const BATERIA = 'c93e0004-d7b1-4ab6-9b5c-623fa53b3381';

// Los bits que el dado cumple al instante: no quedan pendientes.
const AL_INSTANTE = 4 | 8;
const VERSION_MANO = '1.1.24';

const $ = (s) => document.querySelector(s);
const estado = $('#estado');
const estadoTexto = $('#estado-texto');
const conectar = $('#conectar');
const conectarTexto = conectar.querySelector('span');
const nota = $('#nota');
const modos = [...document.querySelectorAll('.modo')];
const fw = {
  engrane: $('#ajustes'),
  punto: $('#ajustes-punto'),
  seccion: $('#firmware'),
  detalle: $('#fw-detalle'),
  barra: $('#fw-barra'),
  avance: $('#fw-avance'),
  boton: $('#fw-actualizar'),
};
fw.botonTexto = fw.boton.querySelector('span');
const seccionPruebas = $('#pruebas');
const pruebas = [...document.querySelectorAll('.prueba')];

let dispositivo = null;
let caracteristica = null;
let carPrueba = null;
let carBateria = null;
let pendientes = 0;
let smp = null;
let ocupado = false;
// Mientras se actualiza, la desconexión del reinicio es esperada: la atiende actualizar().
let actualizando = false;
let publicado = null;

function ponerEstado(cual, texto) {
  estado.dataset.estado = cual;
  estadoTexto.textContent = texto;
}

// Solo para avisos (errores): sin texto, no se ve.
function ponerNota(texto, error = false) {
  nota.hidden = !texto;
  nota.textContent = texto || '';
  nota.classList.toggle('error', error);
}

function marcar(nivel) {
  for (const b of modos) b.setAttribute('aria-pressed', String(Number(b.dataset.nivel) === nivel));
}

function habilitar(si) {
  for (const b of modos) b.disabled = !si;
  conectarTexto.textContent = si ? 'Desconectar' : 'Conectar al dado';
  conectar.classList.toggle('secundario', si);
}

function avisar(html) {
  $('#aviso-texto').innerHTML = html;
  $('#aviso').hidden = false;
}

// Sin Web Bluetooth: Safari en iPhone, Firefox, o la página sin https.
function revisarSoporte() {
  if (navigator.bluetooth) return true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) {
    avisar('<p><strong>Safari no puede usar Bluetooth.</strong></p>' +
      '<p>Instala el navegador <strong>Bluefy</strong> desde la App Store y abre esta misma dirección ahí.</p>');
  } else if (!window.isSecureContext) {
    avisar('<p>Abre la app desde su dirección <strong>https</strong>: sin ella el navegador no deja usar Bluetooth.</p>');
  } else {
    avisar('<p>Este navegador no puede usar Bluetooth. En Android abre la app en <strong>Chrome</strong>.</p>');
  }
  conectar.disabled = true;
  return false;
}

// Una promesa que no responde (connect() en Android puede quedarse colgado) se da por fallida.
function conTiempo(promesa, ms) {
  let reloj;
  const tarde = new Promise((_, no) => {
    reloj = setTimeout(() => no(new Error('El dado no respondió')), ms);
  });
  return Promise.race([promesa, tarde]).finally(() => clearTimeout(reloj));
}

// Conectado y con el servicio listo (no basta gatt.connected: puede quedar a medias).
function enlazado() {
  return !!(dispositivo && dispositivo.gatt.connected && caracteristica);
}

// Conecta y lee el modo; si algo falla, corta la conexión a medias para poder reintentar.
async function enlazar() {
  const d = dispositivo;
  if (!d) throw new Error('Sin dado');
  ponerEstado('buscando', 'Conectando…');
  try {
    await conTiempo(enlazarServicio(d), 10000);
    // Mientras tanto eligieron otro o desconectaron: esta conexión ya no sirve.
    if (d !== dispositivo) throw new Error('Conexión cancelada');
  } catch (e) {
    if (d === dispositivo) caracteristica = null;
    if (d.gatt.connected) d.gatt.disconnect();
    throw e;
  }
  ponerEstado('conectado', `Conectado a ${d.name || 'el dado'}`);
  ponerNota();
  await enlazarExtras();
}

let servidor = null;
let servicio = null;

async function enlazarServicio(d) {
  const sv = await d.gatt.connect();
  const sc = await sv.getPrimaryService(SERVICIO);
  const c = await sc.getCharacteristic(CAOS);
  const v = await c.readValue();
  if (d !== dispositivo) return;
  servidor = sv;
  servicio = sc;
  caracteristica = c;
  // Un dado con firmware anterior puede tener el 0 guardado: cuenta como normal.
  marcar(Math.max(v.getUint8(0), 1));
  habilitar(true);
}

// Lo opcional: actualización y pruebas. Si falla, el dado igual queda conectado.
async function enlazarExtras() {
  // El servicio de actualización (MCUmgr); un dado sin MCUboot no lo tiene.
  if (smp) smp.detener();
  smp = null;
  try {
    const s = await conTiempo(servidor.getPrimaryService(SMP.SERVICIO), 8000);
    smp = new ClienteSmp(await s.getCharacteristic(SMP.CARACTERISTICA));
    await conTiempo(smp.iniciar(), 8000);
  } catch (e) {
    smp = null;
  }
  await conTiempo(enlazarPruebas(servicio), 8000).catch(() => {});
  await conTiempo(enlazarBateria(servicio), 8000).catch(() => {});
  if (!actualizando) revisarFirmware();
}

// ---- Batería ----

// CR2032 genérica, la misma tabla que el firmware (src/bateria_tabla.c): mV para 0, 10, … 100 %.
const TABLA_PILA = [2400, 2700, 2750, 2800, 2850, 2880, 2900, 2920, 2950, 2980, 3000];
const PILA_BAJA = 20;

function porCiento(mv) {
  if (mv <= TABLA_PILA[0]) return 0;
  for (let i = 1; i < TABLA_PILA.length; i++) {
    if (mv < TABLA_PILA[i]) {
      return Math.floor((i - 1) * 10 + (mv - TABLA_PILA[i - 1]) * 10 / (TABLA_PILA[i] - TABLA_PILA[i - 1]));
    }
  }
  return 100;
}

const ICONOS_PILA = {
  llena: '<path d="M10 10v4"/><path d="M14 10v4"/><path d="M22 14v-4"/><path d="M6 10v4"/><rect x="2" y="6" width="16" height="12" rx="2"/>',
  media: '<path d="M10 14v-4"/><path d="M22 14v-4"/><path d="M6 14v-4"/><rect x="2" y="6" width="16" height="12" rx="2"/>',
  poca: '<path d="M22 14v-4"/><path d="M6 14v-4"/><rect x="2" y="6" width="16" height="12" rx="2"/>',
  aviso: '<path d="M10 16h.01"/><path d="M10 8v4"/><path d="M14 6h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2"/><path d="M22 14v-4"/><path d="M6 18H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2"/>',
};

function mostrarBateria(mv) {
  const caja = $('#bateria');
  if (!mv) {
    caja.hidden = true;
    return;
  }
  const pc = porCiento(mv);
  const baja = pc < PILA_BAJA;
  $('#bateria-icono').innerHTML = baja ? ICONOS_PILA.aviso : pc >= 70 ? ICONOS_PILA.llena :
    pc >= 40 ? ICONOS_PILA.media : ICONOS_PILA.poca;
  $('#bateria-texto').textContent = `${pc} %`;
  caja.title = `Pila: ${(mv / 1000).toFixed(2)} V`;
  caja.setAttribute('aria-label', `Batería ${pc} %, ${(mv / 1000).toFixed(2)} V`);
  caja.classList.toggle('baja', baja);
  caja.hidden = false;
  if (baja) {
    ponerNota(`Pila baja (${(mv / 1000).toFixed(2)} V): cámbiala por una CR2032 nueva. Con la pila gastada el dado puede trabarse o reiniciarse.`, true);
  }
}

function alMedirBateria(e) {
  mostrarBateria(e.target.value.getUint16(0, true));
}

// Un dado anterior a la 1.1.14 no la tiene: no se muestra.
async function enlazarBateria(servicio) {
  carBateria = null;
  mostrarBateria(0);
  try {
    const c = await servicio.getCharacteristic(BATERIA);
    c.addEventListener('characteristicvaluechanged', alMedirBateria);
    await c.startNotifications();
    mostrarBateria((await c.readValue()).getUint16(0, true));
    carBateria = c;
  } catch {
    carBateria = null;
  }
}

// ---- Probar ----

function marcarPruebas(v) {
  pendientes = v;
  for (const b of pruebas) b.setAttribute('aria-pressed', String((v & Number(b.dataset.bit)) !== 0));
}

function alCumplirPrueba(e) {
  marcarPruebas(e.target.value.getUint8(0));
}

// Un dado anterior a la 1.1.6 no tiene la característica: no se muestra la sección.
async function enlazarPruebas(servicio) {
  carPrueba = null;
  mostrarMano(null);
  marcarPruebas(0);
  try {
    const c = await servicio.getCharacteristic(PRUEBA);
    c.addEventListener('characteristicvaluechanged', alCumplirPrueba);
    await c.startNotifications();
    marcarPruebas((await c.readValue()).getUint8(0));
    carPrueba = c;
  } catch {
    carPrueba = null;
  }
  mostrarPruebas();
}

// Un dado anterior rechaza el bit de «Mano de dios»: el botón sale solo si su versión lo tiene.
function mostrarMano(version) {
  $('#prueba-mano').hidden = !version || compararVersion(version, VERSION_MANO) < 0;
}

function mostrarPruebas() {
  seccionPruebas.hidden = !carPrueba || fw.seccion.hidden;
}

// Robo y amago se prenden y apagan; el castigo sale en seguida.
async function probar(boton) {
  if (!carPrueba || ocupado) return;
  const bit = Number(boton.dataset.bit);
  const alInstante = (bit & AL_INSTANTE) !== 0;
  const v = alInstante ? pendientes | bit : pendientes ^ bit;
  try {
    await carPrueba.writeValueWithResponse(Uint8Array.of(v));
    // El castigo no queda pendiente: el dado lo saca al instante. Solo un destello.
    marcarPruebas(v & ~AL_INSTANTE);
    if (alInstante) {
      boton.classList.add('enviado');
      setTimeout(() => boton.classList.remove('enviado'), 800);
    }
    ponerNota();
  } catch (e) {
    ponerNota('No se pudo enviar la prueba. Revisa la conexión.', true);
    console.error(e);
  }
}

// ---- Firmware ----

function fwDetalle(texto, error = false) {
  fw.detalle.textContent = texto;
  fw.detalle.classList.toggle('error', error);
}

function fwAvance(f) {
  fw.barra.hidden = f === null;
  fw.avance.style.width = `${Math.round((f || 0) * 100)}%`;
}

async function versionPublicada() {
  const r = await fetch(`firmware/version.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error('Sin versión publicada');
  return r.json();
}

async function versionDelDado() {
  const imgs = await smp.imagenes();
  const activa = imgs.find((i) => i.active) || imgs.find((i) => i.slot === 0);
  return activa ? { version: activa.version, confirmada: !!activa.confirmed } : null;
}

// El panel del firmware se abre y cierra con el engrane; abierto a la fuerza al actualizar.
function abrirFirmware(si) {
  fw.seccion.hidden = !si;
  fw.engrane.setAttribute('aria-expanded', String(si));
  mostrarPruebas();
}

function ocultarFirmware() {
  abrirFirmware(false);
  fw.engrane.hidden = true;
  fw.punto.hidden = true;
}

async function revisarFirmware() {
  fw.engrane.hidden = false;
  fw.punto.hidden = true;
  fw.boton.hidden = true;
  fwAvance(null);
  if (!smp) {
    fwDetalle('Este dado se actualiza una vez por cable.');
    return;
  }
  try {
    fwDetalle('Revisando…');
    const [dado, pub] = await Promise.all([versionDelDado(), versionPublicada().catch(() => null)]);
    publicado = pub;
    const actual = dado ? dado.version : '?';
    mostrarMano(dado && dado.version);
    if (pub && dado && compararVersion(pub.version, actual) > 0) {
      fwDetalle(`Versión ${actual}`);
      fw.botonTexto.textContent = `Actualizar a ${pub.version}`;
      fw.boton.hidden = false;
      fw.punto.hidden = false;
    } else {
      fwDetalle(`Versión ${actual}`);
    }
  } catch (e) {
    console.error(e);
    fwDetalle('No se pudo leer la versión del dado', true);
  }
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

async function actualizar() {
  if (!smp || !publicado || ocupado) return;
  const pub = publicado;
  ocupado = actualizando = true;
  abrirFirmware(true);
  fw.boton.hidden = true;
  fw.punto.hidden = true;
  habilitar(false);
  conectar.disabled = true;
  try {
    fwDetalle('Descargando la versión nueva…');
    fwAvance(0);
    const r = await fetch(`firmware/${pub.archivo}`, { cache: 'no-store' });
    if (!r.ok) throw new Error('No se pudo descargar el firmware');
    const imagen = new Uint8Array(await r.arrayBuffer());
    if (pub.tamano && imagen.length !== pub.tamano) throw new Error('El archivo llegó incompleto');
    if (pub.sha256 && crypto.subtle) {
      const h = new Uint8Array(await crypto.subtle.digest('SHA-256', imagen));
      const hex = [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
      if (hex !== pub.sha256) throw new Error('El archivo descargado no coincide');
    }

    const t0 = Date.now();
    await smp.subir(imagen, (f) => {
      fwAvance(f);
      fwDetalle(`Enviando al dado… ${Math.round(f * 100)} %`);
    });
    console.log(`Subida en ${((Date.now() - t0) / 1000).toFixed(1)} s`);

    // La imagen recién subida (en el segundo espacio) a prueba en el próximo arranque.
    const imgs = await smp.imagenes();
    const nueva = imgs.find((i) => i.slot === 1);
    if (!nueva || !nueva.hash) throw new Error('El dado no tiene la imagen nueva');
    await smp.probar(nueva.hash);

    fwDetalle('Reiniciando el dado con la versión nueva…');
    fwAvance(1);
    await smp.reiniciar();
    smp.detener();
    smp = null;

    // Vuelve a conectarse: MCUboot instala la imagen y el dado arranca (unos segundos).
    await dormir(4000);
    let dado = null;
    for (const fin = Date.now() + 90000; Date.now() < fin;) {
      try {
        if (!dispositivo.gatt.connected) await enlazar();
        if (smp) dado = await versionDelDado();
        if (dado && compararVersion(dado.version, pub.version) === 0 && dado.confirmada) break;
      } catch {
        // Todavía arrancando.
      }
      await dormir(3000);
    }
    if (!dado) throw new Error('El dado no volvió a conectarse');
    if (compararVersion(dado.version, pub.version) !== 0) {
      throw new Error(`El dado sigue en la versión ${dado.version}`);
    }
    if (!dado.confirmada) throw new Error('El dado no confirmó la versión nueva');
    fwAvance(null);
    mostrarMano(dado.version);
    fwDetalle(`Versión ${dado.version}`);
  } catch (e) {
    console.error(e);
    fwAvance(null);
    fwDetalle(`No se pudo actualizar: ${e.message}. El dado sigue con su versión anterior.`, true);
    fw.boton.hidden = !smp;
    fw.punto.hidden = !smp;
  } finally {
    ocupado = actualizando = false;
    conectar.disabled = false;
    if (dispositivo && dispositivo.gatt.connected) habilitar(true);
  }
}

function limpiarConexion() {
  caracteristica = null;
  carPrueba = null;
  carBateria = null;
  mostrarBateria(0);
  marcarPruebas(0);
  mostrarPruebas();
  if (smp) smp.detener();
  smp = null;
  habilitar(false);
}

// Reconexión sola tras un corte (dado reiniciado, lejos, la app en segundo plano): reintenta
// cada pocos segundos hasta RECONEXION_MS. Cada vuelta nueva o el botón cancela la anterior.
const RECONEXION_MS = 60000;
let vuelta = 0;
let reconectando = false;

async function reconectar() {
  if (reconectando || !dispositivo || actualizando) return;
  const yo = ++vuelta;
  const d = dispositivo;
  reconectando = true;
  try {
    for (const fin = Date.now() + RECONEXION_MS; Date.now() < fin;) {
      if (yo !== vuelta || d !== dispositivo) return;
      try {
        await enlazar();
        return;
      } catch (e) {
        if (yo !== vuelta || d !== dispositivo) return;
        ponerEstado('buscando', 'Se perdió la conexión, reintentando…');
        await dormir(2500);
      }
    }
    if (yo === vuelta) {
      ponerEstado('error', 'Sin conexión con el dado');
      ponerNota('Toca «Conectar al dado» para buscarlo de nuevo.');
    }
  } finally {
    if (yo === vuelta) reconectando = false;
  }
}

function cancelarReconexion() {
  vuelta++;
  reconectando = false;
}

function alDesconectarse() {
  limpiarConexion();
  if (!dispositivo || actualizando) return;
  ponerEstado('buscando', 'Se perdió la conexión, reintentando…');
  reconectar();
}

function desconectar() {
  cancelarReconexion();
  const d = dispositivo;
  dispositivo = null;
  limpiarConexion();
  if (d) {
    d.removeEventListener('gattserverdisconnected', alDesconectarse);
    if (d.gatt.connected) d.gatt.disconnect();
  }
  marcar(-1);
  ocultarFirmware();
}

async function alConectar() {
  if (ocupado) return;
  if (enlazado()) {
    desconectar();
    ponerEstado('', 'Sin conectar');
    return;
  }
  // Sin conexión (o a medias, o reintentando): siempre desde la lista, que no se atora con
  // una conexión vieja. requestDevice va primero: necesita el toque recién hecho.
  desconectar();
  ocupado = true;
  conectar.disabled = true;
  try {
    ponerEstado('buscando', 'Elige el dado en la lista…');
    const d = await navigator.bluetooth.requestDevice({
      // «nrf_tag_dado» desde la 1.1.1; «Dado» en las anteriores.
      filters: [{ services: [SERVICIO] }, { namePrefix: 'nrf_tag_dado' }, { namePrefix: 'Dado' }],
      optionalServices: [SERVICIO, SMP.SERVICIO],
    });
    // Elegir el mismo dado da el mismo objeto: un solo aviso de desconexión.
    d.removeEventListener('gattserverdisconnected', alDesconectarse);
    d.addEventListener('gattserverdisconnected', alDesconectarse);
    dispositivo = d;
    await enlazar();
  } catch (e) {
    if (e && e.name === 'NotFoundError') {
      // Cerró la lista sin elegir.
      ponerEstado('', 'Sin conectar');
    } else {
      ponerEstado('error', 'No se pudo conectar');
      ponerNota('Acerca el celular al dado y vuelve a intentar. Si no aparece, agítalo para despertarlo.', true);
      console.error(e);
    }
    desconectar();
  } finally {
    ocupado = false;
    conectar.disabled = false;
  }
}

// Al volver a la app (el celular corta el Bluetooth de las pestañas en segundo plano).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && dispositivo && !enlazado() && !ocupado) {
    reconectar();
  }
});

async function elegir(boton) {
  if (!caracteristica || ocupado) return;
  const nivel = Number(boton.dataset.nivel);
  ocupado = true;
  boton.classList.add('enviando');
  try {
    await caracteristica.writeValueWithResponse(Uint8Array.of(nivel));
    marcar(nivel);
    ponerNota();
  } catch (e) {
    // Un dado con firmware anterior no conoce el modo canicas.
    ponerNota(nivel === 3 ? 'Este dado necesita actualizarse para el modo canicas.' :
      'No se pudo cambiar el modo. Revisa la conexión.', true);
    console.error(e);
  } finally {
    boton.classList.remove('enviando');
    ocupado = false;
  }
}

conectar.addEventListener('click', alConectar);
fw.boton.addEventListener('click', actualizar);
fw.engrane.addEventListener('click', () => abrirFirmware(fw.seccion.hidden));
for (const b of modos) b.addEventListener('click', () => elegir(b));
for (const b of pruebas) b.addEventListener('click', () => probar(b));
revisarSoporte();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
