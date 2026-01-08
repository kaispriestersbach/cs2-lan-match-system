/**
 * ELO Import/Export Modul
 * 
 * Verarbeitet ELO-Textdateien im Format:
 * STEAMID64;ELO
 * 
 * Beispiel:
 * 76561198012345678;1850
 * 76561198087654321;1620
 */

const fs = require('fs');
const path = require('path');
const { queryAll, queryOne, run, getConfigInt } = require('../db');

/**
 * Validiert eine SteamID64
 * @param {string} steamId - Die zu validierende SteamID
 * @returns {boolean} True wenn gültig
 */
function isValidSteamId64(steamId) {
    // SteamID64 ist 17 Zeichen lang und beginnt mit 7656
    if (!steamId || typeof steamId !== 'string') return false;
    const trimmed = steamId.trim();
    return /^7656\d{13}$/.test(trimmed);
}

/**
 * Validiert einen ELO-Wert
 * @param {string|number} elo - Der zu validierende ELO-Wert
 * @returns {boolean} True wenn gültig
 */
function isValidElo(elo) {
    const num = parseInt(elo, 10);
    return !isNaN(num) && num >= 0 && num <= 10000;
}

/**
 * Parst eine ELO-Datei
 * @param {string} content - Dateiinhalt
 * @returns {Object} { entries: Array, errors: Array }
 */
function parseEloFile(content) {
    const entries = [];
    const errors = [];
    
    const lines = content.split('\n');
    
    for (let i = 0; i < lines.length; i++) {
        const lineNum = i + 1;
        const line = lines[i].trim();
        
        // Leere Zeilen und Kommentare überspringen
        if (!line || line.startsWith('#') || line.startsWith('//')) {
            continue;
        }
        
        // Trennzeichen: Semikolon, Komma, Tab oder Leerzeichen
        const parts = line.split(/[;,\t\s]+/);
        
        if (parts.length < 2) {
            errors.push({
                line: lineNum,
                content: line,
                error: 'Ungültiges Format. Erwartet: STEAMID;ELO'
            });
            continue;
        }
        
        const steamId = parts[0].trim();
        const elo = parts[1].trim();
        
        if (!isValidSteamId64(steamId)) {
            errors.push({
                line: lineNum,
                content: line,
                error: `Ungültige SteamID64: ${steamId}`
            });
            continue;
        }
        
        if (!isValidElo(elo)) {
            errors.push({
                line: lineNum,
                content: line,
                error: `Ungültiger ELO-Wert: ${elo}`
            });
            continue;
        }
        
        entries.push({
            steam_id: steamId,
            elo: parseInt(elo, 10)
        });
    }
    
    return { entries, errors };
}

/**
 * Importiert ELO-Werte aus einer Datei
 * @param {string} filePath - Pfad zur ELO-Datei
 * @param {Object} options - Optionen
 * @param {boolean} options.createMissing - Spieler anlegen wenn nicht vorhanden
 * @param {boolean} options.updateExisting - Bestehende ELO-Werte überschreiben
 * @param {string} options.defaultNickname - Nickname für neue Spieler (wird mit SteamID ergänzt)
 * @returns {Object} Import-Ergebnis
 */
function importEloFromFile(filePath, options = {}) {
    const {
        createMissing = true,
        updateExisting = true,
        defaultNickname = 'Player'
    } = options;
    
    // Datei lesen
    let content;
    try {
        content = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
        return {
            success: false,
            error: `Datei konnte nicht gelesen werden: ${err.message}`,
            imported: 0,
            updated: 0,
            created: 0,
            skipped: 0,
            errors: []
        };
    }
    
    return importEloFromString(content, options);
}

/**
 * Importiert ELO-Werte aus einem String
 * @param {string} content - Dateiinhalt als String
 * @param {Object} options - Optionen (siehe importEloFromFile)
 * @returns {Object} Import-Ergebnis
 */
