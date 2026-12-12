const nodemailer = require('nodemailer');
const { File } = require('megajs');
const { dbGet } = require('../database');

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function isSafeRemoteUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254' ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

module.exports = async (req, res) => {
  // Handle CORS
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  if (allowedOrigin !== '*') {
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Authenticate request via Bearer session token
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized. Valid session token is required to send emails.' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const session = await dbGet(
      'SELECT s.* FROM sessions s WHERE s.token = ? AND s.logout_time IS NULL',
      [token]
    );
    if (!session) {
      return res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
    }
    let loginTimeStr = session.login_time;
    if (typeof loginTimeStr === 'string' && !loginTimeStr.endsWith('Z')) {
      loginTimeStr = loginTimeStr.replace(' ', 'T') + 'Z';
    }
    if (Date.now() - new Date(loginTimeStr).getTime() > SESSION_MAX_AGE_MS) {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
  } catch (authErr) {
    console.error('Auth verification error in send-email:', authErr);
    return res.status(500).json({ error: 'Failed to verify session.' });
  }

  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ error: 'Missing email details.' });
  }

  // Load SMTP configurations internally from environment variables
  const host = process.env.SMTP_HOST;
  const port = process.env.SMTP_PORT;
  const secure = process.env.SMTP_SECURE === 'true' || process.env.SMTP_SECURE === true;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  const { from, to, subject, html, text, attachments } = email;

  if (!host || !port || !user || !pass) {
    return res.status(500).json({ error: 'Server configuration error: Incomplete internal SMTP setup on server.' });
  }

  if (!to || !subject || (!html && !text)) {
    return res.status(400).json({ error: 'Incomplete email details. Recipient (to), subject, and content are required.' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(String(to).trim())) {
    return res.status(400).json({ error: 'Invalid recipient email address.' });
  }

  try {
    // Create transporter (force IPv4 & match secure flag to port to prevent serverless hangs)
    const parsedPort = parseInt(port, 10);
    const isSecure = parsedPort === 465 ? true : (parsedPort === 587 ? false : (secure === true || secure === 'true'));
    const transporter = nodemailer.createTransport({
      host,
      port: parsedPort,
      secure: isSecure,
      family: 4,
      auth: {
        user,
        pass,
      },
      // Timeout configurations to prevent hanging serverless functions
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 12000,
    });

    // Resolve attachments (base64, remote URLs, MEGA links)
    let resolvedAttachments = undefined;
    if (attachments && attachments.length > 0) {
      resolvedAttachments = [];
      for (const att of attachments) {
        if (att.url) {
          if (!isSafeRemoteUrl(att.url)) {
            return res.status(400).json({
              success: false,
              error: `Blocked unsafe or invalid attachment URL: ${att.url}`
            });
          }
          const isMega = att.url.toLowerCase().includes('mega.nz');
          if (isMega) {
            try {
              const file = File.fromURL(att.url);
              await file.loadAttributes();
              const buffer = await file.downloadBuffer();
              resolvedAttachments.push({
                filename: file.name || att.filename || 'MEGA_Attachment',
                content: buffer
              });
            } catch (megaErr) {
              console.error('MEGA attachment download error:', megaErr);
              return res.status(400).json({
                success: false,
                error: `Failed to download MEGA attachment (${att.url}): ${megaErr.message}`
              });
            }
          } else {
            // Regular URL
            resolvedAttachments.push({
              filename: att.filename !== 'URL_Attachment' ? att.filename : undefined,
              path: att.url
            });
          }
        } else if (att.content) {
          // Base64 upload
          const resolvedAtt = {
            filename: att.filename,
            content: Buffer.from(att.content, 'base64'),
            contentType: att.contentType
          };
          if (att.cid) {
            resolvedAtt.cid = att.cid;
          }
          resolvedAttachments.push(resolvedAtt);
        }
      }
    }

    const finalFrom = (from && from.includes('@')) ? from : (from ? `${from} <${user}>` : user);

    // Send mail
    const mailOptions = {
      from: finalFrom,
      to,
      subject,
      text: text || undefined,
      html: html || undefined,
      attachments: resolvedAttachments
    };

    const info = await transporter.sendMail(mailOptions);

    return res.status(200).json({
      success: true,
      messageId: info.messageId,
      response: info.response,
    });
  } catch (error) {
    console.error('SMTP Error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'An error occurred while sending the email.',
    });
  }
};
