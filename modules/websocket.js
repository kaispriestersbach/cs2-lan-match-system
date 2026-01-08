/**
 * CS2 LAN Match System - WebSocket Handler
 * 
 * Verwaltet:
 * - Lobby-Verbindungen
 * - Chat-Nachrichten
 * - Online-Status der Spieler
 * - Real-time Updates
 */

const { Server } = require('socket.io');
const { queryAll, queryOne, run } = require('../db');
const { getPlayer, updatePlayerStatus, isValidNickname } = require('./auth');

// Aktive Verbindungen: Map<steamId, Set<socketId>>
const playerConnections = new Map();

// Socket.io Server Instanz
let io = null;

/**
 * Initialisiert den WebSocket-Server
 * @param {http.Server} server - HTTP Server
 * @returns {Server} Socket.io Server
 */
function initWebSocket(server) {
    io = new Server(server, {
        cors: {
            origin: "*",
            methods: ["GET", "POST"]
        },
        pingTimeout: 60000,
        pingInterval: 25000
    });

    io.on('connection', (socket) => {
        console.log(`[WS] Neue Verbindung: ${socket.id}`);

        // Spieler authentifizieren
        socket.on('auth', (data) => handleAuth(socket, data));

        // Chat-Nachricht senden
        socket.on('chat:send', (data) => handleChatMessage(socket, data));

        // Queue-Events (werden nach Auth initialisiert)
        socket.on('queue:toggle', () => {
            if (socket.steamId) {
                const { handleQueueToggle } = require('./queue');
                handleQueueToggle(socket);
            }
        });

        socket.on('queue:join', () => {
            if (socket.steamId) {
                const { handleQueueJoin } = require('./queue');
                handleQueueJoin(socket);
            }
        });

        socket.on('queue:leave', () => {
            if (socket.steamId) {
                const { handleQueueLeave } = require('./queue');
                handleQueueLeave(socket);
            }
        });

        // Draft-Events
        socket.on('draft:pick', (data) => {
            if (socket.steamId) {
                const { handleDraftPick } = require('./draft');
                handleDraftPick(socket, data);
            }
        });

        socket.on('draft:status', (data) => {
            if (socket.steamId) {
                const { getDraftState } = require('./draft');
                const state = getDraftState(data.matchId);
                if (state) {
                    socket.emit('draft:state', state);
                }
            }
        });

        // Veto-Events
        socket.on('veto:ban', (data) => {
            if (socket.steamId) {
                const { handleVetoBan } = require('./veto');
                handleVetoBan(socket, data);
            }
        });

        socket.on('veto:sidePick', (data) => {
            if (socket.steamId) {
                const { handleSidePick } = require('./veto');
                handleSidePick(socket, data);
            }
        });

        socket.on('veto:status', (data) => {
            if (socket.steamId) {
                const { getVetoState } = require('./veto');
                const state = getVetoState(data.matchId);
                if (state) {
                    socket.emit('veto:state', state);
                }
            }
        });

        // Verbindung getrennt
        socket.on('disconnect', () => handleDisconnect(socket));

        // Heartbeat für Online-Status
        socket.on('heartbeat', () => handleHeartbeat(socket));
    });

    // Periodische Cleanup-Aufgabe (alle 30 Sekunden)
    setInterval(cleanupInactivePlayers, 30000);

    console.log('[WS] WebSocket-Server initialisiert');
    return io;
}

/**
 * Authentifiziert einen Socket mit Spieler-Daten
 */
