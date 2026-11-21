/**
 * Native Socket-based SMTP Client
 * Implements RFC 5321 / RFC 5322 SMTP client transmission over TLS/TCP sockets
 * with STARTTLS support and TLS certificate verification enabled.
 */

import tls from 'node:tls';
import net from 'node:net';

/**
 * Sends a real email over SMTP socket connection with strict TLS verification.
 */
export async function sendSmtpEmail({ smtp, from, recipients, subject, html, text }) {
  const { host, port, user, pass, secure } = smtp;
  if (!host) {
    throw new Error('SMTP host is missing in configuration.');
  }
  if (!recipients || recipients.length === 0) {
    throw new Error('No recipients provided for SMTP email dispatch.');
  }

  return new Promise((resolve, reject) => {
    let socket;
    let step = 0;
    let buffer = '';
    let isTlsUpgraded = false;
    let supportsStartTls = false;

    const toHeader = recipients.join(', ');
    const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).substring(2)}`;

    let mimePayload = '';
    if (text) {
      mimePayload = [
        `From: ${from}`,
        `To: ${toHeader}`,
        `Subject: ${subject}`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
        '',
        `--${boundary}`,
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: 7bit',
        '',
        text,
        '',
        `--${boundary}`,
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: 7bit',
        '',
        html,
        '',
        `--${boundary}--`,
        '.',
      ].join('\r\n');
    } else {
      mimePayload = [
        `From: ${from}`,
        `To: ${toHeader}`,
        `Subject: ${subject}`,
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=utf-8',
        '',
        html,
        '.',
      ].join('\r\n');
    }

    const cleanup = () => {
      if (socket && !socket.destroyed) {
        socket.destroy();
      }
    };

    const handleData = (data) => {
      buffer += data.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() || ''; // Keep incomplete trailing line in buffer

      for (const line of lines) {
        if (!line) continue;
        const statusCode = Number.parseInt(line.slice(0, 3), 10);

        if (statusCode >= 400) {
          cleanup();
          return reject(new Error(`SMTP Error (${statusCode}): ${line.slice(4)}`));
        }

        if (line.toUpperCase().includes('STARTTLS')) {
          supportsStartTls = true;
        }

        // Multi-line SMTP responses have a dash (e.g. 250-SIZE); wait for final space line (e.g. 250 OK)
        if (line.charAt(3) === '-') continue;

        processStep(statusCode);
      }
    };

    const sendCmd = (cmd) => {
      if (socket && !socket.destroyed) {
        socket.write(`${cmd}\r\n`);
      }
    };

    const upgradeToTls = () => {
      socket.removeAllListeners('data');
      socket.removeAllListeners('error');
      socket.removeAllListeners('timeout');

      const tlsSocket = tls.connect({
        socket,
        host,
        rejectUnauthorized: true,
      }, () => {
        isTlsUpgraded = true;
        socket = tlsSocket;
        socket.on('data', handleData);
        socket.on('error', (err) => {
          cleanup();
          reject(new Error(`SMTP TLS Error: ${err.message}`));
        });
        socket.setTimeout(10000, () => {
          cleanup();
          reject(new Error('SMTP Socket Timeout (10s)'));
        });
        // Re-send EHLO over TLS
        step = 1;
        sendCmd(`EHLO ${net.isIP(host) ? host : 'localhost'}`);
      });
    };

    const processStep = (code) => {
      step++;
      switch (step) {
        case 1: // Connected, greeting received (220)
          sendCmd(`EHLO ${net.isIP(host) ? host : 'localhost'}`);
          break;
        case 2: // EHLO response (250)
          if (!secure && port !== 465 && supportsStartTls && !isTlsUpgraded) {
            sendCmd('STARTTLS');
          } else if (user && pass) {
            step = 3;
            sendCmd('AUTH LOGIN');
          } else {
            step = 5; // Skip AUTH
            sendCmd(`MAIL FROM:<${extractEmail(from)}>`);
          }
          break;
        case 3: // STARTTLS response (220) -> Upgrade connection
          upgradeToTls();
          break;
        case 4: // AUTH LOGIN prompt (334) -> Send base64 user
          sendCmd(Buffer.from(user).toString('base64'));
          break;
        case 5: // Username base64 prompt (334) -> Send base64 pass
          sendCmd(Buffer.from(pass).toString('base64'));
          break;
        case 6: // Auth success (235) -> Send MAIL FROM
          sendCmd(`MAIL FROM:<${extractEmail(from)}>`);
          break;
        case 7: // MAIL FROM ok (250) -> Send RCPT TO for first recipient
          sendCmd(`RCPT TO:<${extractEmail(recipients[0])}>`);
          break;
        default:
          // Recipients loop
          const rcptIndex = step - 7;
          if (rcptIndex < recipients.length) {
            const nextRecipient = recipients[rcptIndex];
            sendCmd(`RCPT TO:<${extractEmail(nextRecipient)}>`);
          } else if (code === 250 && rcptIndex === recipients.length) {
            // All RCPT TO accepted -> Send DATA
            sendCmd('DATA');
          } else if (code === 354) {
            // DATA ready -> Send message payload
            sendCmd(mimePayload);
          } else if (code === 250) {
            // Message accepted -> Send QUIT
            sendCmd('QUIT');
            if (socket && !socket.destroyed) {
              socket.end();
            }
            resolve({ success: true, provider: 'SMTP' });
          }
          break;
      }
    };

    const connectOptions = { host, port, rejectUnauthorized: true };

    try {
      if (secure || port === 465) {
        socket = tls.connect(connectOptions, () => {
          isTlsUpgraded = true;
        });
      } else {
        socket = net.createConnection(connectOptions, () => {
          // Connected TCP
        });
      }

      socket.on('data', handleData);
      socket.on('error', (err) => {
        cleanup();
        reject(new Error(`SMTP Socket Error: ${err.message}`));
      });
      socket.setTimeout(10000, () => {
        cleanup();
        reject(new Error('SMTP Socket Timeout (10s)'));
      });
    } catch (err) {
      reject(err);
    }
  });
}

function extractEmail(input) {
  if (!input) return '';
  const match = input.match(/<([^>]+)>/);
  if (match) return match[1].trim();
  return input.trim();
}

