import http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { getDb } from './db/index.js';
import { seedIfEmpty } from './seed.js';
import { createApp } from './app.js';
import { verifyToken } from './middleware/auth.js';
import { cancelOrExpireReservation } from './services/ledgerService.js';

const PORT = Number(process.env.PORT || 4000);
const db = getDb();
seedIfEmpty(db);

const app = createApp({ db });
app.set('verifyTokenFn', verifyToken);
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: '*' }
});
app.set('io', io);

io.on('connection', (socket) => {
  socket.emit('connected', { message: 'ResQFood Real-Time Sync Active' });
});

// Periodic sweep for expired uncollected reservations
setInterval(() => {
  const nowIso = new Date().toISOString();
  const expired = db.prepare(`
    SELECT id FROM reservations
    WHERE status IN ('RESERVED', 'CONFIRMED') AND lease_expires_at <= ?
  `).all(nowIso);

  for (const r of expired) {
    try {
      const res = cancelOrExpireReservation(db, {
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
}, 15000);

server.listen(PORT, () => {
  console.log(`ResQFood API & Socket.IO server running on http://localhost:${PORT}`);
});
