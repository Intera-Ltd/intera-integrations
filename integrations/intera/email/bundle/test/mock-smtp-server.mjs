// Loopback mock SMTP server supporting Implicit TLS, STARTTLS upgrade,
// AUTH PLAIN / LOGIN / none, custom per-stage replies, and dot-unstuffing.
import net from 'node:net';
import tls from 'node:tls';

/**
 * Starts a loopback mock SMTP server on `127.0.0.1:0`.
 *
 * Options:
 * - `mode`: `'starttls' | 'tls' | 'plain'` (default `'starttls'`)
 * - `tls`: `{ key, cert }` required for `'tls'` and `'starttls'`
 * - `advertiseStarttls`: boolean (default `mode === 'starttls'`)
 * - `starttlsReply`: custom reply string for `STARTTLS` (e.g. `'454 4.7.0 TLS unavailable'`)
 * - `pipelinedAfterStarttls`: optional extra plaintext appended after `220 Ready`
 * - `authMechanisms`: array of advertised AUTH names after TLS (default `['PLAIN', 'LOGIN']`)
 * - `validCredentials`: `{ username, password }` or `null` to accept any
 * - `authFailReply`: custom failure reply when credentials don't match (or function `(u, p, raw) => string`)
 * - `greetingReply`: custom initial greeting (default `'220 smtp.example.test ESMTP Mock'`)
 * - `greetingDelayMs`: delay before sending greeting (for timeout tests)
 * - `onMailFrom`: `(address) => string | null`
 * - `onRcptTo`: `(address) => string | null`
 * - `onDataCmd`: `() => string | null`
 * - `onDataBody`: `(unstuffedRaw, wireRaw) => string | null`
 */