function handleAuth(socket, data) {
    const { steamId } = data;

    if (!steamId) {
        socket.emit('auth:error', { error: 'Keine SteamID angegeben' });
        return;
    }

    // Spieler aus DB laden
    const player = getPlayer(steamId);
    if (!player) {
        socket.emit('auth:error', { error: 'Spieler nicht gefunden' });
        return;
    }

    // Socket mit Spieler verknüpfen
    socket.steamId = steamId;
    socket.playerNickname = player.nickname;

    // Zu Spieler-Verbindungen hinzufügen
    if (!playerConnections.has(steamId)) {
        playerConnections.set(steamId, new Set());
    }
    playerConnections.get(steamId).add(socket.id);

    // Status auf idle setzen (falls offline)
    if (player.status === 'offline') {
        updatePlayerStatus(steamId, 'idle');
    }

    // Socket dem Lobby-Raum beitreten lassen
    socket.join('lobby');

    // Bestätigung senden
    socket.emit('auth:success', {
        player: {
            steam_id: player.steam_id,
            nickname: player.nickname,
            elo: player.elo,
            status: player.status === 'offline' ? 'idle' : player.status
        }
    });

    // Aktuelle Lobby-Daten senden
    sendLobbyUpdate(socket);

    // Chat-Historie senden (letzte 50 Nachrichten)
    const chatHistory = getChatHistory(50);
    socket.emit('chat:history', { messages: chatHistory });

    // Allen mitteilen, dass jemand online ist
    broadcastOnlinePlayersUpdate();

    console.log(`[WS] Spieler authentifiziert: ${player.nickname} (${steamId})`);
}

/**
 * Verarbeitet eingehende Chat-Nachrichten
 */
function handleChatMessage(socket, data) {
    if (!socket.steamId) {
        socket.emit('chat:error', { error: 'Nicht authentifiziert' });
        return;
    }

    const { message } = data;

    // Validierung
    if (!message || typeof message !== 'string') {
        return;
    }

    const trimmedMessage = message.trim();
    if (trimmedMessage.length === 0 || trimmedMessage.length > 500) {
        return;
    }

    // Spieler laden für aktuelle Daten
    const player = getPlayer(socket.steamId);
    if (!player) {
        socket.emit('chat:error', { error: 'Spieler nicht gefunden' });
        return;
    }

    // Nachricht in DB speichern
    const result = run(`
        INSERT INTO chat_messages (steam_id, nickname, message, message_type, created_at)
        VALUES (?, ?, ?, 'chat', datetime('now'))
    `, [socket.steamId, player.nickname, trimmedMessage]);

    // Nachricht an alle Lobby-Mitglieder senden
    const chatMessage = {
        id: result.lastInsertRowid,
        steam_id: socket.steamId,
        nickname: player.nickname,
        message: trimmedMessage,
        message_type: 'chat',
        elo: player.elo,
        created_at: new Date().toISOString()
    };

    io.to('lobby').emit('chat:message', chatMessage);
}

/**
 * Behandelt Verbindungstrennungen
 */
function handleDisconnect(socket) {
    console.log(`[WS] Verbindung getrennt: ${socket.id}`);

    if (!socket.steamId) return;

    const steamId = socket.steamId;
    const connections = playerConnections.get(steamId);

    if (connections) {
        connections.delete(socket.id);

        // Wenn keine Verbindungen mehr, Spieler offline setzen
        if (connections.size === 0) {
            playerConnections.delete(steamId);
            
            // Nur offline setzen wenn nicht in Match
            const player = getPlayer(steamId);
            if (player && player.status !== 'in_match') {
                updatePlayerStatus(steamId, 'offline');
                
                // System-Nachricht
                sendSystemMessage(`${socket.playerNickname} hat die Lobby verlassen`);
                
                // Online-Liste aktualisieren
                broadcastOnlinePlayersUpdate();
            }
        }
    }
}

/**
 * Heartbeat für Online-Status
 */
function handleHeartbeat(socket) {
    if (!socket.steamId) return;

    // last_seen aktualisieren
    run(`UPDATE players SET last_seen = datetime('now') WHERE steam_id = ?`, 
        [socket.steamId]);
}

/**
 * Bereinigt inaktive Spieler (keine Verbindung seit >60 Sekunden)
 */
function cleanupInactivePlayers() {
    const result = run(`
        UPDATE players 
        SET status = 'offline' 
        WHERE status NOT IN ('offline', 'in_match') 
        AND datetime(last_seen) < datetime('now', '-60 seconds')
    `);

    if (result.changes > 0) {
        console.log(`[WS] ${result.changes} inaktive Spieler auf offline gesetzt`);
        broadcastOnlinePlayersUpdate();
    }
}

