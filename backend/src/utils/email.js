// ── Resend HTTP API & SDK — Sending + Receiving (No Webhooks Required) ────────
const crypto = require('crypto');
const { Resend } = require('resend');

const RESEND_API_BASE = 'https://api.resend.com';

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/x-png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
};

const BLOCKED_EMAIL_EXTS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'js', 'php', 'html', 'htm', 'svg', 'msi', 'dll', 'vbs', 'ps1',
]);

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeBrandName(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return 'Blue Ridge Bank';
  return trimmed
    .replace(/\bblur\s*ridge\b/gi, 'Blue Ridge')
    .replace(/\bblue\s*ridge\b/gi, 'Blue Ridge');
}

function fixBrandText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\bblur\s*ridge\b/gi, 'Blue Ridge')
    .replace(/\bBlue\s+ridge\b/g, 'Blue Ridge');
}

function inferDisplayCategory(contentType, ext) {
  if (contentType.startsWith('image/')) return { prefix: 'Image', display: 'Image' };
  if (contentType === 'application/pdf' || ext === 'pdf') return { prefix: 'PDF', display: 'PDF Document' };
  if (ext === 'doc' || ext === 'docx') return { prefix: 'Document', display: 'Word Document' };
  if (ext === 'xls' || ext === 'xlsx' || ext === 'csv') return { prefix: 'Spreadsheet', display: 'Spreadsheet' };
  if (contentType.startsWith('video/')) return { prefix: 'Video', display: 'Video' };
  if (ext === 'txt') return { prefix: 'Document', display: 'Text Document' };
  return { prefix: 'File', display: 'File Attachment' };
}

function renameEmailAttachment(att, index = 0) {
  const contentType = String(att?.contentType || att?.content_type || 'application/octet-stream')
    .toLowerCase()
    .split(';')[0]
    .trim() || 'application/octet-stream';

  let ext = MIME_TO_EXT[contentType] || '';
  if (!ext) {
    const rawName = String(att?.filename || '');
    const lastDot = rawName.lastIndexOf('.');
    if (lastDot > -1) {
      const candidate = rawName.slice(lastDot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (candidate && !BLOCKED_EMAIL_EXTS.has(candidate)) {
        ext = candidate.slice(0, 12);
      }
    }
  }
  if (!ext || BLOCKED_EMAIL_EXTS.has(ext)) {
    ext = 'bin';
  }

  const { prefix, display } = inferDisplayCategory(contentType, ext);
  const now = new Date();
  const ymd = [
    now.getUTCFullYear(),
    String(now.getUTCMonth() + 1).padStart(2, '0'),
    String(now.getUTCDate()).padStart(2, '0'),
  ].join('');
  const hex4 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const filename = `BlueRidge_${prefix}_${ymd}_${index + 1}_${hex4}.${ext}`;

  return {
    filename,
    ext,
    contentType,
    displayCategory: display,
  };
}

function formatBodyHTML(bodyHTML) {
  const raw = fixBrandText(String(bodyHTML || '').trim());
  if (!raw) return '';

  const pStyle = 'margin:0 0 14px 0;font-size:15px;line-height:1.68;color:#334155;';
  if (/<(?:p|div|table|ul|ol|li|h[1-6]|blockquote)\b/i.test(raw)) {
    return raw
      .replace(/<p\b[^>]*>\s*(?:&nbsp;|<br\s*\/?>)?\s*<\/p>/gi, '')
      .replace(/<p(?:\s[^>]*)?>/gi, `<p style="${pStyle}">`)
      .trim();
  }

  return raw
    .split(/\r?\n\s*\r?\n+/)
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => `<p style="${pStyle}">${chunk.replace(/\r?\n/g, '<br/>')}</p>`)
    .join('');
}

function getApiKey() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'RESEND_API_KEY is not set. Add it to your .env file.\n' +
      'Get your key at https://resend.com/api-keys'
    );
  }
  return apiKey;
}

function getResend() {
  return new Resend(getApiKey());
}

