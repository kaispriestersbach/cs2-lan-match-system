/**
 * CS2 LAN Match System - Veto System
 * 
 * CS2 Premier Map-Veto:
 * 1. Münzwurf bestimmt wer zuerst bannt
 * 2. Abwechselnd 6 Maps bannen (Team A, B, A, B, A, B)
 * 3. Letzte Map wird gespielt
 * 4. Team das zuletzt gebannt hat wählt die Startseite
 */

const { queryAll, queryOne, run, getConfigInt } = require('../db');
const { getPlayer } = require('./auth');
const { 
    emitToPlayer, 
    getIO 
} = require('./websocket');
const { getMatch, getMatchPlayers, emitToMatchPlayers } = require('./draft');

// Aktive Veto-Timer: Map<matchId, timeoutId>
const vetoTimers = new Map();

/**
 * Startet die Veto-Phase für ein Match
 * @param {number} matchId 
 */
function startVeto(matchId) {
    const match = getMatch(matchId);
    if (!match) {
        console.error(`[Veto] Match #${matchId} nicht gefunden`);
        return;
    }

    if (match.status !== 'picking_map') {
        console.error(`[Veto] Match #${matchId} ist nicht im picking_map Status`);
        return;
    }

    console.log(`[Veto] Starte Veto für Match #${matchId}`);

    // Münzwurf: Welches Team bannt zuerst
    const coinWinner = Math.random() < 0.5 ? 1 : 2;
    
    console.log(`[Veto] Münzwurf: Team ${coinWinner} beginnt mit Bannen`);

    // Match aktualisieren
    run(`UPDATE matches SET 
         veto_coin_winner = ?,
         current_pick_team = ?,
         current_pick_number = 1
         WHERE id = ?`, [coinWinner, coinWinner, matchId]);

    // Veto-Status an alle Match-Spieler senden
    broadcastVetoUpdate(matchId);

    // Timer starten
    startVetoTimer(matchId);

    // Event senden
    const captain = coinWinner === 1 ? 
        getPlayer(match.team1_captain_steam_id) : 
        getPlayer(match.team2_captain_steam_id);

    emitToMatchPlayers(matchId, 'veto:start', {
        matchId: matchId,
        coinWinner: coinWinner,
        firstBanTeam: coinWinner,
        captainNickname: captain?.nickname
    });
}

/**
 * Verarbeitet einen Ban
 */
function handleVetoBan(socket, data) {
    const { matchId, mapName } = data;

    if (!socket.steamId) {
        socket.emit('veto:error', { error: 'Nicht authentifiziert' });
        return;
    }

    const match = getMatch(matchId);
    if (!match) {
        socket.emit('veto:error', { error: 'Match nicht gefunden' });
        return;
    }

    if (match.status !== 'picking_map') {
        socket.emit('veto:error', { error: 'Veto ist nicht aktiv' });
        return;
    }

    // Prüfen ob der Spieler Captain des aktuellen Teams ist
    const currentTeam = match.current_pick_team;
    const captainSteamId = currentTeam === 1 ? 
        match.team1_captain_steam_id : 
        match.team2_captain_steam_id;

    if (socket.steamId !== captainSteamId) {
        socket.emit('veto:error', { error: 'Du bist nicht dran mit Bannen' });
        return;
    }

    // Prüfen ob die Map verfügbar ist
    const availableMaps = getAvailableMaps(matchId);
    const mapToBan = availableMaps.find(m => m.map_name === mapName);

    if (!mapToBan) {
        socket.emit('veto:error', { error: 'Map nicht verfügbar' });
        return;
    }

    // Ban durchführen
    executeBan(matchId, currentTeam, mapName, match.current_pick_number);
}

/**
 * Führt einen Ban durch
 */
