require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const { initDb, dbRun, dbGet } = require('./database');
const sendEmailHandler = require('./api/send-email');

const app = express();

// Initialize database
initDb().catch(err => {
  console.error('Failed to initialize database:', err);
});

// Middleware
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Serve static files from the 'public' directory
app.use(express.static(path.join(__dirname, 'public')));

// --- Security Helpers ---
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_OTP_ATTEMPTS = 5;

const rateLimitStore = new Map();
function authRateLimiter(maxRequests = 15, windowMs = 15 * 60 * 1000) {
  return (req, res, next) => {
    const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const record = rateLimitStore.get(key);
    if (!record || now > record.resetAt) {
      rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (record.count >= maxRequests) {
      const retryMins = Math.ceil((record.resetAt - now) / 60000);
      return res.status(429).json({
        error: `Too many attempts. Please try again in ${retryMins} minute(s).`
      });
    }
    record.count += 1;
    return next();
  };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isStrongPassword(password) {
  if (typeof password !== 'string' || password.length < 8) return false;
  return /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password);
}

function generateOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

function createSmtpTransporter() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null;
  }
  const parsedPort = parseInt(process.env.SMTP_PORT || '587', 10);
  const isSecure = parsedPort === 465 ? true : (parsedPort === 587 ? false : (process.env.SMTP_SECURE === 'true' || process.env.SMTP_SECURE === true));
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parsedPort,
    secure: isSecure,
    family: 4,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000
  });
}

// Authentication API Routes

// 1. Direct Register Disabled (enforce host-verified signup flow)
app.post('/api/auth/register', (req, res) => {
  return res.status(403).json({
    error: 'Direct registration is disabled. Please use the verified Sign Up flow.'
  });
});

