/**
 * CS2 LAN Match System - Draft System
 * 
 * Verwaltet:
 * - Team-Draft im Captain-Modus
 * - Pick-Reihenfolge: 1-2-2-2-2-1 (Captain1 pickt zuerst)
 * - Timeout-Handling für Picks
 * - Auto-Pick bei Timeout (optional)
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

// Pick-Reihenfolge: Team das picken darf für jeden Pick (1-8)
// Pick 1: Team 1, Pick 2-3: Team 2, Pick 4-5: Team 1, Pick 6-7: Team 2, Pick 8: Team 1
const PICK_ORDER = [1, 2, 2, 1, 1, 2, 2, 1];

// Aktive Draft-Timer: Map<matchId, timeoutId>
const draftTimers = new Map();

/**
 * Initialisiert Draft-Events für einen Socket
 * @param {Socket} socket 
 */
function initDraftEvents(socket) {
    // Spieler picken
    socket.on('draft:pick', (data) => handleDraftPick(socket, data));
    
    // Draft-Status anfordern
    socket.on('draft:status', (data) => handleDraftStatus(socket, data));
}

/**
 * Startet die Draft-Phase für ein Match
 * @param {number} matchId 
 */
function startDraft(matchId) {
    const match = getMatch(matchId);
    if (!match) {
        console.error(`[Draft] Match #${matchId} nicht gefunden`);
        return;
    }

    if (match.status !== 'picking_teams') {
        console.error(`[Draft] Match #${matchId} ist nicht im picking_teams Status`);
        return;
    }

    console.log(`[Draft] Starte Draft für Match #${matchId}`);

    // Münzwurf: Welches Team pickt zuerst (Team 1 = höhere ELO, pickt immer zuerst)
    // Optional: Echter Münzwurf
    const firstPickTeam = 1;

    // Match aktualisieren
    run(`UPDATE matches SET 
         current_pick_team = ?,
         current_pick_number = 1
         WHERE id = ?`, [firstPickTeam, matchId]);

    // Draft-Status an alle Match-Spieler senden
    broadcastDraftUpdate(matchId);

    // Timer starten
    startPickTimer(matchId);

    // System-Nachricht
    const captain = firstPickTeam === 1 ? 
        getPlayer(match.team1_captain_steam_id) : 
        getPlayer(match.team2_captain_steam_id);
    
    emitToMatchPlayers(matchId, 'draft:start', {
        matchId: matchId,
        firstPickTeam: firstPickTeam,
        captainNickname: captain?.nickname
    });
}

/**
 * Verarbeitet einen Pick
 */
function handleDraftPick(socket, data) {
    const { matchId, pickedSteamId } = data;

    if (!socket.steamId) {
        socket.emit('draft:error', { error: 'Nicht authentifiziert' });
        return;
    }

    const match = getMatch(matchId);
    if (!match) {
        socket.emit('draft:error', { error: 'Match nicht gefunden' });
        return;
    }

    if (match.status !== 'picking_teams') {
        socket.emit('draft:error', { error: 'Draft ist nicht aktiv' });
        return;
    }

    // Prüfen ob der Spieler Captain des aktuellen Pick-Teams ist
    const currentPickTeam = match.current_pick_team;
    const captainSteamId = currentPickTeam === 1 ? 
        match.team1_captain_steam_id : 
        match.team2_captain_steam_id;

    if (socket.steamId !== captainSteamId) {
        socket.emit('draft:error', { error: 'Du bist nicht dran mit Picken' });
        return;
    }

    // Prüfen ob der gepickte Spieler verfügbar ist
    const availablePlayers = getAvailablePlayers(matchId);
    const pickedPlayer = availablePlayers.find(p => p.steam_id === pickedSteamId);

    if (!pickedPlayer) {
        socket.emit('draft:error', { error: 'Spieler nicht verfügbar' });
        return;
    }

    // Pick durchführen
    executePick(matchId, currentPickTeam, pickedSteamId, match.current_pick_number);
}

/**
 * Führt einen Pick durch
 */