function executeBan(matchId, team, mapName, banNumber) {
    // Timer stoppen
    stopVetoTimer(matchId);

    console.log(`[Veto] Match #${matchId}: Team ${team} bannt ${mapName} (Ban #${banNumber})`);

    // Ban in DB speichern
    run(`INSERT INTO match_vetos (match_id, team, map_name, action, veto_order, created_at)
         VALUES (?, ?, ?, 'ban', ?, datetime('now'))`,
        [matchId, team, mapName, banNumber]);

    // Event an alle senden
    emitToMatchPlayers(matchId, 'veto:banned', {
        matchId: matchId,
        team: team,
        mapName: mapName,
        banNumber: banNumber
    });

    // Prüfen ob Veto fertig ist (6 Bans = 1 Map übrig)
    const availableMaps = getAvailableMaps(matchId);
    
    if (availableMaps.length === 1) {
        // Letzte Map ist die gespielte Map
        const finalMap = availableMaps[0].map_name;
        finishVeto(matchId, finalMap, team);
        return;
    }

    // Nächster Ban
    const nextBanNumber = banNumber + 1;
    // Abwechselnd: 1,2,1,2,1,2
    const nextTeam = team === 1 ? 2 : 1;

    run(`UPDATE matches SET 
         current_pick_team = ?,
         current_pick_number = ?
         WHERE id = ?`, [nextTeam, nextBanNumber, matchId]);

    // Update senden
    broadcastVetoUpdate(matchId);

    // Neuen Timer starten
    startVetoTimer(matchId);
}

/**
 * Verarbeitet die Seitenwahl
 */
function handleSidePick(socket, data) {
    const { matchId, side } = data;

    if (!socket.steamId) {
        socket.emit('veto:error', { error: 'Nicht authentifiziert' });
        return;
    }

    if (side !== 'ct' && side !== 't') {
        socket.emit('veto:error', { error: 'Ungültige Seite' });
        return;
    }

    const match = getMatch(matchId);
    if (!match) {
        socket.emit('veto:error', { error: 'Match nicht gefunden' });
        return;
    }

    if (match.status !== 'picking_side') {
        socket.emit('veto:error', { error: 'Seitenwahl ist nicht aktiv' });
        return;
    }

    // Prüfen ob der Spieler Captain des wählenden Teams ist
    const pickingTeam = match.current_pick_team;
    const captainSteamId = pickingTeam === 1 ? 
        match.team1_captain_steam_id : 
        match.team2_captain_steam_id;

    if (socket.steamId !== captainSteamId) {
        socket.emit('veto:error', { error: 'Du bist nicht dran mit der Seitenwahl' });
        return;
    }

    // Seitenwahl durchführen
    executeSidePick(matchId, pickingTeam, side);
}

/**
 * Führt die Seitenwahl durch
 */
function executeSidePick(matchId, team, side) {
    stopVetoTimer(matchId);

    console.log(`[Veto] Match #${matchId}: Team ${team} wählt ${side.toUpperCase()}`);

    // Team 1 Startseite bestimmen
    // Wenn Team 1 wählt und CT nimmt → team1_start_side = 'ct'
    // Wenn Team 2 wählt und CT nimmt → team1_start_side = 't' (Team 1 ist dann T)
    let team1StartSide;
    if (team === 1) {
        team1StartSide = side;
    } else {
        team1StartSide = side === 'ct' ? 't' : 'ct';
    }

    // Seitenwahl in Veto-History speichern
    run(`INSERT INTO match_vetos (match_id, team, map_name, action, veto_order, created_at)
         VALUES (?, ?, '', ?, 7, datetime('now'))`,
        [matchId, team, `side_${side}`]);

    // Match aktualisieren
    run(`UPDATE matches SET 
         team1_start_side = ?,
         status = 'warmup',
         current_pick_team = NULL,
         current_pick_number = 0
         WHERE id = ?`, [team1StartSide, matchId]);

    // Event senden
    emitToMatchPlayers(matchId, 'veto:sideSelected', {
        matchId: matchId,
        team: team,
        side: side,
        team1StartSide: team1StartSide
    });

    // Veto abgeschlossen
    const match = getMatch(matchId);
    emitToMatchPlayers(matchId, 'veto:complete', {
        matchId: matchId,
        map: match.map,
        team1StartSide: team1StartSide,
        teams: {
            team1: match.team1_name,
            team2: match.team2_name
        }
    });

    console.log(`[Veto] Match #${matchId}: Veto abgeschlossen - Map: ${match.map}, Team 1 startet als ${team1StartSide.toUpperCase()}`);

    // Kurze Verzögerung, dann zum Match
    setTimeout(() => {
        emitToMatchPlayers(matchId, 'match:phaseChange', {
            matchId: matchId,
            phase: 'warmup',
            redirectUrl: `/match/${matchId}/live`
        });
    }, 3000);
}