// 1b. Signup Start (sends email verification code to the host email only)
app.post('/api/auth/signup-start', authRateLimiter(10), async (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email, and password are required.' });
  }

  if (username.trim().length < 3 || !/^[a-zA-Z0-9_.-]+$/.test(username.trim())) {
    return res.status(400).json({ error: 'Username must be at least 3 characters (letters, numbers, _, ., -).' });
  }

  // Basic email validation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  if (!isStrongPassword(password)) {
    return res.status(400).json({
      error: 'Password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.'
    });
  }

  try {
    // Check if user already exists
    const existingUser = await dbGet('SELECT * FROM users WHERE username = ? OR email = ?', [username.trim(), email.trim()]);
    if (existingUser) {
      return res.status(400).json({ error: 'An account with this username or email already exists.' });
    }

    const transporter = createSmtpTransporter();
    if (!transporter) {
      return res.status(500).json({ error: 'Server SMTP settings are not configured in environment variables. Cannot send verification email.' });
    }

    // Generate cryptographically secure 6-digit verification code
    const code = generateOtp();
    const safeUsername = escapeHtml(username.trim());
    const safeEmail = escapeHtml(email.trim());

    const mailOptions = {
      from: `"IEEE MergeMail" <${process.env.SMTP_USER}>`,
      to: process.env.SMTP_USER, // Sent to the host email only
      subject: 'IEEE MergeMail - Account Registration Approval Request',
      html: `
        <div style="font-family: 'Plus Jakarta Sans', system-ui, sans-serif; padding: 30px; background-color: #090a0f; color: #f8fafc; border: 1px solid rgba(255,255,255,0.06); border-radius: 12px; max-width: 480px; margin: 0 auto; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
          <div style="text-align: center; margin-bottom: 25px;">
            <h1 style="font-size: 1.8rem; font-weight: 700; margin: 0; color: #ffffff; letter-spacing: -0.5px;">IEEE Merge<span style="color: #818cf8;">Mail</span></h1>
            <p style="font-size: 0.8rem; color: #94a3b8; margin: 5px 0 0 0;">New Signup Verification Request</p>
          </div>
          <div style="background-color: rgba(22, 25, 41, 0.7); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; padding: 20px; margin-bottom: 20px;">
            <p style="font-size: 0.95rem; color: #f8fafc; margin: 0 0 10px 0; font-weight: 600;">A user has requested to register an account:</p>
            <p style="font-size: 0.85rem; color: #94a3b8; margin: 0 0 5px 0;"><strong>Username:</strong> ${safeUsername}</p>
            <p style="font-size: 0.85rem; color: #94a3b8; margin: 0 0 15px 0;"><strong>Email:</strong> ${safeEmail}</p>
            <div style="text-align: center; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 15px;">
              <p style="font-size: 0.85rem; color: #94a3b8; margin: 0 0 10px 0;">Provide the verification code below to the user to approve their registration:</p>
              <div style="font-size: 2.2rem; font-weight: 800; color: #6366f1; letter-spacing: 8px; padding: 8px; background: rgba(99, 102, 241, 0.08); border: 1px solid rgba(99, 102, 241, 0.2); border-radius: 6px; display: inline-block; min-width: 180px; text-align: center;">${code}</div>
            </div>
          </div>
          <p style="font-size: 0.75rem; color: #64748b; text-align: center; margin: 0;">This code is valid for 10 minutes. If you wish to deny this request, simply ignore this email.</p>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);

    // Save/update pending registration details
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const salt = await bcrypt.genSalt(12);
    const passwordHash = await bcrypt.hash(password, salt);

    await dbRun('DELETE FROM pending_users WHERE email = ?', [email.trim()]);
    await dbRun(
      'INSERT INTO pending_users (email, username, password_hash, verification_code, expires_at, attempts) VALUES (?, ?, ?, ?, ?, 0)',
      [email.trim(), username.trim(), passwordHash, code, expiresAt]
    );

    return res.status(200).json({ success: true, message: 'Verification code has been sent to the host email for approval.' });
  } catch (err) {
    console.error('Signup start error:', err);
    return res.status(500).json({ error: 'Failed to send verification request. Please check server configs or try again later.' });
  }
});

// 1c. Signup Verify (verifies code, creates user and session)
app.post('/api/auth/signup-verify', authRateLimiter(15), async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ error: 'Email and verification code are required.' });
  }

  try {
    const pending = await dbGet('SELECT * FROM pending_users WHERE email = ?', [email.trim()]);
    if (!pending) {
      return res.status(400).json({ error: 'No verification session found for this email. Please sign up again.' });
    }

    // Check expiry
    if (new Date(pending.expires_at) < new Date()) {
      await dbRun('DELETE FROM pending_users WHERE email = ?', [email.trim()]);
      return res.status(400).json({ error: 'Verification code has expired. Please sign up again.' });
    }

    if (pending.verification_code !== code.trim()) {
      const nextAttempts = (pending.attempts || 0) + 1;
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        await dbRun('DELETE FROM pending_users WHERE email = ?', [email.trim()]);
        return res.status(400).json({ error: 'Too many invalid attempts. Verification code invalidated—please sign up again.' });
      }
      await dbRun('UPDATE pending_users SET attempts = ? WHERE email = ?', [nextAttempts, email.trim()]);
      return res.status(400).json({ error: `Invalid verification code (${MAX_OTP_ATTEMPTS - nextAttempts} attempts left).` });
    }

    // Insert user into main users table
    await dbRun(
      'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
      [pending.username, pending.email, pending.password_hash]
    );

    await dbRun('DELETE FROM pending_users WHERE email = ?', [email.trim()]);

    const newUser = await dbGet('SELECT * FROM users WHERE email = ?', [email.trim()]);
    const token = crypto.randomBytes(32).toString('hex');
    await dbRun(
      'INSERT INTO sessions (user_id, token, login_time, last_active_time) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
      [newUser.id, token]
    );

    return res.status(200).json({ success: true, token, username: newUser.username });
  } catch (err) {
    console.error('Signup verify error:', err);
    return res.status(500).json({ error: 'Failed to verify account. Please try again.' });
  }
});

// 1d. Forgot Password - Request Reset Code
app.post('/api/auth/forgot-password-start', authRateLimiter(8), async (req, res) => {
  const { identifier } = req.body;
  if (!identifier || !identifier.trim()) {
    return res.status(400).json({ error: 'Please enter your username or email address.' });
  }

  const lookup = identifier.trim();
  try {
    const user = await dbGet('SELECT * FROM users WHERE username = ? OR email = ?', [lookup, lookup]);
    if (!user) {
      return res.status(404).json({
        error: 'No account found with that username or email.'
      });
    }

    const transporter = createSmtpTransporter();
    if (!transporter) {
      return res.status(500).json({ error: 'Server SMTP settings are not configured. Cannot send reset code.' });
    }

    const targetEmail = (user.email && user.email !== 'admin@localhost' && user.email.includes('@'))
      ? user.email
      : process.env.SMTP_USER;

    const code = generateOtp();
    const safeUsername = escapeHtml(user.username);

    await transporter.sendMail({
      from: `"IEEE MergeMail Security" <${process.env.SMTP_USER}>`,
      to: targetEmail,
      subject: 'IEEE MergeMail - Password Reset Code',
      html: `
        <div style="font-family: 'Plus Jakarta Sans', system-ui, sans-serif; padding: 30px; background-color: #090a0f; color: #f8fafc; border: 1px solid rgba(255,255,255,0.06); border-radius: 12px; max-width: 480px; margin: 0 auto;">
          <div style="text-align: center; margin-bottom: 22px;">
            <h1 style="font-size: 1.7rem; font-weight: 700; margin: 0; color: #ffffff;">IEEE Merge<span style="color: #818cf8;">Mail</span></h1>
            <p style="font-size: 0.8rem; color: #94a3b8; margin: 5px 0 0 0;">Password Reset Request</p>
          </div>
          <div style="background-color: rgba(22, 25, 41, 0.7); border: 1px solid rgba(255,255,255,0.06); border-radius: 8px; padding: 20px; margin-bottom: 18px;">
            <p style="font-size: 0.92rem; color: #f8fafc; margin: 0 0 10px 0;">Hello <strong>${safeUsername}</strong>,</p>
            <p style="font-size: 0.85rem; color: #94a3b8; margin: 0 0 16px 0;">Use the 6-digit security code below to reset your password:</p>
            <div style="text-align: center;">
              <div style="font-size: 2.1rem; font-weight: 800; color: #818cf8; letter-spacing: 8px; padding: 10px 16px; background: rgba(99, 102, 241, 0.1); border: 1px solid rgba(99, 102, 241, 0.25); border-radius: 8px; display: inline-block;">${code}</div>
            </div>
          </div>
          <p style="font-size: 0.75rem; color: #64748b; text-align: center; margin: 0;">This code expires in 10 minutes. If you did not request a password reset, you can safely ignore this email.</p>
        </div>
      `
    });

    const resetKey = user.email || user.username;
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await dbRun('DELETE FROM password_resets WHERE email = ?', [resetKey]);
    await dbRun(
      'INSERT INTO password_resets (email, code, expires_at, attempts) VALUES (?, ?, ?, 0)',
      [resetKey, code, expiresAt]
    );

    return res.status(200).json({
      success: true,
      message: 'If an account matches that username or email, a 6-digit reset code has been sent.'
    });
  } catch (err) {
    console.error('Forgot password start error:', err);
    return res.status(500).json({ error: 'Failed to send password reset code. Please try again later.' });
  }
});

// 1e. Forgot Password - Verify Code & Reset Password
app.post('/api/auth/forgot-password-verify', authRateLimiter(15), async (req, res) => {
  const { identifier, code, newPassword } = req.body;
  if (!identifier || !code || !newPassword) {
    return res.status(400).json({ error: 'Username/email, 6-digit code, and new password are required.' });
  }

  if (!isStrongPassword(newPassword)) {
    return res.status(400).json({
      error: 'New password must be at least 8 characters and include uppercase, lowercase, a number, and a symbol.'
    });
  }

  const lookup = identifier.trim();
  try {
    const user = await dbGet('SELECT * FROM users WHERE username = ? OR email = ?', [lookup, lookup]);
    if (!user) {
      return res.status(400).json({ error: 'Invalid reset code or expired session.' });
    }

    const resetKey = user.email || user.username;
    const resetRecord = await dbGet('SELECT * FROM password_resets WHERE email = ?', [resetKey]);
    if (!resetRecord) {
      return res.status(400).json({ error: 'No active password reset request found. Please request a new code.' });
    }

    if (new Date(resetRecord.expires_at) < new Date()) {
      await dbRun('DELETE FROM password_resets WHERE email = ?', [resetKey]);
      return res.status(400).json({ error: 'Reset code has expired. Please request a new one.' });
    }

    if (resetRecord.code !== code.trim()) {
      const nextAttempts = (resetRecord.attempts || 0) + 1;
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        await dbRun('DELETE FROM password_resets WHERE email = ?', [resetKey]);
        return res.status(400).json({ error: 'Too many invalid attempts. Reset code invalidated—please request a new one.' });
      }
      await dbRun('UPDATE password_resets SET attempts = ? WHERE email = ?', [nextAttempts, resetKey]);
      return res.status(400).json({ error: `Invalid reset code (${MAX_OTP_ATTEMPTS - nextAttempts} attempts left).` });
    }

    const salt = await bcrypt.genSalt(12);
    const passwordHash = await bcrypt.hash(newPassword, salt);
    await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, user.id]);
    await dbRun('DELETE FROM password_resets WHERE email = ?', [resetKey]);

    // Invalidate all active sessions for security
    await dbRun(
      'UPDATE sessions SET logout_time = CURRENT_TIMESTAMP WHERE user_id = ? AND logout_time IS NULL',
      [user.id]
    );

    return res.status(200).json({ success: true, message: 'Password updated successfully. You can now sign in.' });
  } catch (err) {
    console.error('Forgot password verify error:', err);
    return res.status(500).json({ error: 'Failed to reset password. Please try again.' });
  }
});

// 2. Login User
app.post('/api/auth/login', authRateLimiter(15), async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username/Email and password are required.' });
  }

  try {
    // Query by username or email
    const user = await dbGet('SELECT * FROM users WHERE username = ? OR email = ?', [username, username]);
    if (!user) {
      return res.status(400).json({ error: 'Invalid username/email or password.' });
    }
    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(400).json({ error: 'Invalid username/email or password.' });
    }
    
    // Generate session token
    const token = crypto.randomBytes(32).toString('hex');
    
    // Save session to database
    await dbRun(
      'INSERT INTO sessions (user_id, token, login_time, last_active_time) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
      [user.id, token]
    );
    
    return res.status(200).json({ success: true, token, username: user.username });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Database error occurred during login.' });
  }
});

// 3. Verify Session
app.post('/api/auth/session-check', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'Token is required.' });
  }
  try {
    const session = await dbGet(
      'SELECT s.*, u.username FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.token = ? AND s.logout_time IS NULL',
      [token]
    );
    if (!session) {
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }

    let loginTimeStr = session.login_time;
    if (typeof loginTimeStr === 'string' && !loginTimeStr.endsWith('Z')) {
      loginTimeStr = loginTimeStr.replace(' ', 'T') + 'Z';
    }
    if (Date.now() - new Date(loginTimeStr).getTime() > SESSION_MAX_AGE_MS) {
      await dbRun('UPDATE sessions SET logout_time = CURRENT_TIMESTAMP WHERE id = ?', [session.id]);
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    
    // Update active check time
    await dbRun('UPDATE sessions SET last_active_time = CURRENT_TIMESTAMP WHERE id = ?', [session.id]);
    
    return res.status(200).json({ success: true, username: session.username });
  } catch (err) {
    console.error('Session-check error:', err);
    return res.status(500).json({ error: 'Database error occurred during session check.' });
  }
});

// 4. Session Heartbeat (Updates last active time and calculates duration)
app.post('/api/auth/heartbeat', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'Token is required.' });
  }
  try {
    const session = await dbGet('SELECT * FROM sessions WHERE token = ? AND logout_time IS NULL', [token]);
    if (!session) {
      return res.status(401).json({ error: 'Session not found or already logged out.' });
    }
    
    // Parse login_time as UTC
    let loginTimeStr = session.login_time;
    if (typeof loginTimeStr === 'string' && !loginTimeStr.endsWith('Z')) {
      loginTimeStr = loginTimeStr.replace(' ', 'T') + 'Z';
    }
    const loginTime = new Date(loginTimeStr);
    const durationSeconds = Math.round((Date.now() - loginTime.getTime()) / 1000);

    // Update active time and duration in a database-agnostic way
    await dbRun(
      'UPDATE sessions SET last_active_time = CURRENT_TIMESTAMP, duration_seconds = ? WHERE id = ?',
      [durationSeconds, session.id]
    );
    
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('Heartbeat error:', err);
    return res.status(500).json({ error: 'Database error occurred during heartbeat.' });
  }
});

// 5. Logout User
app.post('/api/auth/logout', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    return res.status(400).json({ error: 'Token is required.' });
  }
  try {
    const session = await dbGet('SELECT * FROM sessions WHERE token = ? AND logout_time IS NULL', [token]);
    if (!session) {
      return res.status(400).json({ error: 'Session not active or already logged out.' });
    }
    
    // Parse login_time as UTC
    let loginTimeStr = session.login_time;
    if (typeof loginTimeStr === 'string' && !loginTimeStr.endsWith('Z')) {
      loginTimeStr = loginTimeStr.replace(' ', 'T') + 'Z';
    }
    const loginTime = new Date(loginTimeStr);
    const durationSeconds = Math.round((Date.now() - loginTime.getTime()) / 1000);

    // Update logout time and final duration in a database-agnostic way
    await dbRun(
      'UPDATE sessions SET logout_time = CURRENT_TIMESTAMP, last_active_time = CURRENT_TIMESTAMP, duration_seconds = ? WHERE id = ?',
      [durationSeconds, session.id]
    );
    
    return res.status(200).json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    console.error('Logout error:', err);
    return res.status(500).json({ error: 'Database error occurred during logout.' });
  }
});


// Expose SMTP email (only the email username, not host/password) for active sessions
app.get('/api/smtp-info', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized. Token missing.' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const session = await dbGet(
      'SELECT s.* FROM sessions s WHERE s.token = ? AND s.logout_time IS NULL',
      [token]
    );
    if (!session) {
      return res.status(401).json({ error: 'Invalid or expired session.' });
    }

    let loginTimeStr = session.login_time;
    if (typeof loginTimeStr === 'string' && !loginTimeStr.endsWith('Z')) {
      loginTimeStr = loginTimeStr.replace(' ', 'T') + 'Z';
    }
    if (Date.now() - new Date(loginTimeStr).getTime() > SESSION_MAX_AGE_MS) {
      await dbRun('UPDATE sessions SET logout_time = CURRENT_TIMESTAMP WHERE id = ?', [session.id]);
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    return res.status(200).json({ email: process.env.SMTP_USER || null });
  } catch (err) {
    console.error('SMTP info route error:', err);
    return res.status(500).json({ error: 'Database error occurred.' });
  }
});

// Mail Merge API route
app.post('/api/send-email', sendEmailHandler);

// Fallback to index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`==================================================`);
    console.log(`  Merge Email Server is running on port ${PORT}`);
    console.log(`  Local URL: http://localhost:${PORT}`);
    console.log(`==================================================`);
  });
}

module.exports = app;