function executePick(matchId, team, pickedSteamId, pickNumber) {
    // Timer stoppen
    stopPickTimer(matchId);

    const pickedPlayer = getPlayer(pickedSteamId);
    console.log(`[Draft] Match #${matchId}: Team ${team} pickt ${pickedPlayer?.nickname} (Pick #${pickNumber})`);

    // Spieler dem Team zuweisen
    run(`UPDATE match_players SET 
         team = ?,
         pick_order = ?
         WHERE match_id = ? AND steam_id = ?`,
        [team, pickNumber, matchId, pickedSteamId]);

    // Pick-Event an alle senden
    emitToMatchPlayers(matchId, 'draft:picked', {
        matchId: matchId,
        team: team,
        pickedPlayer: {
            steam_id: pickedSteamId,
            nickname: pickedPlayer?.nickname,
            elo: pickedPlayer?.elo
        },
        pickNumber: pickNumber
    });

    // Prüfen ob Draft fertig ist (8 Picks = alle 8 Nicht-Captains gepickt)
    if (pickNumber >= 8) {
        finishDraft(matchId);
        return;
    }

    // Nächster Pick
    const nextPickNumber = pickNumber + 1;
    const nextPickTeam = PICK_ORDER[nextPickNumber - 1]; // Array ist 0-indiziert

    run(`UPDATE matches SET 
         current_pick_team = ?,
         current_pick_number = ?
         WHERE id = ?`, [nextPickTeam, nextPickNumber, matchId]);

    // Update senden
    broadcastDraftUpdate(matchId);

    // Neuen Timer starten
    startPickTimer(matchId);
}

/**
 * Beendet die Draft-Phase
 */
function finishDraft(matchId) {
    console.log(`[Draft] Match #${matchId}: Draft abgeschlossen`);

    // Timer stoppen
    stopPickTimer(matchId);

    // Match-Status auf Map-Veto setzen
    run(`UPDATE matches SET 
         status = 'picking_map',
         current_pick_team = NULL,
         current_pick_number = 0
         WHERE id = ?`, [matchId]);

    // Teams anzeigen
    const team1 = getTeamPlayers(matchId, 1);
    const team2 = getTeamPlayers(matchId, 2);

    console.log(`[Draft] Team 1: ${team1.map(p => p.nickname).join(', ')}`);
    console.log(`[Draft] Team 2: ${team2.map(p => p.nickname).join(', ')}`);

    // Event an alle senden
    emitToMatchPlayers(matchId, 'draft:complete', {
        matchId: matchId,
        teams: {
            team1: team1.map(p => ({
                steam_id: p.steam_id,
                nickname: p.nickname,
                elo: p.elo,
                isCaptain: p.pick_order === 0
            })),
            team2: team2.map(p => ({
                steam_id: p.steam_id,
                nickname: p.nickname,
                elo: p.elo,
                isCaptain: p.pick_order === 0
            }))
        }
    });

    // Kurze Verzögerung, dann zur Map-Veto Phase
    setTimeout(() => {
        emitToMatchPlayers(matchId, 'match:phaseChange', {
            matchId: matchId,
            phase: 'picking_map',
            redirectUrl: `/match/${matchId}/veto`
        });

        // Veto automatisch starten
        const { startVeto } = require('./veto');
        startVeto(matchId);
    }, 3000);
}

/**
 * Startet den Pick-Timer
 */
function startPickTimer(matchId) {
    const timeoutSeconds = getConfigInt('pick_timeout', 30);
    
    console.log(`[Draft] Match #${matchId}: Timer gestartet (${timeoutSeconds}s)`);

    // Deadline setzen
    const deadline = new Date(Date.now() + timeoutSeconds * 1000);
    
    // Timer an Clients senden
    emitToMatchPlayers(matchId, 'draft:timer', {
        matchId: matchId,
        deadline: deadline.toISOString(),
        secondsRemaining: timeoutSeconds
    });

    // Server-seitiger Timer
    const timerId = setTimeout(() => {
        handlePickTimeout(matchId);
    }, timeoutSeconds * 1000);

    draftTimers.set(matchId, timerId);
}

/**
 * Stoppt den Pick-Timer
 */
function stopPickTimer(matchId) {
    const timerId = draftTimers.get(matchId);
    if (timerId) {
        clearTimeout(timerId);
        draftTimers.delete(matchId);
    }
}

/**
 * Behandelt einen Pick-Timeout
 */
function handlePickTimeout(matchId) {
    console.log(`[Draft] Match #${matchId}: Pick-Timeout!`);

    const match = getMatch(matchId);
    if (!match || match.status !== 'picking_teams') {
        return;
    }

    const autoPickEnabled = getConfigBool('auto_pick_enabled', true);

    if (autoPickEnabled) {
        // Auto-Pick: Zufälligen verfügbaren Spieler wählen
        const availablePlayers = getAvailablePlayers(matchId);
        if (availablePlayers.length > 0) {
            // Zufälligen Spieler wählen
            const randomIndex = Math.floor(Math.random() * availablePlayers.length);
            const randomPlayer = availablePlayers[randomIndex];

            console.log(`[Draft] Auto-Pick: ${randomPlayer.nickname}`);

            emitToMatchPlayers(matchId, 'draft:autoPick', {
                matchId: matchId,
                message: `Timeout! Auto-Pick: ${randomPlayer.nickname}`
            });

            executePick(matchId, match.current_pick_team, randomPlayer.steam_id, match.current_pick_number);
        }
    } else {
        // Kein Auto-Pick: Warnung senden und Timer neu starten
        emitToMatchPlayers(matchId, 'draft:timeoutWarning', {
            matchId: matchId,
            message: 'Pick-Timeout! Bitte wähle einen Spieler.'
        });

        // Timer neu starten (mit kürzerer Zeit)
        startPickTimer(matchId);
    }
}

