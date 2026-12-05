import { NextResponse } from 'next/server';

import { assertIpHashConfig, getRequestIp, hashIp } from '@/lib/requestMeta';
import {
  normalizeEmail,
  normalizeOptionalString,
  WaitlistSignupSchema
} from '@/lib/waitlist';
import { resendClient, resendFrom, resendReplyTo } from '@/lib/resendClient';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { escapeHtml, waitlistConfirmationEmail } from '@/lib/waitlistEmail';

const INGEST_TIMEOUT_MS = 5000;

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = WaitlistSignupSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Invalid input' }, { status: 400 });
  }

  const input = parsed.data;

  // Simple honeypot. If filled, silently succeed.
  if (input.website && input.website.trim().length > 0) {
    return NextResponse.json({ ok: true });
  }

  const email = input.email.trim();
  const email_norm = normalizeEmail(input.email);
  const name = normalizeOptionalString(input.name);
  const company = input.company.trim();
  const role = input.role.trim();
  const ai_system = normalizeOptionalString(input.ai_system);
  const first_run = normalizeOptionalString(input.first_run);

  const ip = getRequestIp(req);
  let ip_hash: string | undefined;
  let sb: ReturnType<typeof supabaseAdmin>;
  try {
    assertIpHashConfig();
    ip_hash = hashIp(ip);
    sb = supabaseAdmin();
  } catch (err) {
    console.error(
      '[waitlist] Configuration error:',
      err instanceof Error ? err.message : 'unknown'
    );
    return NextResponse.json(
      { ok: false, error: 'Server configuration error' },
      { status: 500 }
    );
  }
  const user_agent = req.headers.get('user-agent') || undefined;

  const row = {
    email,
    email_norm,
    name,
    company,
    role,
    ai_system,
    first_run,
    source: 'cosmocrat_web_v1',
    utm_source: normalizeOptionalString(input.utm_source),
    utm_medium: normalizeOptionalString(input.utm_medium),
    utm_campaign: normalizeOptionalString(input.utm_campaign),
    utm_content: normalizeOptionalString(input.utm_content),
    utm_term: normalizeOptionalString(input.utm_term),
    referrer: normalizeOptionalString(input.referrer),
    landing_path: normalizeOptionalString(input.landing_path),
    user_agent,
    ip_hash
  };

  let duplicate = false;
  const { error } = await sb.from('waitlist_signups').insert(row as any);
  if (error) {
    // 23505 = unique_violation
    if ((error as any).code === '23505') {
      duplicate = true;
    } else {
      return NextResponse.json(
        { ok: false, error: 'Database insert failed' },
        { status: 500 }
      );
    }
  }

  // Non-blocking: forward to Cosmocrat ingest API for Hub visibility
  // This triggers cross_write_to_ilca() which makes the lead visible in Hub
  // SAFETY: ingest failure must NEVER degrade waitlist signup
  if (!duplicate) {
    const ingestUrl = process.env.COSMOCRAT_INGEST_URL?.trim().replace(/\/+$/, '');
    const ingestToken = process.env.COSMOCRAT_INGEST_TOKEN?.trim();
    if (ingestUrl && ingestToken) {
      try {
        const res = await fetch(`${ingestUrl}/api/tenants/cosmocrat/leads`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${ingestToken}`,
          },
          signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
          body: JSON.stringify({
            type: 'waitlist',
            source: 'cosmocrat-web',
            lead: {
              email,
              name: name || '',
              company: company || '',
              role: role || '',
              pain: first_run || '',
              workflow: ai_system || '',
            },
            campaign: {
              utm_source: row.utm_source || '',
              utm_medium: row.utm_medium || '',
              utm_campaign: row.utm_campaign || '',
              utm_content: row.utm_content || '',
              utm_term: row.utm_term || '',
            },
          }),
        });
        if (!res.ok) {
          console.error('[waitlist] Hub ingest forward rejected:', res.status);
        }
      } catch (err) {
        // Ingest forward failed; log diagnostics without degrading waitlist signup
        console.error(
          '[waitlist] Hub ingest forward error:',
          err instanceof Error ? err.message : 'unknown'
        );
      }
    }
  }

  let emailSent = false;
  if (!duplicate) {
    const resend = resendClient();
    if (resend) {
      try {
        const { subject, html } = waitlistConfirmationEmail({ name });
        const { data, error: sendError } = await resend.emails.send({
          from: resendFrom(),
          to: email,
          subject,
          html,
          replyTo: resendReplyTo()
        });
        emailSent = !sendError && Boolean(data?.id);
      } catch {
        // Do not fail the signup if email fails.
        emailSent = false;
      }

      const notify = process.env.WAITLIST_NOTIFY_EMAIL;
      if (notify) {
        try {
          await resend?.emails.send({
            from: resendFrom(),
            to: notify,
            subject: 'New Cosmocrat early access request',
            html: `<div><b>Email:</b> ${escapeHtml(email)}<br/><b>Name:</b> ${escapeHtml(name || '')}<br/><b>Company:</b> ${escapeHtml(company)}<br/><b>Role:</b> ${escapeHtml(role)}<br/><b>AI System:</b> ${escapeHtml(ai_system || '')}<br/><b>Goal:</b> ${escapeHtml(first_run || '')}<br/><b>utm_campaign:</b> ${escapeHtml(row.utm_campaign || '')}</div>`
          });
        } catch {
          // ignore
        }
      }
    }
  }

  return NextResponse.json({ ok: true, duplicate, emailSent });
}
