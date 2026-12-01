import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import nodemailer, { type Transporter } from 'nodemailer';
import { z } from 'zod';

const contactSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  message: z.string().trim().min(10).max(5000),
});

const contactRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.CONTACT_REQUESTS_PER_HOUR ?? 5),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many contact messages from this address. Please try again later.',
  },
});

export const contactRouter = Router();

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!process.env.SMTP_HOST) {
    return null;
  }

  cachedTransporter ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        }
      : undefined,
  });

  return cachedTransporter;
}

contactRouter.post('/', contactRateLimiter, async (request, response) => {
  const parsed = contactSchema.safeParse(request.body);

  if (!parsed.success) {
    response.status(400).json({ error: 'Please provide a valid name, email, and message.' });
    return;
  }

  const transporter = getTransporter();

  if (!transporter) {
    response.status(503).json({ error: 'Contact email is not configured on this server.' });
    return;
  }

  const { name, email, message } = parsed.data;

  try {
    await transporter.sendMail({
      from: process.env.CONTACT_FROM_EMAIL ?? process.env.SMTP_USER,
      to: process.env.CONTACT_TO_EMAIL,
      replyTo: email,
      subject: `SewornaAI contact from ${name}`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
    });

    response.status(202).json({ ok: true });
  } catch (error) {
    console.error('Unable to send contact email', error);
    response.status(502).json({ error: 'Unable to deliver your message right now.' });
  }
});
