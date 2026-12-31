import 'dotenv/config';
import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { getDb } from './db/index.js';
import { seedIfEmpty } from './seed.js';
import { createApp } from './app.js';
import { verifyToken } from './middleware/auth.js';
import { cancelOrExpireReservation } from './services/ledgerService.js';

const PORT = Number(process.env.PORT || 4000);

async function start() {
  const db = await getDb();
  await seedIfEmpty(db);

  const app = createApp({ db });
  app.set('verifyTokenFn', verifyToken);
  const server = http.createServer(app);
  const allowedOrigins = (process.env.RESQFOOD_CLIENT_URL || 'https://resqfoodpro.vercel.app')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.push('http://localhost:5173', 'http://127.0.0.1:5173');
  }

  const io = new SocketIOServer(server, {
    cors: { origin: allowedOrigins, credentials: true }
  });
  app.set('io', io);

  // Authenticate every Socket.IO connection with JWT
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }
    try {
      socket.user = verifyToken(token);
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', async (socket) => {
    try {
      const u = socket.user;
      if (u.role === 'admin') {
        socket.join('role:admin');
      } else if (u.role === 'donor' || u.role === 'ngo') {
        const org = await db.queryOne('SELECT id FROM organisations WHERE user_id = ?', [u.id]);
        if (org) socket.join(`org:${org.id}`);
      } else if (u.role === 'volunteer') {
        const vol = await db.queryOne('SELECT id FROM volunteers WHERE user_id = ?', [u.id]);
        if (vol) socket.join(`vol:${vol.id}`);
      }
      socket.emit('connected', { message: 'ResQFood Real-Time Sync Active' });
    } catch {
      socket.disconnect(true);
    }
  });

  setInterval(async () => {
    try {
      const nowIso = new Date().toISOString();
      const expired = await db.queryAll(`
        SELECT id FROM reservations
        WHERE status IN ('RESERVED', 'CONFIRMED') AND lease_expires_at <= ?
      `, [nowIso]);

      for (const r of expired) {
        try {
          const res = await cancelOrExpireReservation(db, {
            reservationId: r.id,
            mode: 'EXPIRED',
            actorUserId: 'system',
            actorRole: 'system',
            reason: 'Reservation lease expired before collection'
          });
          io.emit('reservation:expired', res);
        } catch {
          // May be blocked if pickup code revocation is still pending; retry next sweep
        }
      }
    } catch {
      // ignore transient sweep error
    }
  }, 15000);

  server.listen(PORT, () => {
    console.log(`ResQFood API & Socket.IO server running on http://localhost:${PORT} (${db.dialect})`);
  });
}

start().catch((err) => {
  console.error('Failed to start ResQFood server:', err);
  process.exit(1);
});
