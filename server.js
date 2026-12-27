import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import OpenAI from 'openai';
import { createPoetryHandlers } from './poetry-api.js';
import { createRoomManager } from './game-of-life/server-rooms.js';

const app        = express();
const httpServer = createServer(app);

const ALLOWED_ORIGINS = [
  'https://ignasz.uk',
  'https://poemgenerator-492211.appspot.com',
  'http://localhost:8080',
  'http://127.0.0.1:5500',
];

const io = new Server(httpServer, {
  cors: { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
});

app.use(cors({ origin: ALLOWED_ORIGINS }));
app.use(express.json({ limit: '12kb' }));
app.use((err, _req, res, _next) => {
  // Do not pass syntax errors containing the request body to Express's logger.
  const status = err.status === 413 ? 413 : 400;
  res.status(status).json({ code: 'invalid_input', error: 'Invalid or oversized JSON.' });
});

// ── HTTP routes ───────────────────────────────────────────────────────────────

app.get('/', (_req, res) => {
  res.json({ status: 'ok', message: 'cypherpoem server is running',
    node: process.version, version: process.env.GAE_VERSION || 'local', livePoetry: poetry.enabled });
});

const poetry = createPoetryHandlers({
  createClient: options => new OpenAI(options),
});
function checkOrigin(req, res, next) {
  if (req.headers.origin && !ALLOWED_ORIGINS.includes(req.headers.origin)) {
    return res.status(403).json({ code: 'origin', error: 'Open this game on ignasz.uk.' });
  }
  next();
}
app.post('/generate-poem', checkOrigin, poetry.poem);
app.post('/api/generatePhrases', checkOrigin, poetry.phrases);

// ── Socket.io — Game of Life rooms ────────────────────────────────────────────

const rooms = createRoomManager();

io.on('connection', (socket) => {

  socket.on('createRoom', ({ settings, mode }) => {
    const { code, color } = rooms.createRoom(socket.id, settings, mode);
    socket.join(code);
    socket.emit('roomCreated', { code, color });
  });

  socket.on('joinRoom', ({ code }) => {
    const result = rooms.joinRoom(socket.id, code);
    if (result.error) { socket.emit('joinError', result.error); return; }

    socket.join(result.code);
    const room = rooms.getRoom(result.code);

    // Wire the coordinator's update hook to broadcast state to both players.
    room.coord.onUpdate(() => {
      io.to(result.code).emit('stateUpdate', rooms.getState(room));
    });

    // Tell each player their assigned colour and the authoritative settings.
    const payload = { settings: { ...room.coord.match.settings }, mode: room.mode };
    io.to(room.players.red).emit('gameStart', { ...payload, color: 'red' });
    socket.emit('gameStart', { ...payload, color: 'blue' });

    // Send the initial board state.
    io.to(result.code).emit('stateUpdate', rooms.getState(room));
  });

  socket.on('updateDraft', (positions) => {
    // onUpdate fires inside updateDraft, broadcasting stateUpdate automatically.
    rooms.updateDraft(socket.id, positions);
  });

  socket.on('setReady', ({ force } = {}) => {
    const result = rooms.setReady(socket.id, force ?? false);
    if (!result) return;
    if (!result.result.success) {
      socket.emit('validationError', result.result.errors.join('\n'));
    }
    // stateUpdate emitted via onUpdate inside coord.setReady.
  });

  socket.on('cancelReady', () => {
    // onUpdate fires inside cancelReady.
    rooms.cancelReady(socket.id);
  });

  socket.on('placeLiveCell', ({ row, col }) => {
    // onUpdate fires inside placeLiveCell (via coordinator._emit).
    rooms.placeLiveCell(socket.id, row, col);
  });

  socket.on('disconnect', () => {
    const result = rooms.disconnect(socket.id);
    if (!result) return;
    const otherColor    = result.disconnectedColor === 'red' ? 'blue' : 'red';
    const otherSocketId = result.room.players[otherColor];
    if (otherSocketId) io.to(otherSocketId).emit('opponentLeft');
  });
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 8080;
httpServer.listen(PORT, () => console.log(`Server listening on port ${httpServer.address().port}`));
