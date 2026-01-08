/**
 * CS2 LAN Match System - Queue System
 * 
 * Verwaltet:
 * - Spieler-Queue für Matches
 * - Ready-Check System
 * - Automatischer Match-Start bei 10 Spielern
 */

const { queryAll, queryOne, run, getConfigInt, getConfigBool } = require('../db');
const { updatePlayerStatus, getPlayer } = require('./auth');
const { 
    emitToPlayer, 
    emitToLobby, 
    sendSystemMessage, 
    broadcastOnlinePlayersUpdate,
    getIO 
} = require('./websocket');

// Queue-Status
const QUEUE_SIZE = 10; // Spieler für ein Match

/**
 * Initialisiert Queue-Events für einen Socket
 * @param {Socket} socket 
 */
function initQueueEvents(socket) {
    // Queue beitreten/verlassen
    socket.on('queue:toggle', () => handleQueueToggle(socket));
    
    // Explizit beitreten
    socket.on('queue:join', () => handleQueueJoin(socket));
    
    // Explizit verlassen
    socket.on('queue:leave', () => handleQueueLeave(socket));
}

/**
 * Toggle Queue-Status
 */
function handleQueueToggle(socket) {
    if (!socket.steamId) {
        socket.emit('queue:error', { error: 'Nicht authentifiziert' });
        return;
    }

    const player = getPlayer(socket.steamId);
    if (!player) {
        socket.emit('queue:error', { error: 'Spieler nicht gefunden' });
        return;
    }

    // Wenn bereits in Match, nicht erlauben
    if (player.status === 'in_match' || player.status === 'picking') {
        socket.emit('queue:error', { error: 'Du bist bereits in einem Match' });
        return;
    }

    // Toggle
    if (player.status === 'ready') {
        leaveQueue(socket.steamId);
        socket.emit('queue:status', { inQueue: false });
    } else {
        joinQueue(socket.steamId);
        socket.emit('queue:status', { inQueue: true });
    }

    // Allen Status-Update senden
    broadcastOnlinePlayersUpdate();

    // Prüfen ob Queue voll ist
    checkQueueFull();
}

/**
 * Queue beitreten Handler
 */
function handleQueueJoin(socket) {
    if (!socket.steamId) {
        socket.emit('queue:error', { error: 'Nicht authentifiziert' });
        return;
    }

    const player = getPlayer(socket.steamId);
    if (!player) return;

    if (player.status !== 'idle') {
        socket.emit('queue:error', { error: 'Du kannst der Queue nicht beitreten' });
        return;
    }

    joinQueue(socket.steamId);
    socket.emit('queue:status', { inQueue: true });
    broadcastOnlinePlayersUpdate();
    checkQueueFull();
}

/**
 * Queue verlassen Handler
 */
function handleQueueLeave(socket) {
    if (!socket.steamId) return;

    const player = getPlayer(socket.steamId);
    if (!player || player.status !== 'ready') return;

    leaveQueue(socket.steamId);
    socket.emit('queue:status', { inQueue: false });
    broadcastOnlinePlayersUpdate();
}

/**
 * Spieler zur Queue hinzufügen
 */
function joinQueue(steamId) {
    updatePlayerStatus(steamId, 'ready');
    
    // Queue-History
    run(`INSERT INTO queue_history (steam_id, action, created_at) 
         VALUES (?, 'ready', datetime('now'))`, [steamId]);

    const player = getPlayer(steamId);
    console.log(`[Queue] ${player?.nickname} ist der Queue beigetreten`);
}

/**
 * Spieler aus Queue entfernen
 */
function leaveQueue(steamId) {
    updatePlayerStatus(steamId, 'idle');
    
    // Queue-History
    run(`INSERT INTO queue_history (steam_id, action, created_at) 
         VALUES (?, 'unready', datetime('now'))`, [steamId]);

    const player = getPlayer(steamId);
    console.log(`[Queue] ${player?.nickname} hat die Queue verlassen`);
}

/**
 * Holt alle Spieler in der Queue
 */
function getQueuePlayers() {
    return queryAll(`
        SELECT * FROM players 
        WHERE status = 'ready' 
        ORDER BY last_seen ASC
    `);
}

/**
 * Prüft ob Queue voll ist und startet ggf. Match
 */
function checkQueueFull() {
    const queuePlayers = getQueuePlayers();
    
    if (queuePlayers.length >= QUEUE_SIZE) {
        console.log(`[Queue] Queue voll (${queuePlayers.length} Spieler) - Starte Match!`);
        
        // Die ersten 10 Spieler nehmen
        const matchPlayers = queuePlayers.slice(0, QUEUE_SIZE);
        
        // Match erstellen
        startMatch(matchPlayers);
    }
}

/**
 * Startet ein neues Match mit den gegebenen Spielern
 */