async function resendRequest(endpoint, options = {}) {
  const apiKey = getApiKey();
  const url = `${RESEND_API_BASE}${endpoint}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const errMsg = json.message || json.error?.message || json.error || `Resend HTTP ${res.status}`;
    const err = new Error(errMsg);
    err.status = res.status;
    err.details = json;
    throw err;
  }

  return json;
}

// Strip "data:...;base64," prefix if present so Resend gets pure base64
function normalizeBase64(str) {
  if (!str || typeof str !== 'string') return '';
  const idx = str.indexOf('base64,');
  return idx !== -1 ? str.slice(idx + 7).trim() : str.trim();
}

// ── Modern Responsive Blue Ridge Bank HTML Email Template ────────────────────
function buildEmailHTML({
  type,
  subject,
  recipientName,
  bodyHTML,
  amount,
  accountNumber,
  attachments = [],
  embedImages = true,
  highlightCode,
  highlightCodeLabel,
  ctaUrl,
  ctaLabel,
  ctaHint,
}) {
  const primaryBlue = '#002B5B';
  const accentBlue  = '#0052CC';

  const TYPE_MAP = {
    credit:      { color: '#047857', bg: '#ECFDF5', border: '#A7F3D0', dot: '#10B981', label: 'CREDIT ALERT' },
    debit:       { color: '#002B5B', bg: '#F1F5F9', border: '#CBD5E1', dot: '#002B5B', label: 'DEBIT ALERT' },
    security:    { color: '#92400E', bg: '#FFFBEB', border: '#FDE68A', dot: '#D97706', label: 'SECURITY NOTICE' },
    alert:       { color: '#0052CC', bg: '#EBF2FF', border: '#BFDBFE', dot: '#0052CC', label: 'ACCOUNT ALERT' },
    newsletter:  { color: '#0052CC', bg: '#EBF2FF', border: '#BFDBFE', dot: '#0052CC', label: 'NEWSLETTER' },
    article:     { color: '#002B5B', bg: '#EBF2FF', border: '#BFDBFE', dot: '#002B5B', label: 'FINANCIAL ARTICLE' },
    promotion:   { color: '#0052CC', bg: '#EBF2FF', border: '#BFDBFE', dot: '#0052CC', label: 'SPECIAL OFFER' },
    system:      { color: '#002B5B', bg: '#F1F5F9', border: '#CBD5E1', dot: '#0052CC', label: 'SYSTEM UPDATE' },
    information: { color: '#0052CC', bg: '#EBF2FF', border: '#BFDBFE', dot: '#0052CC', label: 'ACCOUNT UPDATE' },
    custom:      { color: '#0052CC', bg: '#EBF2FF', border: '#BFDBFE', dot: '#0052CC', label: 'ACCOUNT NOTICE' },
  };

  const t             = TYPE_MAP[type] || TYPE_MAP.custom;
  const frontendUrl   = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const year          = new Date().getFullYear();
  const cleanSubject  = fixBrandText(String(subject || 'Account Notice').trim());
  const safeSubject   = escapeHtml(cleanSubject);
  const safeRecipient = recipientName ? escapeHtml(String(recipientName).trim()) : '';
  const actionUrl     = escapeHtml(ctaUrl || `${frontendUrl}/dashboard`);
  const actionLabel   = ctaLabel || 'Open Online Banking &rarr;';
  const actionHint    = fixBrandText(ctaHint || 'Manage your account balance, activity, and statements securely:');
  const formattedBody = formatBodyHTML(bodyHTML);

  const plainSnippet = formattedBody
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  const preheaderText = escapeHtml(plainSnippet ? `${cleanSubject} — ${plainSnippet}` : cleanSubject);

  const highlightCodeBox = highlightCode ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 22px 0;border-collapse:collapse;">
      <tr>
        <td align="center" style="background:#F0F6FF;border:1px solid #BFDBFE;border-radius:14px;padding:22px 16px;">
          <p style="margin:0 0 8px 0;font-size:11px;font-weight:700;color:${primaryBlue};text-transform:uppercase;letter-spacing:1.2px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            ${escapeHtml(highlightCodeLabel || 'ONE-TIME SECURITY CODE')}
          </p>
          <p class="brb-otp-code" style="margin:0 0 8px 0;font-size:28px;font-weight:800;color:${primaryBlue};letter-spacing:6px;line-height:1.2;font-family:'Courier New',Courier,monospace;word-break:break-all;">
            ${escapeHtml(highlightCode)}
          </p>
          <p style="margin:0;font-size:12px;color:#475569;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            Valid for 15 minutes &bull; Single use only
          </p>
        </td>
      </tr>
    </table>` : '';

  const parsedAmt = parseFloat(amount);
  const amtBox = (type === 'credit' || type === 'debit') && Number.isFinite(parsedAmt) && parsedAmt > 0 ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;border-collapse:separate;border-spacing:0;">
      <tr>
        <td style="background:${t.bg};border:1px solid ${t.border};border-left:4px solid ${type === 'credit' ? '#059669' : primaryBlue};border-radius:12px;padding:18px 20px;">
          <p style="font-size:11px;color:${type === 'credit' ? '#047857' : primaryBlue};font-weight:700;text-transform:uppercase;letter-spacing:0.8px;margin:0 0 6px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
            ${type === 'credit' ? 'AMOUNT CREDITED' : 'AMOUNT DEBITED'}
          </p>
          <p class="brb-amount" style="font-size:28px;font-weight:800;line-height:1.2;color:${type === 'credit' ? '#047857' : primaryBlue};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;margin:0;word-break:break-word;">
            ${type === 'credit' ? '+' : '-'}$${parsedAmt.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} <span style="font-size:14px;font-weight:600;color:#475569;">USD</span>
          </p>
          ${accountNumber ? `
          <p style="margin:10px 0 0 0;">
            <span style="display:inline-block;background:${primaryBlue};color:#FFFFFF;padding:4px 10px;border-radius:999px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;font-weight:600;">
              Account &bull;&bull;&bull;&bull;${escapeHtml(String(accountNumber).slice(-4))}
            </span>
          </p>` : ''}
        </td>
      </tr>
    </table>` : '';

  // Inline image blocks (CID references, zero filename captions)
  const imageAttachments = Array.isArray(attachments)
    ? attachments.filter(a => a && a.contentType && a.contentType.startsWith('image/') && a.cid)
    : [];

  const inlineImagesHTML = embedImages && imageAttachments.length > 0 ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 8px 0;border-collapse:collapse;">
      ${imageAttachments.map(img => `
        <tr>
          <td style="padding:0 0 12px 0;">
            <div style="border:1px solid #E2E8F0;border-radius:12px;background:#F8FAFC;padding:6px;">
              <img src="cid:${escapeHtml(img.cid)}" alt="Blue Ridge Bank Attachment" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:8px;" />
            </div>
          </td>
        </tr>
      `).join('')}
    </table>
  ` : '';

  // Generic attachment summary notice (NO filenames anywhere in HTML)
  const validAttachments = Array.isArray(attachments) ? attachments.filter(Boolean) : [];
  let attachmentsSummaryHTML = '';
  if (validAttachments.length > 0) {
    const counts = new Map();
    for (const att of validAttachments) {
      const ct = String(att.contentType || att.content_type || '').toLowerCase();
      const label = att.displayCategory || inferDisplayCategory(ct, '').display;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const breakdown = Array.from(counts.entries())
      .map(([label, count]) => `${count} ${label}${count > 1 && !label.endsWith('s') ? 's' : ''}`)
      .join(', ');

    attachmentsSummaryHTML = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 4px 0;border-collapse:separate;border-spacing:0;">
        <tr>
          <td style="background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid ${accentBlue};border-radius:12px;padding:14px 16px;">
            <p style="margin:0 0 4px 0;font-size:11px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-weight:700;color:${primaryBlue};text-transform:uppercase;letter-spacing:0.6px;">
              Attached Files (${validAttachments.length})
            </p>
            <p style="margin:0;font-size:13px;line-height:1.5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;">
              ${escapeHtml(breakdown)} &mdash; available for download in your email client.
            </p>
          </td>
        </tr>
      </table>
    `;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<meta http-equiv="X-UA-Compatible" content="IE=edge"/>
<meta name="x-apple-disable-message-reformatting"/>
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no"/>
<meta name="color-scheme" content="light only"/>
<meta name="supported-color-schemes" content="light only"/>
<title>${safeSubject}</title>
<style>
  body { margin: 0; padding: 0; background-color: #EEF3FA; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  img { border: 0; outline: none; text-decoration: none; -ms-interpolation-mode: bicubic; max-width: 100%; }
  a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
  @media only screen and (max-width: 600px) {
    .brb-outer { padding: 12px 8px !important; }
    .brb-card { border-radius: 12px !important; }
    .brb-header { padding: 20px 18px !important; }
    .brb-body { padding: 22px 18px !important; }
    .brb-cta-wrap { padding: 18px !important; }
    .brb-footer { padding: 20px 18px !important; }
    .brb-subject { font-size: 18px !important; line-height: 1.35 !important; }
    .brb-amount { font-size: 24px !important; }
    .brb-otp-code { font-size: 24px !important; letter-spacing: 4px !important; }
    .brb-cta-btn { display: block !important; width: 100% !important; box-sizing: border-box !important; text-align: center !important; padding: 14px 18px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#EEF3FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#EEF3FA;">
  ${preheaderText}&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;
</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#EEF3FA;border-collapse:collapse;">
  <tr>
    <td align="center" class="brb-outer" style="padding:28px 12px;">
      <!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="brb-card" style="max-width:600px;width:100%;margin:0 auto;background:#FFFFFF;border:1px solid #DCE5F2;border-radius:16px;overflow:hidden;border-collapse:separate;border-spacing:0;">

        <!-- Top Accent Bar -->
        <tr>
          <td style="height:4px;line-height:4px;font-size:4px;background:${accentBlue};background-image:linear-gradient(90deg,${primaryBlue} 0%,${accentBlue} 60%,#3B82F6 100%);">&nbsp;</td>
        </tr>

        <!-- Single-Column Brand Header -->
        <tr>
          <td class="brb-header" style="background:${primaryBlue};padding:24px 28px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
              <tr>
                <td valign="middle" style="width:40px;height:40px;background:#FFFFFF;border-radius:10px;padding:3px;text-align:center;">
                  <img src="${frontendUrl}/logo.png" alt="Blue Ridge Bank" width="34" height="34" style="display:block;width:34px;height:34px;object-fit:contain;border:0;border-radius:6px;" />
                </td>
                <td valign="middle" style="padding-left:12px;">
                  <span style="color:#FFFFFF;font-size:18px;font-weight:800;letter-spacing:0.4px;text-transform:uppercase;display:block;line-height:1.15;">
                    BLUE RIDGE <span style="color:#60A5FA;">BANK</span>
                  </span>
                  <span style="color:#BFDBFE;font-size:12px;letter-spacing:0.2px;display:block;margin-top:2px;line-height:1.2;">
                    Personal &amp; Business Banking
                  </span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Message Body -->
        <tr>
          <td class="brb-body" style="background:#FFFFFF;padding:28px 28px 24px 28px;">
            <div style="margin-bottom:14px;">
              <span style="display:inline-block;background:${t.bg};border:1px solid ${t.border};color:${t.color};border-radius:999px;padding:5px 12px;font-size:11px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;line-height:1.2;">
                <span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${t.dot};vertical-align:middle;margin-right:6px;"></span>${escapeHtml(t.label)}
              </span>
            </div>

            <h1 class="brb-subject" style="font-size:20px;line-height:1.35;font-weight:700;color:#0A192F;margin:0 0 18px 0;word-break:break-word;overflow-wrap:break-word;">
              ${safeSubject}
            </h1>

            <div style="border-top:1px solid #E2E8F0;height:1px;line-height:1px;font-size:1px;margin:0 0 18px 0;">&nbsp;</div>

            <p style="font-size:15px;font-weight:700;color:${primaryBlue};margin:0 0 14px 0;line-height:1.4;">
              ${safeRecipient ? `Dear ${safeRecipient},` : 'Dear Valued Client,'}
            </p>

            ${amtBox}

            <div style="font-size:15px;line-height:1.68;color:#334155;word-break:break-word;overflow-wrap:break-word;">
              ${formattedBody}
            </div>

            ${highlightCodeBox}
            ${inlineImagesHTML}
            ${attachmentsSummaryHTML}
          </td>
        </tr>

        <!-- Stacked Action Band -->
        <tr>
          <td class="brb-cta-wrap" style="background:#F8FAFC;padding:22px 28px;border-top:1px solid #E2E8F0;">
            <p style="margin:0 0 14px 0;font-size:13px;line-height:1.5;color:#475569;">
              ${actionHint}
            </p>
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;">
              <tr>
                <td align="left">
                  <a href="${actionUrl}" class="brb-cta-btn"
                    style="display:inline-block;background:${accentBlue};color:#FFFFFF;text-decoration:none;padding:13px 26px;border-radius:10px;font-size:14px;font-weight:700;line-height:1.2;">
                    ${actionLabel}
                  </a>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td class="brb-footer" style="background:${primaryBlue};padding:22px 28px;color:#BFDBFE;">
            <p style="margin:0 0 10px 0;font-size:12px;line-height:1.6;color:#BFDBFE;">
              <strong style="color:#FFFFFF;text-transform:uppercase;letter-spacing:0.4px;">Blue Ridge Bank</strong> &bull; Personal &amp; Business Banking<br/>
              Customer Support: <a href="mailto:support@theblueridges.com" style="color:#93C5FD;text-decoration:underline;font-weight:600;">support@theblueridges.com</a>
            </p>
            <div style="border-top:1px solid #1E3A5F;padding-top:12px;margin-top:12px;">
              <p style="margin:0 0 6px 0;font-size:11px;line-height:1.5;color:#93C5FD;">
                Security Reminder: Blue Ridge Bank will never ask for your password, PIN, or security code by email.
              </p>
              <p style="margin:0;font-size:11px;line-height:1.4;color:#93C5FD;">
                &copy; ${year} Blue Ridge Bank. All rights reserved.
              </p>
            </div>
          </td>
        </tr>

      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td>
  </tr>
</table>
</body>
</html>`;
}

function buildPlainText({ recipientName, subject, bodyText, amount, type, highlightCode, highlightCodeLabel, ctaUrl, attachments = [] }) {
  const cleanSubject = fixBrandText(String(subject || 'Account Notice').trim());
  const cleanBody = fixBrandText(String(bodyText || ''));
  let out = `BLUE RIDGE BANK — ${cleanSubject}\n${'═'.repeat(50)}\n\n`;
  if (recipientName) out += `Dear ${recipientName},\n\n`;
  const parsedAmt = parseFloat(amount);
  if ((type === 'credit' || type === 'debit') && Number.isFinite(parsedAmt) && parsedAmt > 0) {
    out += `Amount ${type === 'credit' ? 'Credited' : 'Debited'}: $${parsedAmt.toFixed(2)} USD\n\n`;
  }
  out += cleanBody;
  if (highlightCode) {
    out += `\n\n${highlightCodeLabel || 'ONE-TIME SECURITY CODE'}: ${highlightCode}\n(Valid for 15 minutes — single use only)`;
  }
  if (Array.isArray(attachments) && attachments.length > 0) {
    out += `\n\nAttachments included: ${attachments.length} file${attachments.length === 1 ? '' : 's'}`;
  }
  if (ctaUrl) {
    out += `\n\nAction Link: ${ctaUrl}`;
  }
  out += '\n\n──────────────────────────────────────────────────\nBlue Ridge Bank — support@theblueridges.com\n';
  return out;
}

// ── Send a single email via Resend HTTP API (supports file & image attachments) ──
async function sendEmail(opts) {
  const fromName = normalizeBrandName(process.env.EMAIL_FROM_NAME || process.env.SMTP_FROM_NAME || 'Blue Ridge Bank');
  const fromEmail = process.env.EMAIL_FROM_EMAIL || process.env.SMTP_FROM_EMAIL || 'support@theblueridges.com';
  const recipients = (Array.isArray(opts.to) ? opts.to : [opts.to])
    .map(email => String(email || '').trim())
    .filter(Boolean);

  if (!recipients.length || recipients.some(email => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error('A valid recipient email address is required');
  }
  if (!opts.subject?.trim()) throw new Error('Email subject is required');

  const normalizedSubject = fixBrandText(String(opts.subject).trim());
  const normalizedBodyHTML = fixBrandText(opts.bodyHTML || '');
  const normalizedBodyText = opts.bodyText ? fixBrandText(String(opts.bodyText)) : undefined;

  // Rename every outbound attachment with an institutional Blue Ridge Bank filename
  const rawAttachments = Array.isArray(opts.attachments) ? opts.attachments : [];
  const preparedAttachments = rawAttachments
    .filter(a => a && a.content)
    .map((att, idx) => {
      const renamed = renameEmailAttachment(att, idx);
      const isImage = renamed.contentType.startsWith('image/');
      const cid = isImage ? `brb-img-${idx + 1}-${Date.now()}` : undefined;
      return {
        filename: renamed.filename,
        displayCategory: renamed.displayCategory,
        content: normalizeBase64(att.content),
        contentType: renamed.contentType,
        cid,
      };
    });

  const resendAttachments = preparedAttachments.map(att => {
    const item = {
      filename: att.filename,
      content: att.content,
    };
    if (att.contentType) item.content_type = att.contentType;
    if (att.cid && opts.embedImages !== false) item.content_id = att.cid;
    return item;
  });

  const payload = {
    from: `${fromName} <${fromEmail}>`,
    to: recipients,
    subject: normalizedSubject,
    html: buildEmailHTML({
      ...opts,
      subject: normalizedSubject,
      bodyHTML: normalizedBodyHTML,
      attachments: preparedAttachments,
    }),
    text: normalizedBodyText || buildPlainText({
      ...opts,
      subject: normalizedSubject,
      attachments: preparedAttachments,
    }),
  };

  if (opts.replyTo) {
    payload.reply_to = opts.replyTo;
  }

  if (resendAttachments.length > 0) {
    payload.attachments = resendAttachments;
  }

  const data = await resendRequest('/emails', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  return { messageId: data.id, accepted: payload.to };
}

// ── Bulk send ─────────────────────────────────────────────────────────────────
async function sendBulkEmail(recipients, opts) {
  const results = [];
  for (const { email, name } of recipients) {
    try {
      const r = await sendEmail({ ...opts, to: email, recipientName: name });
      results.push({ email, success: true, messageId: r.messageId });
    } catch (e) {
      results.push({ email, success: false, error: e.message });
    }
    await new Promise(r => setTimeout(r, 600));
  }
  return results;
}

// ── Resend Receiving API (No Webhook Required) ───────────────────────────────
// Lists inbound emails received by your Resend domain
async function listReceivedEmails({ limit = 50, after, before } = {}) {
  const params = new URLSearchParams();
  if (limit) params.set('limit', String(Math.min(Math.max(Number(limit) || 50, 1), 100)));
  if (after) params.set('after', String(after));
  if (before) params.set('before', String(before));
  const qs = params.toString() ? `?${params.toString()}` : '';
  return await resendRequest(`/emails/receiving${qs}`, { method: 'GET' });
}

// Retrieves a single received email (HTML, plain text, headers, and attachment download URLs)
async function getReceivedEmail(emailId) {
  if (!emailId) throw new Error('Email ID is required');
  const email = await resendRequest(`/emails/receiving/${encodeURIComponent(emailId)}`, { method: 'GET' });

  // Also fetch attachments list with download_url from /emails/receiving/:id/attachments
  try {
    const attList = await resendRequest(`/emails/receiving/${encodeURIComponent(emailId)}/attachments`, { method: 'GET' });
    if (attList && Array.isArray(attList.data) && attList.data.length > 0) {
      email.attachments = attList.data;
    }
  } catch {
    // Keep email.attachments as returned by main endpoint if attachments sub-endpoint fails
  }

  return email;
}

// Retrieves a single attachment (including fresh download_url) for a received email
async function getReceivedAttachment(emailId, attachmentId) {
  if (!emailId || !attachmentId) throw new Error('Email ID and Attachment ID are required');
  return await resendRequest(
    `/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: 'GET' }
  );
}

// ── Resend Sent Emails API ───────────────────────────────────────────────────
// Lists outbound emails sent via Resend
async function listSentEmails({ limit = 50, after, before } = {}) {
  const params = new URLSearchParams();
  if (limit) params.set('limit', String(Math.min(Math.max(Number(limit) || 50, 1), 100)));
  if (after) params.set('after', String(after));
  if (before) params.set('before', String(before));
  const qs = params.toString() ? `?${params.toString()}` : '';
  return await resendRequest(`/emails${qs}`, { method: 'GET' });
}

// Retrieves a single outbound email sent via Resend
async function getSentEmail(emailId) {
  if (!emailId) throw new Error('Email ID is required');
  return await resendRequest(`/emails/${encodeURIComponent(emailId)}`, { method: 'GET' });
}

module.exports = {
  buildEmailHTML,
  buildPlainText,
  normalizeBrandName,
  fixBrandText,
  renameEmailAttachment,
  formatBodyHTML,
  sendEmail,
  sendBulkEmail,
  listReceivedEmails,
  getReceivedEmail,
  getReceivedAttachment,
  listSentEmails,
  getSentEmail,
};