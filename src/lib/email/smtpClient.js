/**
 * Native Socket-based SMTP Client
 * Implements real RFC 5321 / RFC 5322 SMTP client transmission over TLS/TCP sockets
 * using Node.js built-in 'tls' and 'net' modules (zero external dependencies).
 */

import tls from 'node:tls';
import net from 'node:net';

/**
 * Sends a real email over SMTP socket connection.
 */
export async function sendSmtpEmail({ smtp, from, recipients, subject, html }) {
  const { host, port, user, pass, secure } = smtp;
  if (!host) {
    throw new Error('SMTP host is missing in configuration.');
  }

  return new Promise((resolve, reject) => {
    let socket;
    let step = 0;
    let buffer = '';

    const toHeader = recipients.join(', ');
    const mimeMessage = [
      `From: ${from}`,
      `To: ${toHeader}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      html,
      '.',
    ].join('\r\n');

    const handleData = (data) => {
      buffer += data.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() || ''; // Keep incomplete trailing line in buffer

      for (const line of lines) {
        if (!line) continue;
        const statusCode = Number.parseInt(line.slice(0, 3), 10);

        if (statusCode >= 400) {
          socket.destroy();
          return reject(new Error(`SMTP Error (${statusCode}): ${line.slice(4)}`));
        }

        // Multi-line SMTP responses have a dash (e.g. 250-SIZE); wait for final space line (e.g. 250 OK)
        if (line.charAt(3) === '-') continue;

        processStep(statusCode);
      }
    };

    const sendCmd = (cmd) => {
      socket.write(`${cmd}\r\n`);
    };

    const processStep = (code) => {
      step++;
      switch (step) {
        case 1: // Connected, greeting received (220)
          sendCmd(`EHLO ${net.isIP(host) ? host : 'localhost'}`);
          break;
        case 2: // EHLO response (250)
          if (user && pass) {
            sendCmd('AUTH LOGIN');
          } else {
            step = 4; // Skip AUTH
            sendCmd(`MAIL FROM:<${extractEmail(from)}>`);
          }
          break;
        case 3: // AUTH LOGIN response (334) -> Send base64 user
          sendCmd(Buffer.from(user).toString('base64'));
          break;
        case 4: // Username base64 response (334) -> Send base64 pass
          sendCmd(Buffer.from(pass).toString('base64'));
          break;
        case 5: // Auth success (235) -> Send MAIL FROM
          sendCmd(`MAIL FROM:<${extractEmail(from)}>`);
          break;
        case 6: // MAIL FROM ok (250) -> Send RCPT TO for first recipient
          sendCmd(`RCPT TO:<${extractEmail(recipients[0])}>`);
          break;
        default:
          // Recipients loop
          if (step - 6 < recipients.length) {
            const nextRecipient = recipients[step - 6];
            sendCmd(`RCPT TO:<${extractEmail(nextRecipient)}>`);
          } else if (code === 250 && step - 6 === recipients.length) {
            // All RCPT TO accepted -> Send DATA
            sendCmd('DATA');
          } else if (code === 354) {
            // DATA ready -> Send message payload
            sendCmd(mimeMessage);
          } else if (code === 250) {
            // Message accepted -> Send QUIT
            sendCmd('QUIT');
            socket.end();
            resolve({ success: true, provider: 'SMTP' });
          }
          break;
      }
    };

    const connectOptions = { host, port, rejectUnauthorized: false };

    try {
      if (secure || port === 465) {
        socket = tls.connect(connectOptions, () => {
          // Connected TLS
        });
      } else {
        socket = net.createConnection(connectOptions, () => {
          // Connected TCP
        });
      }

      socket.on('data', handleData);
      socket.on('error', (err) => {
        reject(new Error(`SMTP Socket Error: ${err.message}`));
      });
      socket.setTimeout(10000, () => {
        socket.destroy();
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