/**
 * Beendet die Ban-Phase und startet Seitenwahl
 */
function finishVeto(matchId, finalMap, lastBanTeam) {
    console.log(`[Veto] Match #${matchId}: Map ausgewählt - ${finalMap}`);

    // Map setzen
    run(`UPDATE matches SET 
         map = ?,
         status = 'picking_side',
         current_pick_team = ?
         WHERE id = ?`, [finalMap, lastBanTeam, matchId]);

    // Final-Map in Veto-History (als "pick")
    run(`INSERT INTO match_vetos (match_id, team, map_name, action, veto_order, created_at)
         VALUES (?, 0, ?, 'pick', 7, datetime('now'))`,
        [matchId, finalMap]);

    // Event senden
    emitToMatchPlayers(matchId, 'veto:mapSelected', {
        matchId: matchId,
        map: finalMap,
        sidePickTeam: lastBanTeam
    });

    // Update senden
    broadcastVetoUpdate(matchId);

    // Timer für Seitenwahl starten
    startVetoTimer(matchId);
}

/**
 * Startet den Veto-Timer
 */
function startVetoTimer(matchId) {
    const timeoutSeconds = getConfigInt('pick_timeout', 30);
    
    console.log(`[Veto] Match #${matchId}: Timer gestartet (${timeoutSeconds}s)`);

    const deadline = new Date(Date.now() + timeoutSeconds * 1000);
    
    emitToMatchPlayers(matchId, 'veto:timer', {
        matchId: matchId,
        deadline: deadline.toISOString(),
        secondsRemaining: timeoutSeconds
    });

    const timerId = setTimeout(() => {
        handleVetoTimeout(matchId);
    }, timeoutSeconds * 1000);

    vetoTimers.set(matchId, timerId);
}

/**
 * Stoppt den Veto-Timer
 */
function stopVetoTimer(matchId) {
    const timerId = vetoTimers.get(matchId);
    if (timerId) {
        clearTimeout(timerId);
        vetoTimers.delete(matchId);
    }
}

/**
 * Behandelt einen Veto-Timeout
 */
function handleVetoTimeout(matchId) {
    console.log(`[Veto] Match #${matchId}: Timeout!`);

    const match = getMatch(matchId);
    if (!match) return;

    if (match.status === 'picking_map') {
        // Auto-Ban: Zufällige verfügbare Map bannen
        const availableMaps = getAvailableMaps(matchId);
        if (availableMaps.length > 1) {
            const randomIndex = Math.floor(Math.random() * availableMaps.length);
            const randomMap = availableMaps[randomIndex];

            console.log(`[Veto] Auto-Ban: ${randomMap.map_name}`);

            emitToMatchPlayers(matchId, 'veto:autoBan', {
                matchId: matchId,
                message: `Timeout! Auto-Ban: ${randomMap.display_name}`
            });

            executeBan(matchId, match.current_pick_team, randomMap.map_name, match.current_pick_number);
        }
    } else if (match.status === 'picking_side') {
        // Auto-Seitenwahl: Zufällig
        const randomSide = Math.random() < 0.5 ? 'ct' : 't';

        console.log(`[Veto] Auto-Seitenwahl: ${randomSide.toUpperCase()}`);

        emitToMatchPlayers(matchId, 'veto:autoSide', {
            matchId: matchId,
            message: `Timeout! Auto-Seitenwahl: ${randomSide.toUpperCase()}`
        });

        executeSidePick(matchId, match.current_pick_team, randomSide);
    }
}