function importEloFromString(content, options = {}) {
    const {
        createMissing = true,
        updateExisting = true,
        defaultNickname = 'Player'
    } = options;
    
    const { entries, errors } = parseEloFile(content);
    
    if (entries.length === 0) {
        return {
            success: false,
            error: 'Keine gültigen Einträge gefunden',
            imported: 0,
            updated: 0,
            created: 0,
            skipped: 0,
            errors
        };
    }
    
    let updated = 0;
    let created = 0;
    let skipped = 0;
    
    try {
        for (const entry of entries) {
            const existing = queryOne('SELECT steam_id, elo FROM players WHERE steam_id = ?', [entry.steam_id]);
            
            if (existing) {
                if (updateExisting && existing.elo !== entry.elo) {
                    // ELO-History speichern
                    run(`INSERT INTO elo_history (steam_id, elo_before, elo_after, elo_change, reason)
                         VALUES (?, ?, ?, ?, 'admin_import')`,
                        [entry.steam_id, existing.elo, entry.elo, entry.elo - existing.elo]);
                    // Spieler aktualisieren
                    run('UPDATE players SET elo = ? WHERE steam_id = ?', [entry.elo, entry.steam_id]);
                    updated++;
                } else {
                    skipped++;
                }
            } else if (createMissing) {
                // Neuen Spieler anlegen
                const nickname = `${defaultNickname}_${entry.steam_id.slice(-4)}`;
                run(`INSERT INTO players (steam_id, nickname, elo, status) VALUES (?, ?, ?, 'offline')`,
                    [entry.steam_id, nickname, entry.elo]);
                // ELO-History für neuen Spieler
                run(`INSERT INTO elo_history (steam_id, elo_before, elo_after, elo_change, reason)
                     VALUES (?, ?, ?, ?, 'admin_import')`,
                    [entry.steam_id, 0, entry.elo, entry.elo]);
                created++;
            } else {
                skipped++;
            }
        }
    } catch (err) {
        return {
            success: false,
            error: `Datenbankfehler: ${err.message}`,
            imported: 0,
            updated: 0,
            created: 0,
            skipped: 0,
            errors
        };
    }
    
    return {
        success: true,
        imported: updated + created,
        updated,
        created,
        skipped,
        total: entries.length,
        errors
    };
}

/**
 * Exportiert alle Spieler-ELOs als String
 * @returns {string} ELO-Datei-Inhalt
 */
function exportEloToString() {
    const players = queryAll(`
        SELECT steam_id, nickname, elo 
        FROM players 
        ORDER BY elo DESC
    `);
    
    const lines = [
        '# CS2 LAN Match System - ELO Export',
        `# Exportiert: ${new Date().toISOString()}`,
        '# Format: STEAMID64;ELO;Nickname',
        ''
    ];
    
    for (const player of players) {
        lines.push(`${player.steam_id};${player.elo};${player.nickname}`);
    }
    
    return lines.join('\n');
}

/**
 * Exportiert ELOs in eine Datei
 * @param {string} filePath - Zieldatei
 * @returns {Object} Export-Ergebnis
 */
function exportEloToFile(filePath) {
    try {
        const content = exportEloToString();
        fs.writeFileSync(filePath, content, 'utf8');
        
        const countResult = queryOne('SELECT COUNT(*) as count FROM players');
        const count = countResult ? countResult.count : 0;
        
        return {
            success: true,
            exported: count,
            filePath
        };
    } catch (err) {
        return {
            success: false,
            error: err.message,
            exported: 0
        };
    }
}

/**
 * Setzt den ELO eines einzelnen Spielers
 * @param {string} steamId - SteamID64
 * @param {number} newElo - Neuer ELO-Wert
 * @param {string} reason - Grund der Änderung
 * @returns {Object} Ergebnis
 */
