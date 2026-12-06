/**
 * Anti-spam filter for the contact form.
 *
 * Why: until 2026-12-06 `/api/contact` accepted any POST from anywhere — no
 * honeypot, no rate limit, no origin check — so bots were mailing Michalina
 * straight through it (half of the October submissions were generated names).
 *
 * Four layers, all enforced on the server. The browser only has to carry two
 * extra fields; anything the client sends is treated as untrusted.
 *
 *   1. origin — the POST must come from one of her own domains
 *   2. honeypot — a field hidden with CSS that a human never fills in
 *   3. time trap — a form filled in under 2.5 s was not typed by a person
 *   4. rate limit — per IP and a global ceiling, to protect the Resend quota
 *
 * Kept apart from the route so it can be tested without starting a server or
 * sending real mail: `node --experimental-strip-types scripts/test-antispam.ts`.
 */

export const DOMINIOS = [
  'michalinasablik.com',
  'www.michalinasablik.com',
  'michalina.franciscocucullu.com',
];

export const MIN_MS = 2500;                   // menos = no lo ha escrito nadie
export const MAX_MS = 12 * 60 * 60 * 1000;    // pestaña abierta desde ayer
export const POR_IP = 3;                      // envíos por IP y hora
export const GLOBAL = 15;                     // tope de toda la web por hora
export const VENTANA = 60 * 60 * 1000;

const LARGOS = { name: 120, email: 200, message: 4000 };

export type Veredicto =
  | { ok: true; datos: { name: string; email: string; message: string } }
  | { ok: false; motivo: 'origen' | 'campos' | 'trampa' | 'caducado'; detalle: string };

function host(url: string | null): string {
  if (!url) return '';
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

/** Previews de Vercel incluidas: están tras login, pero son suyas. */
export function origenValido(origin: string | null, referer: string | null): boolean {
  const h = host(origin) || host(referer);
  if (!h) return false;
  const sinPuerto = h.split(':')[0];
  return DOMINIOS.includes(sinPuerto) ||
         sinPuerto.endsWith('.vercel.app') ||
         sinPuerto === 'localhost' ||
         sinPuerto === '127.0.0.1';
}

export function revisar(
  cuerpo: unknown,
  cabeceras: { origin: string | null; referer: string | null },
): Veredicto {
  if (!origenValido(cabeceras.origin, cabeceras.referer)) {
    return { ok: false, motivo: 'origen', detalle: 'POST desde fuera de la web' };
  }

  const d = (cuerpo ?? {}) as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  // Honeypot: input escondido por CSS. Un bot rellena todo lo que encuentra.
  if (texto(d.website)) {
    return { ok: false, motivo: 'trampa', detalle: 'honeypot relleno' };
  }

  // Trampa de tiempo: el navegador manda cuánto tardó en rellenarse.
  // Una pestaña abierta desde ayer NO es un bot: a esa se le pide recargar,
  // en vez de tragarse el mensaje de alguien real.
  const transcurrido = Number(d.elapsed);
  if (Number.isFinite(transcurrido) && transcurrido > MAX_MS) {
    return { ok: false, motivo: 'caducado', detalle: `formulario de hace ${transcurrido} ms` };
  }
  if (!Number.isFinite(transcurrido) || transcurrido < MIN_MS) {
    return { ok: false, motivo: 'trampa', detalle: `formulario en ${d.elapsed} ms` };
  }

  const name = texto(d.name).replace(/[\r\n\t]+/g, ' ');
  const email = texto(d.email);
  const message = texto(d.message);

  if (!name || !email || !message) {
    return { ok: false, motivo: 'campos', detalle: 'falta algún campo' };
  }
  if (name.length > LARGOS.name || email.length > LARGOS.email ||
      message.length > LARGOS.message) {
    return { ok: false, motivo: 'campos', detalle: 'campo demasiado largo' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, motivo: 'campos', detalle: 'email mal formado' };
  }

  return { ok: true, datos: { name, email, message } };
}

const envios = new Map<string, number[]>();

/**
 * Cupo por IP y tope global en una ventana de una hora.
 *
 * En Vercel cada instancia tiene su propio mapa, así que esto frena ráfagas
 * desde la misma IP — que es justo lo que se vio en octubre: tres envíos
 * inventados el mismo día — pero no es un límite global exacto. La capa dura
 * contra un bot decidido sigue siendo Turnstile, que necesita clave de
 * Cloudflare.
 */
export function dentroDelCupo(
  ip: string,
  ahora: number = Date.now(),
  mapa: Map<string, number[]> = envios,
): boolean {
  for (const [clave, marcas] of mapa) {
    const vivas = marcas.filter((m) => ahora - m < VENTANA);
    if (vivas.length) mapa.set(clave, vivas);
    else mapa.delete(clave);
  }

  const suyos = mapa.get(ip) ?? [];
  const total = [...mapa.values()].reduce((n, m) => n + m.length, 0);
  if (suyos.length >= POR_IP || total >= GLOBAL) return false;

  mapa.set(ip, [...suyos, ahora]);
  return true;
}