function startMatch(players) {
    // Captains bestimmen (2 höchste ELO)
    const sortedByElo = [...players].sort((a, b) => b.elo - a.elo);
    const captain1 = sortedByElo[0];
    const captain2 = sortedByElo[1];

    console.log(`[Match] Captains: ${captain1.nickname} (${captain1.elo}) vs ${captain2.nickname} (${captain2.elo})`);

    // Freien Server suchen (TODO: Später implementieren)
    // Für jetzt: null (kein Server zugewiesen)
    const serverId = null;

    // Match in DB erstellen
    run(`
        INSERT INTO matches (
            server_id,
            status,
            team1_captain_steam_id,
            team2_captain_steam_id,
            team1_name,
            team2_name,
            created_at
        ) VALUES (?, 'picking_teams', ?, ?, ?, ?, datetime('now'))
    `, [
        serverId,
        captain1.steam_id,
        captain2.steam_id,
        `Team ${captain1.nickname}`,
        `Team ${captain2.nickname}`
    ]);

    // Match ID holen (das letzte eingefügte Match)
    const lastMatch = queryOne('SELECT MAX(id) as id FROM matches');
    const matchId = lastMatch.id;
    console.log(`[Match] Match #${matchId} erstellt`);

    // Alle Spieler zum Match hinzufügen
    players.forEach((player, index) => {
        // Captains bekommen sofort ihr Team
        let team = null;
        let pickOrder = null;

        if (player.steam_id === captain1.steam_id) {
            team = 1;
            pickOrder = 0; // Captain wird nicht gepickt
        } else if (player.steam_id === captain2.steam_id) {
            team = 2;
            pickOrder = 0;
        }

        run(`
            INSERT INTO match_players (match_id, steam_id, team, pick_order)
            VALUES (?, ?, ?, ?)
        `, [matchId, player.steam_id, team, pickOrder]);

        // Status auf "picking" setzen
        updatePlayerStatus(player.steam_id, 'picking');
        
        // Match-ID beim Spieler speichern
        run(`UPDATE players SET current_match_id = ? WHERE steam_id = ?`,
            [matchId, player.steam_id]);

        // Queue-History
        run(`INSERT INTO queue_history (steam_id, action, match_id, created_at) 
             VALUES (?, 'matched', ?, datetime('now'))`, [player.steam_id, matchId]);
    });

    // System-Nachricht
    const playerNames = players.map(p => p.nickname).join(', ');
    sendSystemMessage(
        `🎮 Match #${matchId} gestartet! Spieler: ${playerNames}`,
        'match_start'
    );

    // Allen betroffenen Spielern mitteilen
    players.forEach(player => {
        emitToPlayer(player.steam_id, 'match:start', {
            matchId: matchId,
            players: players.map(p => ({
                steam_id: p.steam_id,
                nickname: p.nickname,
                elo: p.elo
            })),
            captains: {
                team1: {
                    steam_id: captain1.steam_id,
                    nickname: captain1.nickname,
                    elo: captain1.elo
                },
                team2: {
                    steam_id: captain2.steam_id,
                    nickname: captain2.nickname,
                    elo: captain2.elo
                }
            },
            isCaptain: player.steam_id === captain1.steam_id || player.steam_id === captain2.steam_id,
            yourTeam: player.steam_id === captain1.steam_id ? 1 : 
                      player.steam_id === captain2.steam_id ? 2 : null
        });
    });

    // Lobby-Update für alle
    broadcastOnlinePlayersUpdate();

    // Redirect-Signal an Match-Spieler
    setTimeout(() => {
        players.forEach(player => {
            emitToPlayer(player.steam_id, 'match:redirect', {
                matchId: matchId,
                url: `/match/${matchId}`
            });
        });

        // Draft automatisch starten
        const { startDraft } = require('./draft');
        startDraft(matchId);
    }, 2000);

    return matchId;
}

/**
 * Holt ein Match mit allen Details
 */
function getMatch(matchId) {
    return queryOne(`SELECT * FROM matches WHERE id = ?`, [matchId]);
}

/**
 * Holt alle Spieler eines Matches
 */
function getMatchPlayers(matchId) {
    return queryAll(`
        SELECT mp.*, p.nickname, p.elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ?
        ORDER BY mp.team, mp.pick_order
    `, [matchId]);
}

/**
 * Berechnet Team-Durchschnitts-ELO
 */
function getTeamAverageElo(matchId, team) {
    const result = queryOne(`
        SELECT AVG(p.elo) as avg_elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ? AND mp.team = ?
    `, [matchId, team]);
    
    return Math.round(result?.avg_elo || 0);
}

module.exports = {
    initQueueEvents,
    handleQueueToggle,
    handleQueueJoin,
    handleQueueLeave,
    joinQueue,
    leaveQueue,
    getQueuePlayers,
    checkQueueFull,
    startMatch,
    getMatch,
    getMatchPlayers,
    getTeamAverageElo,
    QUEUE_SIZE
};