function setPlayerElo(steamId, newElo, reason = 'admin_set') {
    if (!isValidSteamId64(steamId)) {
        return { success: false, error: 'Ungültige SteamID64' };
    }
    
    if (!isValidElo(newElo)) {
        return { success: false, error: 'Ungültiger ELO-Wert' };
    }
    
    const player = queryOne('SELECT elo FROM players WHERE steam_id = ?', [steamId]);
    
    if (!player) {
        return { success: false, error: 'Spieler nicht gefunden' };
    }
    
    const oldElo = player.elo;
    
    run('UPDATE players SET elo = ? WHERE steam_id = ?', [newElo, steamId]);
    run(`INSERT INTO elo_history (steam_id, elo_before, elo_after, elo_change, reason)
         VALUES (?, ?, ?, ?, ?)`, [steamId, oldElo, newElo, newElo - oldElo, reason]);
    
    return {
        success: true,
        steam_id: steamId,
        elo_before: oldElo,
        elo_after: newElo,
        elo_change: newElo - oldElo
    };
}

/**
 * Berechnet ELO-Änderung nach einem Match (vereinfachtes ELO-System)
 * @param {number} winnerElo - ELO des Gewinners/Teams
 * @param {number} loserElo - ELO des Verlierers/Teams
 * @param {number} kFactor - K-Faktor (Standard: 32)
 * @returns {Object} { winnerChange, loserChange }
 */
function calculateEloChange(winnerElo, loserElo, kFactor = 32) {
    // Erwartete Gewinnwahrscheinlichkeit
    const expectedWinner = 1 / (1 + Math.pow(10, (loserElo - winnerElo) / 400));
    const expectedLoser = 1 - expectedWinner;
    
    // ELO-Änderung
    const winnerChange = Math.round(kFactor * (1 - expectedWinner));
    const loserChange = Math.round(kFactor * (0 - expectedLoser));
    
    return {
        winnerChange,
        loserChange
    };
}

/**
 * Wendet ELO-Änderungen nach einem Match an
 * @param {number} matchId - Match-ID
 * @param {number} winningTeam - Gewinnendes Team (1 oder 2)
 * @returns {Object} Ergebnis mit allen Änderungen
 */
function applyMatchEloChanges(matchId, winningTeam) {
    // Match und Spieler laden
    const match = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    if (!match) {
        return { success: false, error: 'Match nicht gefunden' };
    }
    
    const players = queryAll(`
        SELECT mp.team, p.steam_id, p.elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ?
    `, [matchId]);
    
    // Durchschnitts-ELO pro Team berechnen
    const team1Players = players.filter(p => p.team === 1);
    const team2Players = players.filter(p => p.team === 2);
    
    if (team1Players.length === 0 || team2Players.length === 0) {
        return { success: false, error: 'Teams nicht vollständig' };
    }
    
    const team1AvgElo = team1Players.reduce((sum, p) => sum + p.elo, 0) / team1Players.length;
    const team2AvgElo = team2Players.reduce((sum, p) => sum + p.elo, 0) / team2Players.length;
    
    // ELO-Änderung berechnen
    const winnerElo = winningTeam === 1 ? team1AvgElo : team2AvgElo;
    const loserElo = winningTeam === 1 ? team2AvgElo : team1AvgElo;
    const { winnerChange, loserChange } = calculateEloChange(winnerElo, loserElo);
    
    const changes = [];
    
    try {
        for (const player of players) {
            const isWinner = player.team === winningTeam;
            const change = isWinner ? winnerChange : loserChange;
            const newElo = Math.max(0, player.elo + change);
            
            // Spieler aktualisieren
            run('UPDATE players SET elo = ? WHERE steam_id = ?', [newElo, player.steam_id]);
            
            // History speichern
            run(`INSERT INTO elo_history (steam_id, match_id, elo_before, elo_after, elo_change, reason)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [player.steam_id, matchId, player.elo, newElo, change, isWinner ? 'match_win' : 'match_loss']);
            
            changes.push({
                steam_id: player.steam_id,
                team: player.team,
                elo_before: player.elo,
                elo_after: newElo,
                elo_change: change
            });
        }
    } catch (err) {
        return { success: false, error: err.message };
    }
    
    return {
        success: true,
        match_id: matchId,
        winning_team: winningTeam,
        changes
    };
}

module.exports = {
    isValidSteamId64,
    isValidElo,
    parseEloFile,
    importEloFromFile,
    importEloFromString,
    exportEloToString,
    exportEloToFile,
    setPlayerElo,
    calculateEloChange,
    applyMatchEloChanges
};