/**
 * Sendet aktuelle Lobby-Daten an einen Socket
 */
function sendLobbyUpdate(socket) {
    const onlinePlayers = getOnlinePlayers();
    const queuePlayers = getQueuePlayers();

    socket.emit('lobby:update', {
        online: onlinePlayers,
        queue: queuePlayers,
        queueCount: queuePlayers.length
    });
}

/**
 * Sendet Online-Spieler-Update an alle
 */
function broadcastOnlinePlayersUpdate() {
    const onlinePlayers = getOnlinePlayers();
    const queuePlayers = getQueuePlayers();

    io.to('lobby').emit('lobby:update', {
        online: onlinePlayers,
        queue: queuePlayers,
        queueCount: queuePlayers.length
    });
}

/**
 * Sendet eine System-Nachricht an alle
 */
function sendSystemMessage(message, type = 'system') {
    const result = run(`
        INSERT INTO chat_messages (steam_id, nickname, message, message_type, created_at)
        VALUES ('SYSTEM', 'System', ?, ?, datetime('now'))
    `, [message, type]);

    const chatMessage = {
        id: result.lastInsertRowid,
        steam_id: 'SYSTEM',
        nickname: 'System',
        message: message,
        message_type: type,
        created_at: new Date().toISOString()
    };

    io.to('lobby').emit('chat:message', chatMessage);
}

/**
 * Holt Online-Spieler aus DB
 */
function getOnlinePlayers() {
    return queryAll(`
        SELECT steam_id, nickname, elo, status, last_seen
        FROM players 
        WHERE status != 'offline'
        ORDER BY elo DESC
    `);
}

/**
 * Holt Spieler in der Queue
 */
function getQueuePlayers() {
    return queryAll(`
        SELECT steam_id, nickname, elo, status, last_seen
        FROM players 
        WHERE status = 'ready'
        ORDER BY last_seen ASC
    `);
}

/**
 * Holt Chat-Historie
 */
function getChatHistory(limit = 50) {
    return queryAll(`
        SELECT cm.*, p.elo
        FROM chat_messages cm
        LEFT JOIN players p ON cm.steam_id = p.steam_id
        ORDER BY cm.id DESC
        LIMIT ?
    `, [limit]).reverse();
}

/**
 * Gibt die Socket.io Instanz zurück
 */
function getIO() {
    return io;
}

/**
 * Prüft ob ein Spieler online ist (hat aktive Verbindung)
 */
function isPlayerOnline(steamId) {
    const connections = playerConnections.get(steamId);
    return connections && connections.size > 0;
}

/**
 * Sendet Event an einen bestimmten Spieler
 */
function emitToPlayer(steamId, event, data) {
    const connections = playerConnections.get(steamId);
    if (connections) {
        connections.forEach(socketId => {
            io.to(socketId).emit(event, data);
        });
    }
}

/**
 * Sendet Event an alle in der Lobby
 */
function emitToLobby(event, data) {
    io.to('lobby').emit(event, data);
}

/**
 * Sendet Dashboard-Update an alle Clients
 */
function broadcastDashboardUpdate() {
    if (!io) return;

    const onlinePlayers = queryOne(`
        SELECT COUNT(*) as count FROM players WHERE status != 'offline'
    `)?.count || 0;

    const queuePlayers = queryOne(`
        SELECT COUNT(*) as count FROM players WHERE status = 'ready'
    `)?.count || 0;

    const activeMatches = queryOne(`
        SELECT COUNT(*) as count FROM matches 
        WHERE status IN ('picking_teams', 'picking_map', 'picking_side', 'warmup', 'knife', 'live', 'paused')
    `)?.count || 0;

    io.emit('dashboard:update', {
        onlinePlayers,
        queuePlayers,
        activeMatches
    });
}

module.exports = {
    initWebSocket,
    getIO,
    isPlayerOnline,
    emitToPlayer,
    emitToLobby,
    sendSystemMessage,
    broadcastOnlinePlayersUpdate,
    broadcastDashboardUpdate,
    getOnlinePlayers,
    getQueuePlayers,
    getChatHistory
};
