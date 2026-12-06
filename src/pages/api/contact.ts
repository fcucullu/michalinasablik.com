export const prerender = false;

import type { APIRoute } from 'astro';
import { Resend } from 'resend';
import { dentroDelCupo, revisar } from '../../lib/antispam';

/**
 * A bot that trips the honeypot or the time trap gets a 200 and nothing is
 * sent: if it got an error back it would learn which field gave it away.
 *
 * A new Response every time — a Response body can only be read once, so a
 * shared constant answers the first request and hands back an empty body to
 * every one after it.
 */
const exito = () => new Response(JSON.stringify({ success: true }), { status: 200 });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  try {
    const data = await request.json().catch(() => null);
    const veredicto = revisar(data, {
      origin: request.headers.get('origin'),
      referer: request.headers.get('referer'),
    });

    if (!veredicto.ok) {
      console.warn(`[contact] descartado (${veredicto.motivo}): ${veredicto.detalle}`);
      if (veredicto.motivo === 'trampa') return exito();
      if (veredicto.motivo === 'caducado') {
        return new Response(
          JSON.stringify({ error: 'This page has been open for a while. Please reload and send again.' }),
          { status: 400 },
        );
      }
      const estado = veredicto.motivo === 'origen' ? 403 : 400;
      return new Response(JSON.stringify({ error: 'All fields are required' }), { status: estado });
    }

    const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
               clientAddress || 'desconocida';
    if (!dentroDelCupo(ip)) {
      console.warn(`[contact] cupo agotado para ${ip}`);
      return new Response(
        JSON.stringify({ error: 'Too many messages. Please try again later.' }),
        { status: 429 },
      );
    }

    const { name, email, message } = veredicto.datos;
    const resend = new Resend(process.env.RESEND_API_KEY);

    // Resend no lanza: devuelve { error }. Sin mirarlo, al remitente se le
    // decía «enviado» aunque el correo no hubiera salido de aquí.
    const { error } = await resend.emails.send({
      from: 'Contact Form <contact@franciscocucullu.com>',
      to: 'Michalina.sablik@gmail.com',
      replyTo: email,
      subject: `New message from ${name}`,
      text: `Name: ${name}\nEmail: ${email}\n\nMessage:\n${message}`,
    });

    if (error) {
      console.error(`[contact] Resend falló: ${error.name} — ${error.message}`);
      return new Response(JSON.stringify({ error: 'Failed to send message' }), { status: 500 });
    }

    return exito();
  } catch (error) {
    return new Response(JSON.stringify({ error: 'Failed to send message' }), { status: 500 });
  }
};
