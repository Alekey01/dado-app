// El modo de juego del dado por Web Bluetooth (src/ble.c en el firmware).
// Característica «caos»: 1 byte, 1 normal, 2 alocado (el 0, el antiguo «tranquilo», ya no).
'use strict';

const SERVICIO = 'c93e0001-d7b1-4ab6-9b5c-623fa53b3381';
const CAOS = 'c93e0002-d7b1-4ab6-9b5c-623fa53b3381';

const $ = (s) => document.querySelector(s);
const estado = $('#estado');
const estadoTexto = $('#estado-texto');
const conectar = $('#conectar');
const conectarTexto = conectar.querySelector('span');
const nota = $('#nota');
const NOTA = nota.textContent;
const modos = [...document.querySelectorAll('.modo')];

let dispositivo = null;
let caracteristica = null;
let ocupado = false;

function ponerEstado(cual, texto) {
  estado.dataset.estado = cual;
  estadoTexto.textContent = texto;
}

function ponerNota(texto, error = false) {
  nota.textContent = texto || NOTA;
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

async function enlazar() {
  ponerEstado('buscando', 'Conectando…');
  const servidor = await dispositivo.gatt.connect();
  const servicio = await servidor.getPrimaryService(SERVICIO);
  caracteristica = await servicio.getCharacteristic(CAOS);
  const v = await caracteristica.readValue();
  // Un dado con firmware anterior puede tener el 0 guardado: cuenta como normal.
  marcar(Math.max(v.getUint8(0), 1));
  habilitar(true);
  ponerEstado('conectado', `Conectado a ${dispositivo.name || 'el dado'}`);
  ponerNota();
}

async function alDesconectarse() {
  caracteristica = null;
  habilitar(false);
  if (!dispositivo) return;
  // Se cortó solo (lejos, dado reiniciado): un intento de volver.
  ponerEstado('buscando', 'Se perdió la conexión, reintentando…');
  try {
    await enlazar();
  } catch {
    ponerEstado('error', 'Sin conexión con el dado');
  }
}

async function alConectar() {
  if (ocupado) return;
  if (dispositivo && dispositivo.gatt.connected) {
    const d = dispositivo;
    dispositivo = null;
    d.gatt.disconnect();
    marcar(-1);
    ponerEstado('', 'Sin conectar');
    return;
  }
  ocupado = true;
  conectar.disabled = true;
  try {
    if (!dispositivo) {
      ponerEstado('buscando', 'Elige el dado en la lista…');
      dispositivo = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICIO] }, { namePrefix: 'Dado' }],
        optionalServices: [SERVICIO],
      });
      dispositivo.addEventListener('gattserverdisconnected', alDesconectarse);
    }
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
    if (dispositivo && !dispositivo.gatt.connected) dispositivo = null;
  } finally {
    ocupado = false;
    conectar.disabled = false;
  }
}

async function elegir(boton) {
  if (!caracteristica || ocupado) return;
  const nivel = Number(boton.dataset.nivel);
  ocupado = true;
  boton.classList.add('enviando');
  try {
    await caracteristica.writeValueWithResponse(Uint8Array.of(nivel));
    marcar(nivel);
    ponerNota(`Modo ${boton.querySelector('.nombre').textContent.toLowerCase()}: vale desde el siguiente tiro.`);
  } catch (e) {
    ponerNota('No se pudo cambiar el modo. Revisa la conexión.', true);
    console.error(e);
  } finally {
    boton.classList.remove('enviando');
    ocupado = false;
  }
}

conectar.addEventListener('click', alConectar);
for (const b of modos) b.addEventListener('click', () => elegir(b));
revisarSoporte();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