/**
 * Sendet Draft-Status an einen Socket
 */
function handleDraftStatus(socket, data) {
    const { matchId } = data;

    const match = getMatch(matchId);
    if (!match) {
        socket.emit('draft:error', { error: 'Match nicht gefunden' });
        return;
    }

    const draftState = getDraftState(matchId);
    socket.emit('draft:state', draftState);
}

/**
 * Holt den kompletten Draft-State
 */
function getDraftState(matchId) {
    const match = getMatch(matchId);
    if (!match) return null;

    const allPlayers = getMatchPlayers(matchId);
    const team1 = allPlayers.filter(p => p.team === 1);
    const team2 = allPlayers.filter(p => p.team === 2);
    const available = allPlayers.filter(p => p.team === null);

    const captain1 = getPlayer(match.team1_captain_steam_id);
    const captain2 = getPlayer(match.team2_captain_steam_id);

    return {
        matchId: matchId,
        status: match.status,
        currentPickTeam: match.current_pick_team,
        currentPickNumber: match.current_pick_number,
        pickOrder: PICK_ORDER,
        captains: {
            team1: {
                steam_id: captain1?.steam_id,
                nickname: captain1?.nickname,
                elo: captain1?.elo
            },
            team2: {
                steam_id: captain2?.steam_id,
                nickname: captain2?.nickname,
                elo: captain2?.elo
            }
        },
        teams: {
            team1: team1.map(p => ({
                steam_id: p.steam_id,
                nickname: p.nickname,
                elo: p.elo,
                pickOrder: p.pick_order
            })),
            team2: team2.map(p => ({
                steam_id: p.steam_id,
                nickname: p.nickname,
                elo: p.elo,
                pickOrder: p.pick_order
            }))
        },
        availablePlayers: available.map(p => ({
            steam_id: p.steam_id,
            nickname: p.nickname,
            elo: p.elo
        })),
        teamNames: {
            team1: match.team1_name,
            team2: match.team2_name
        }
    };
}

/**
 * Sendet Draft-Update an alle Match-Spieler
 */
function broadcastDraftUpdate(matchId) {
    const draftState = getDraftState(matchId);
    emitToMatchPlayers(matchId, 'draft:update', draftState);
}

/**
 * Holt ein Match
 */
function getMatch(matchId) {
    return queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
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
 * Holt verfügbare (noch nicht gepickte) Spieler
 */
function getAvailablePlayers(matchId) {
    return queryAll(`
        SELECT mp.*, p.nickname, p.elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ? AND mp.team IS NULL
        ORDER BY p.elo DESC
    `, [matchId]);
}

/**
 * Holt Spieler eines Teams
 */
function getTeamPlayers(matchId, team) {
    return queryAll(`
        SELECT mp.*, p.nickname, p.elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ? AND mp.team = ?
        ORDER BY mp.pick_order
    `, [matchId, team]);
}

/**
 * Sendet Event an alle Spieler eines Matches
 */
function emitToMatchPlayers(matchId, event, data) {
    const players = getMatchPlayers(matchId);
    const io = getIO();
    
    if (!io) {
        console.warn('[Draft] WebSocket nicht initialisiert');
        return;
    }

    players.forEach(player => {
        emitToPlayer(player.steam_id, event, data);
    });
}

/**
 * Prüft ob ein Spieler Captain ist
 */
function isCaptain(matchId, steamId) {
    const match = getMatch(matchId);
    if (!match) return false;
    return match.team1_captain_steam_id === steamId || 
           match.team2_captain_steam_id === steamId;
}

/**
 * Holt das Team eines Captains
 */
function getCaptainTeam(matchId, steamId) {
    const match = getMatch(matchId);
    if (!match) return null;
    if (match.team1_captain_steam_id === steamId) return 1;
    if (match.team2_captain_steam_id === steamId) return 2;
    return null;
}

module.exports = {
    initDraftEvents,
    startDraft,
    handleDraftPick,
    executePick,
    finishDraft,
    getDraftState,
    broadcastDraftUpdate,
    getMatch,
    getMatchPlayers,
    getAvailablePlayers,
    getTeamPlayers,
    emitToMatchPlayers,
    isCaptain,
    getCaptainTeam,
    PICK_ORDER
};