export async function startMockSmtpServer(options = {}) {
  const mode = options.mode ?? 'starttls';
  const advertiseStarttls = options.advertiseStarttls ?? mode === 'starttls';
  const authMechanisms = options.authMechanisms ?? ['PLAIN', 'LOGIN'];
  const sessions = [];
  const activeSockets = new Set();

  const handleConnection = (initialSocket, initiallyTls) => {
    const session = {
      tlsNegotiated: initiallyTls,
      commands: [],
      authMechanism: null,
      authUsername: null,
      authPassword: null,
      mailFrom: null,
      rcptTo: [],
      wireData: null,
      rawData: null,
    };
    sessions.push(session);
    attachProtocol(initialSocket, initiallyTls, session);
  };

  function attachProtocol(socket, isTls, session) {
    activeSockets.add(socket);
    socket.once('close', () => activeSockets.delete(socket));
    socket.on('error', () => {
      // Expected on abrupt client disconnects / TLS rejections during tests.
    });

    let buffer = '';
    let state = 'command'; // 'command' | 'auth_login_user' | 'auth_login_pass' | 'data'
    let dataLines = [];
    let pendingUser = '';

    const write = (line) => {
      if (!socket.destroyed) {
        socket.write(`${line}\r\n`);
      }
    };

    const sendGreeting = () => {
      if (socket.destroyed) return;
      const greeting = options.greetingReply ?? '220 smtp.example.test ESMTP Mock';
      write(greeting);
      if (greeting.startsWith('421')) {
        socket.end();
      }
    };

    if (!isTls || mode === 'tls') {
      if (options.greetingDelayMs > 0) {
        const timer = setTimeout(sendGreeting, options.greetingDelayMs);
        timer.unref?.();
        socket.once('close', () => clearTimeout(timer));
      } else {
        sendGreeting();
      }
    }

    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const idx = buffer.indexOf('\n');
        if (idx === -1) break;
        let line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (line.endsWith('\r')) {
          line = line.slice(0, -1);
        }

        if (state === 'data') {
          if (line === '.') {
            state = 'command';
            const wire = `${dataLines.join('\r\n')}\r\n`;
            const unstuffed = `${dataLines
              .map((l) => (l.startsWith('..') ? l.slice(1) : l))
              .join('\r\n')}\r\n`;
            session.wireData = wire;
            session.rawData = unstuffed;
            dataLines = [];
            const reply =
              options.onDataBody?.(unstuffed, wire) ?? '250 2.0.0 Ok: queued';
            write(reply);
            continue;
          }
          dataLines.push(line);
          continue;
        }

        if (state === 'auth_login_user') {
          pendingUser = Buffer.from(line.trim(), 'base64').toString('utf8');
          state = 'auth_login_pass';
          write('334 UGFzc3dvcmQ6'); // "Password:"
          continue;
        }

        if (state === 'auth_login_pass') {
          const password = Buffer.from(line.trim(), 'base64').toString('utf8');
          state = 'command';
          session.authMechanism = 'LOGIN';
          session.authUsername = pendingUser;
          session.authPassword = password;
          verifyAuth(pendingUser, password, line.trim(), write);
          continue;
        }

        session.commands.push(line);
        const upper = line.toUpperCase();

        if (upper.startsWith('EHLO ')) {
          const caps = ['250-smtp.example.test Hello'];
          if (!isTls && advertiseStarttls) {
            caps.push('250-STARTTLS');
          }
          if (isTls && authMechanisms.length > 0) {
            caps.push(`250-AUTH ${authMechanisms.join(' ')}`);
          }
          caps.push('250 ENHANCEDSTATUSCODES');
          for (const capLine of caps) {
            write(capLine);
          }
          continue;
        }

        if (upper === 'STARTTLS') {
          if (options.starttlsReply) {
            write(options.starttlsReply);
            continue;
          }
          socket.removeListener('data', onData);
          if (options.pipelinedAfterStarttls) {
            socket.write(
              `220 2.0.0 Ready to start TLS\r\n${options.pipelinedAfterStarttls}`,
            );
            continue;
          }
          socket.write('220 2.0.0 Ready to start TLS\r\n', () => {
            const tlsSocket = new tls.TLSSocket(socket, {
              isServer: true,
              key: options.tls.key,
              cert: options.tls.cert,
              minVersion: 'TLSv1.2',
            });
            session.tlsNegotiated = true;
            attachProtocol(tlsSocket, true, session);
          });
          return;
        }

        if (upper.startsWith('AUTH PLAIN ')) {
          const rawB64 = line.slice('AUTH PLAIN '.length).trim();
          const decoded = Buffer.from(rawB64, 'base64').toString('utf8');
          const parts = decoded.split('\0');
          const username = parts[1] ?? '';
          const password = parts[2] ?? '';
          session.authMechanism = 'PLAIN';
          session.authUsername = username;
          session.authPassword = password;
          verifyAuth(username, password, rawB64, write);
          continue;
        }

        if (upper === 'AUTH LOGIN') {
          state = 'auth_login_user';
          write('334 VXNlcm5hbWU6'); // "Username:"
          continue;
        }

        if (upper.startsWith('MAIL FROM:')) {
          const addr = extractAngleAddr(line.slice('MAIL FROM:'.length));
          session.mailFrom = addr;
          const reply = options.onMailFrom?.(addr) ?? '250 2.1.0 Ok';
          write(reply);
          continue;
        }

        if (upper.startsWith('RCPT TO:')) {
          const addr = extractAngleAddr(line.slice('RCPT TO:'.length));
          session.rcptTo.push(addr);
          const reply = options.onRcptTo?.(addr) ?? '250 2.1.5 Ok';
          write(reply);
          continue;
        }

        if (upper === 'DATA') {
          const reply =
            options.onDataCmd?.() ?? '354 End data with <CR><LF>.<CR><LF>';
          write(reply);
          if (reply.startsWith('354')) {
            state = 'data';
            dataLines = [];
          }
          continue;
        }

        if (upper === 'QUIT') {
          write('221 2.0.0 Bye');
          socket.end();
          continue;
        }

        write('502 5.5.2 Command not recognized');
      }
    };

    socket.on('data', onData);
  }

  function verifyAuth(username, password, rawB64, write) {
    if (options.validCredentials) {
      const ok =
        username === options.validCredentials.username &&
        password === options.validCredentials.password;
      if (!ok) {
        const failReply =
          typeof options.authFailReply === 'function'
            ? options.authFailReply(username, password, rawB64)
            : (options.authFailReply ??
              '535 5.7.8 Authentication credentials invalid');
        write(failReply);
        return;
      }
    }
    write('235 2.7.0 Authentication successful');
  }

  const server =
    mode === 'tls'
      ? tls.createServer(
          {
            key: options.tls.key,
            cert: options.tls.cert,
            minVersion: 'TLSv1.2',
          },
          (socket) => handleConnection(socket, true),
        )
      : net.createServer((socket) => handleConnection(socket, false));

  server.on('tlsClientError', () => {
    // Expected when testing rejected certificates or wrong-mode handshakes.
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    host: '127.0.0.1',
    port,
    sessions,
    async close() {
      for (const sock of activeSockets) {
        sock.destroy();
      }
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function extractAngleAddr(rest) {
  const match = /<([^>]*)>/.exec(rest.trim());
  return match ? match[1] : rest.trim();
}
