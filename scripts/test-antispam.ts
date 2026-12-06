/**
 * Tests for the contact-form filter. No server, no mail sent.
 *
 *   node --experimental-strip-types scripts/test-antispam.ts
 *
 * Every case must be able to fail: break a check in src/lib/antispam.ts and
 * this script has to go red. That is the point of it.
 */
import assert from 'node:assert/strict';
import { dentroDelCupo, GLOBAL, POR_IP, revisar, VENTANA } from '../src/lib/antispam.ts';

const CABECERAS = { origin: 'https://michalinasablik.com', referer: null };
const BUENO = {
  name: 'Paulina Stasik',
  email: 'paulina@example.com',
  message: 'Hi Michalina, I would like to show you my new series.',
  website: '',
  elapsed: 40_000,
};

let fallos = 0;
function caso(nombre: string, fn: () => void) {
  try {
    fn();
    console.log(`  ok   ${nombre}`);
  } catch (e) {
    fallos++;
    console.log(`  FALL ${nombre}\n       ${(e as Error).message.split('\n')[0]}`);
  }
}

console.log('revisar()');

caso('pasa un mensaje normal', () => {
  const v = revisar(BUENO, CABECERAS);
  assert.equal(v.ok, true);
  assert.equal(v.ok && v.datos.email, 'paulina@example.com');
});

caso('pasa desde el dominio de Fran y desde una preview', () => {
  for (const origin of ['https://michalina.franciscocucullu.com',
                        'https://michalina-abc123.vercel.app']) {
    assert.equal(revisar(BUENO, { origin, referer: null }).ok, true, origin);
  }
});

caso('corta un POST sin Origin ni Referer', () => {
  const v = revisar(BUENO, { origin: null, referer: null });
  assert.equal(v.ok, false);
  assert.equal(v.ok === false && v.motivo, 'origen');
});

caso('corta un POST desde otro dominio', () => {
  const v = revisar(BUENO, { origin: 'https://spam-bot.ru', referer: null });
  assert.equal(v.ok === false && v.motivo, 'origen');
});

caso('acepta el Referer cuando no hay Origin', () => {
  const v = revisar(BUENO, { origin: null, referer: 'https://www.michalinasablik.com/' });
  assert.equal(v.ok, true);
});

caso('cae en el honeypot', () => {
  const v = revisar({ ...BUENO, website: 'http://buy-cheap.example' }, CABECERAS);
  assert.equal(v.ok === false && v.motivo, 'trampa');
});

caso('corta el formulario rellenado en medio segundo', () => {
  const v = revisar({ ...BUENO, elapsed: 500 }, CABECERAS);
  assert.equal(v.ok === false && v.motivo, 'trampa');
});

caso('corta el POST que ni manda el tiempo (bot sin JS)', () => {
  const { elapsed, ...sinTiempo } = BUENO;
  const v = revisar(sinTiempo, CABECERAS);
  assert.equal(v.ok === false && v.motivo, 'trampa');
});

caso('a la pestaña de hace 13 h le pide recargar, no la traga', () => {
  const v = revisar({ ...BUENO, elapsed: 13 * 60 * 60 * 1000 }, CABECERAS);
  assert.equal(v.ok === false && v.motivo, 'caducado');
});

caso('exige los tres campos', () => {
  for (const campo of ['name', 'email', 'message']) {
    const v = revisar({ ...BUENO, [campo]: '   ' }, CABECERAS);
    assert.equal(v.ok === false && v.motivo, 'campos', campo);
  }
});

caso('rechaza un email mal formado y un campo kilométrico', () => {
  assert.equal(revisar({ ...BUENO, email: 'no-es-un-email' }, CABECERAS).ok, false);
  assert.equal(revisar({ ...BUENO, message: 'x'.repeat(4001) }, CABECERAS).ok, false);
});

caso('limpia saltos de línea del nombre (cabeceras del correo)', () => {
  const v = revisar({ ...BUENO, name: 'Ana\r\nBcc: alguien@example.com' }, CABECERAS);
  assert.equal(v.ok, true);
  assert.ok(v.ok && !/[\r\n]/.test(v.datos.name));
});

console.log('dentroDelCupo()');

caso(`deja ${POR_IP} por IP y hora, no el siguiente`, () => {
  const mapa = new Map<string, number[]>();
  const t = 1_000_000;
  for (let i = 0; i < POR_IP; i++) {
    assert.equal(dentroDelCupo('1.2.3.4', t + i, mapa), true, `envío ${i + 1}`);
  }
  assert.equal(dentroDelCupo('1.2.3.4', t + POR_IP, mapa), false);
});

caso('otra IP no paga el cupo de la primera', () => {
  const mapa = new Map<string, number[]>();
  const t = 1_000_000;
  for (let i = 0; i < POR_IP; i++) dentroDelCupo('1.2.3.4', t + i, mapa);
  assert.equal(dentroDelCupo('9.9.9.9', t + 10, mapa), true);
});

caso('pasada la ventana vuelve a admitir', () => {
  const mapa = new Map<string, number[]>();
  const t = 1_000_000;
  for (let i = 0; i < POR_IP; i++) dentroDelCupo('1.2.3.4', t + i, mapa);
  assert.equal(dentroDelCupo('1.2.3.4', t + VENTANA + 10, mapa), true);
  assert.equal(mapa.get('1.2.3.4')?.length, 1, 'las marcas viejas se tiran');
});

caso(`el tope global de ${GLOBAL} corta aunque cada IP sea distinta`, () => {
  const mapa = new Map<string, number[]>();
  const t = 1_000_000;
  for (let i = 0; i < GLOBAL; i++) {
    assert.equal(dentroDelCupo(`10.0.0.${i}`, t + i, mapa), true, `ip ${i}`);
  }
  assert.equal(dentroDelCupo('10.1.1.1', t + GLOBAL, mapa), false);
});

console.log(fallos ? `\n${fallos} caso(s) en rojo` : '\ntodo en verde');
process.exit(fallos ? 1 : 0);