/**
 * Holt den Veto-State
 */
function getVetoState(matchId) {
    const match = getMatch(matchId);
    if (!match) return null;

    const allMaps = getAllMaps();
    const bannedMaps = getBannedMaps(matchId);
    const bannedMapNames = bannedMaps.map(v => v.map_name);
    
    const availableMaps = allMaps.filter(m => !bannedMapNames.includes(m.map_name));

    const captain1 = getPlayer(match.team1_captain_steam_id);
    const captain2 = getPlayer(match.team2_captain_steam_id);

    return {
        matchId: matchId,
        status: match.status,
        coinWinner: match.veto_coin_winner,
        currentTeam: match.current_pick_team,
        currentBanNumber: match.current_pick_number,
        selectedMap: match.map,
        team1StartSide: match.team1_start_side,
        captains: {
            team1: {
                steam_id: captain1?.steam_id,
                nickname: captain1?.nickname
            },
            team2: {
                steam_id: captain2?.steam_id,
                nickname: captain2?.nickname
            }
        },
        teamNames: {
            team1: match.team1_name,
            team2: match.team2_name
        },
        allMaps: allMaps.map(m => ({
            map_name: m.map_name,
            display_name: m.display_name,
            image_url: m.image_url
        })),
        availableMaps: availableMaps.map(m => ({
            map_name: m.map_name,
            display_name: m.display_name,
            image_url: m.image_url
        })),
        bannedMaps: bannedMaps.map(v => ({
            map_name: v.map_name,
            team: v.team,
            banNumber: v.veto_order
        })),
        vetoHistory: getVetoHistory(matchId)
    };
}

/**
 * Sendet Veto-Update an alle Match-Spieler
 */
function broadcastVetoUpdate(matchId) {
    const vetoState = getVetoState(matchId);
    emitToMatchPlayers(matchId, 'veto:update', vetoState);
}

/**
 * Holt alle aktivierten Maps
 */
function getAllMaps() {
    return queryAll(`
        SELECT * FROM map_pool 
        WHERE enabled = 1 
        ORDER BY sort_order
    `);
}

/**
 * Holt verfügbare (nicht gebannte) Maps
 */
function getAvailableMaps(matchId) {
    return queryAll(`
        SELECT mp.* FROM map_pool mp
        WHERE mp.enabled = 1
        AND mp.map_name NOT IN (
            SELECT map_name FROM match_vetos 
            WHERE match_id = ? AND action = 'ban'
        )
        ORDER BY mp.sort_order
    `, [matchId]);
}

/**
 * Holt gebannte Maps für ein Match
 */
function getBannedMaps(matchId) {
    return queryAll(`
        SELECT * FROM match_vetos 
        WHERE match_id = ? AND action = 'ban'
        ORDER BY veto_order
    `, [matchId]);
}

/**
 * Holt die komplette Veto-History
 */
function getVetoHistory(matchId) {
    return queryAll(`
        SELECT mv.*, mp.display_name
        FROM match_vetos mv
        LEFT JOIN map_pool mp ON mv.map_name = mp.map_name
        WHERE mv.match_id = ?
        ORDER BY mv.veto_order
    `, [matchId]);
}

module.exports = {
    startVeto,
    handleVetoBan,
    handleSidePick,
    executeBan,
    executeSidePick,
    finishVeto,
    getVetoState,
    broadcastVetoUpdate,
    getAllMaps,
    getAvailableMaps,
    getBannedMaps,
    getVetoHistory
};
