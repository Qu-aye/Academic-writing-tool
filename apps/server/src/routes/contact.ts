import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import nodemailer, { type Transporter } from 'nodemailer';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';

const contactSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  message: z.string().trim().min(10).max(5000),
});

const contactRateLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many contact submissions. Please try again later.',
  },
});

let cachedTransporter: Transporter | null = null;
let cachedTransportKey = '';

function getMailTransporter(): Transporter | null {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT ?? 587);
  const secure = process.env.SMTP_SECURE === 'true';
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  const key = `${host}:${port}:${secure}:${user}`;
  if (!cachedTransporter || cachedTransportKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
    cachedTransportKey = key;
  }

  return cachedTransporter;
}

export const contactRouter = Router();

contactRouter.post(
  '/',
  contactRateLimiter,
  asyncHandler(async (request, response) => {
    const parsed = contactSchema.safeParse(request.body);

    if (!parsed.success) {
      response.status(400).json({ error: 'Please provide a valid name, email, and message (at least 10 characters).' });
      return;
    }

    const transporter = getMailTransporter();
    const toEmail = process.env.CONTACT_TO_EMAIL?.trim();
    const fromEmail = process.env.CONTACT_FROM_EMAIL?.trim() || process.env.SMTP_USER?.trim();

    if (!transporter || !toEmail || !fromEmail) {
      response.status(503).json({ error: 'Contact email service is not configured yet.' });
      return;
    }

    const { name, email, message } = parsed.data;

    try {
      await transporter.sendMail({
        from: fromEmail,
        to: toEmail,
        replyTo: email,
        subject: `SewornaAI contact from ${name}`,
        text: `Name: ${name}\nEmail: ${email}\n\n${message}`,
      });
    } catch (error) {
      console.error('Failed to deliver contact message:', error);
      response.status(502).json({ error: 'Unable to send your message right now. Please try again later.' });
      return;
    }

    response.status(202).json({ ok: true });
  }),
);
