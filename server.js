const WebSocket = require('ws');
const http = require('http');

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS_PER_ROOM = 12;
const ROUND_DURATION_MS = 90 * 1000;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'online', activeRooms: rooms.size, totalPlayers: getTotalPlayers() }));
});

const wss = new WebSocket.Server({ server });
const rooms = new Map();
let roomCounter = 1;

function getTotalPlayers() {
  let count = 0;
  for (const room of rooms.values()) count += room.players.size;
  return count;
}

function findOrCreateRoom() {
  for (const [roomId, room] of rooms.entries()) {
    if (room.players.size < MAX_PLAYERS_PER_ROOM) return room;
  }
  const newRoomId = `room_${roomCounter++}`;
  const newRoom = { id: newRoomId, players: new Map(), roundStartTime: Date.now(), roundNumber: 1 };
  rooms.set(newRoomId, newRoom);
  return newRoom;
}

function broadcastToRoom(room, data, excludePlayerId = null) {
  const payload = JSON.stringify(data);
  for (const [id, player] of room.players.entries()) {
    if (id !== excludePlayerId && player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(payload);
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of rooms.entries()) {
    if (room.players.size === 0) { rooms.delete(roomId); continue; }
    if (now - room.roundStartTime >= ROUND_DURATION_MS) {
      room.roundNumber++;
      room.roundStartTime = now;
      broadcastToRoom(room, { type: 'ROUND_RESTART', roundNumber: room.roundNumber, playersCount: room.players.size });
    }
  }
}, 1000);

wss.on('connection', (ws) => {
  let currentRoom = null;
  let playerId = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (rawMessage) => {
    let msg;
    try { msg = JSON.parse(rawMessage); } catch (e) { return; }

    if (msg.type === 'JOIN') {
      playerId = msg.playerId || `p_${Math.random().toString(36).substr(2, 9)}`;
      currentRoom = findOrCreateRoom();
      const playerData = {
        id: playerId, name: String(msg.name || 'Player').slice(0, 16),
        carModel: msg.carModel || 'Azure Drifter', isReal: true,
        x: msg.x || 0, y: msg.y || 0, z: msg.z || 0, ry: msg.ry || 0, speed: 0, score: 0
      };
      currentRoom.players.set(playerId, { ws, state: playerData });
      const existingPlayers = Array.from(currentRoom.players.values()).map(p => p.state);
      ws.send(JSON.stringify({
        type: 'JOINED', roomId: currentRoom.id, playerId: playerId,
        timeLeft: Math.max(0, Math.floor((ROUND_DURATION_MS - (Date.now() - currentRoom.roundStartTime)) / 1000)),
        players: existingPlayers
      }));
      broadcastToRoom(currentRoom, { type: 'PLAYER_JOINED', player: playerData }, playerId);
    } else if (msg.type === 'UPDATE' && currentRoom && playerId) {
      const playerEntry = currentRoom.players.get(playerId);
      if (playerEntry) {
        Object.assign(playerEntry.state, { x: msg.x, y: msg.y, z: msg.z, ry: msg.ry, speed: msg.speed, score: msg.score });
        broadcastToRoom(currentRoom, {
          type: 'PLAYER_MOVED', id: playerId, x: msg.x, y: msg.y, z: msg.z, ry: msg.ry, speed: msg.speed, score: msg.score
        }, playerId);
      }
    }
  });

  ws.on('close', () => {
    if (currentRoom && playerId) {
      currentRoom.players.delete(playerId);
      broadcastToRoom(currentRoom, { type: 'PLAYER_LEFT', playerId: playerId });
      if (currentRoom.players.size === 0) rooms.delete(currentRoom.id);
    }
  });
});

setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

server.listen(PORT, () => console.log(`Turbo Drift Online Server running on port ${PORT}`));
