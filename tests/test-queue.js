/**
 * Test-Script für Queue-System
 * 
 * Ausführen mit: node tests/test-queue.js
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus
const testDbPath = path.join(__dirname, '..', 'test-queue.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - Queue-System Tests');
    console.log('='.repeat(60));

    // DB initialisieren
    const { initDatabase, queryOne, queryAll, run } = require('../db');
    await initDatabase();
    console.log('\n✓ Datenbank initialisiert\n');

    // Module laden
    const { offlineLogin, updatePlayerStatus, getPlayer } = require('../modules/auth');
    const { 
        joinQueue, 
        leaveQueue, 
        getQueuePlayers, 
        startMatch,
        getMatch,
        getMatchPlayers,
        getTeamAverageElo,
        QUEUE_SIZE 
    } = require('../modules/queue');

    // ========================================================================
    // Test 1: Test-Spieler erstellen
    // ========================================================================
    console.log('[TEST 1] Test-Spieler erstellen\n');

    const testPlayers = [
        { steamId: '76561198000000001', nickname: 'Player1', elo: 1800 },
        { steamId: '76561198000000002', nickname: 'Player2', elo: 1750 },
        { steamId: '76561198000000003', nickname: 'Player3', elo: 1600 },
        { steamId: '76561198000000004', nickname: 'Player4', elo: 1500 },
        { steamId: '76561198000000005', nickname: 'Player5', elo: 1400 },
        { steamId: '76561198000000006', nickname: 'Player6', elo: 1300 },
        { steamId: '76561198000000007', nickname: 'Player7', elo: 1200 },
        { steamId: '76561198000000008', nickname: 'Player8', elo: 1100 },
        { steamId: '76561198000000009', nickname: 'Player9', elo: 1050 },
        { steamId: '76561198000000010', nickname: 'Player10', elo: 1000 },
    ];

    testPlayers.forEach(p => {
        offlineLogin(p.steamId, p.nickname);
        // ELO manuell setzen (überschreibt default)
        run(`UPDATE players SET elo = ? WHERE steam_id = ?`, [p.elo, p.steamId]);
    });

    const allPlayers = queryAll('SELECT * FROM players ORDER BY elo DESC');
    console.log(`  ${allPlayers.length} Spieler erstellt`);
    allPlayers.forEach(p => {
        console.log(`    - ${p.nickname}: ${p.elo} ELO (${p.status})`);
    });
    console.log('');

    // ========================================================================
    // Test 2: Queue beitreten
    // ========================================================================
    console.log('[TEST 2] Queue beitreten\n');

    // Erste 5 Spieler joinen Queue
    for (let i = 0; i < 5; i++) {
        joinQueue(testPlayers[i].steamId);
    }

    let queuePlayers = getQueuePlayers();
    console.log(`  ${queuePlayers.length} Spieler in Queue`);
    queuePlayers.forEach(p => {
        console.log(`    - ${p.nickname}: ${p.status}`);
    });
    console.log('');

    // ========================================================================
    // Test 3: Queue verlassen
    // ========================================================================
    console.log('[TEST 3] Queue verlassen\n');

    leaveQueue(testPlayers[2].steamId);
    queuePlayers = getQueuePlayers();
    console.log(`  Nach Leave: ${queuePlayers.length} Spieler in Queue`);
    
    const leftPlayer = getPlayer(testPlayers[2].steamId);
    console.log(`  ${leftPlayer.nickname} Status: ${leftPlayer.status}`);
    console.log('');

    // ========================================================================
    // Test 4: Queue-History
    // ========================================================================
    console.log('[TEST 4] Queue-History\n');

    const history = queryAll(`
        SELECT qh.*, p.nickname 
        FROM queue_history qh
        JOIN players p ON qh.steam_id = p.steam_id
        ORDER BY qh.id DESC
        LIMIT 5
    `);

    console.log('  Letzte 5 Queue-Aktionen:');
    history.forEach(h => {
        console.log(`    - ${h.nickname}: ${h.action}`);
    });
    console.log('');

    // ========================================================================
    // Test 5: Match starten (manuell, ohne Queue-Check)
    // ========================================================================
    console.log('[TEST 5] Match starten\n');

    // Alle Spieler holen
    const playersForMatch = testPlayers.map(p => getPlayer(p.steamId));

    // Mock WebSocket Funktionen direkt im Queue-Modul
    // Da wir keine echten WebSockets haben, müssen wir die Funktionen mocken
    const queueModule = require('../modules/queue');
    
    // Eigene startMatch-Implementierung für Tests
    function testStartMatch(players) {
        // Captains bestimmen (2 höchste ELO)
        const sortedByElo = [...players].sort((a, b) => b.elo - a.elo);
        const captain1 = sortedByElo[0];
        const captain2 = sortedByElo[1];

        console.log(`  Captains: ${captain1.nickname} (${captain1.elo}) vs ${captain2.nickname} (${captain2.elo})`);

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
            null,
            captain1.steam_id,
            captain2.steam_id,
            `Team ${captain1.nickname}`,
            `Team ${captain2.nickname}`
        ]);

        // Match ID holen (das letzte eingefügte Match)
        const lastMatch = queryOne('SELECT MAX(id) as id FROM matches');
        const matchId = lastMatch.id;
        console.log(`  Match ID: ${matchId}`);

        // Alle Spieler zum Match hinzufügen
        players.forEach((player) => {
            let team = null;
            let pickOrder = null;

            if (player.steam_id === captain1.steam_id) {
                team = 1;
                pickOrder = 0;
            } else if (player.steam_id === captain2.steam_id) {
                team = 2;
                pickOrder = 0;
            }

            run(`
                INSERT INTO match_players (match_id, steam_id, team, pick_order)
                VALUES (?, ?, ?, ?)
            `, [matchId, player.steam_id, team, pickOrder]);

            updatePlayerStatus(player.steam_id, 'picking');
            
            run(`UPDATE players SET current_match_id = ? WHERE steam_id = ?`,
                [matchId, player.steam_id]);
        });

        return matchId;
    }

    const matchId = testStartMatch(playersForMatch);
    console.log(`\n  Match #${matchId} erstellt`);

    const match = getMatch(matchId);
    console.log(`  Status: ${match.status}`);
    console.log(`  Team 1 Captain: ${match.team1_captain_steam_id}`);
    console.log(`  Team 2 Captain: ${match.team2_captain_steam_id}`);
    console.log('');

    // ========================================================================
    // Test 6: Match-Spieler prüfen
    // ========================================================================
    console.log('[TEST 6] Match-Spieler prüfen\n');

    const matchPlayers = getMatchPlayers(matchId);
    console.log('  Spieler im Match:');
    matchPlayers.forEach(mp => {
        console.log(`    - ${mp.nickname}: Team ${mp.team || 'TBD'} (ELO: ${mp.elo})`);
    });

    // Captains
    const captain1 = matchPlayers.find(p => p.steam_id === match.team1_captain_steam_id);
    const captain2 = matchPlayers.find(p => p.steam_id === match.team2_captain_steam_id);
    console.log(`\n  Captain 1: ${captain1.nickname} (${captain1.elo} ELO)`);
    console.log(`  Captain 2: ${captain2.nickname} (${captain2.elo} ELO)`);
    console.log('');

    // ========================================================================
    // Test 7: Spieler-Status nach Match-Start
    // ========================================================================
    console.log('[TEST 7] Spieler-Status nach Match-Start\n');

    const updatedPlayers = queryAll(`
        SELECT steam_id, nickname, status, current_match_id 
        FROM players 
        ORDER BY elo DESC
    `);

    updatedPlayers.forEach(p => {
        console.log(`  ${p.nickname}: ${p.status} (Match: ${p.current_match_id || '-'})`);
    });
    console.log('');

    // ========================================================================
    // Test 8: Team-ELO Berechnung
    // ========================================================================
    console.log('[TEST 8] Team-ELO Berechnung\n');

    // Simuliere Team-Zuweisung
    // Team 1: Player1 (1800), Player3 (1600), Player5 (1400), Player7 (1200), Player9 (1050)
    // Team 2: Player2 (1750), Player4 (1500), Player6 (1300), Player8 (1100), Player10 (1000)
    
    run(`UPDATE match_players SET team = 1 WHERE match_id = ? AND steam_id IN (?, ?, ?, ?, ?)`,
        [matchId, testPlayers[0].steamId, testPlayers[2].steamId, testPlayers[4].steamId, 
         testPlayers[6].steamId, testPlayers[8].steamId]);
    
    run(`UPDATE match_players SET team = 2 WHERE match_id = ? AND steam_id IN (?, ?, ?, ?, ?)`,
        [matchId, testPlayers[1].steamId, testPlayers[3].steamId, testPlayers[5].steamId, 
         testPlayers[7].steamId, testPlayers[9].steamId]);

    const team1Elo = getTeamAverageElo(matchId, 1);
    const team2Elo = getTeamAverageElo(matchId, 2);

    console.log(`  Team 1 Durchschnitt: ${team1Elo} ELO`);
    console.log(`  Team 2 Durchschnitt: ${team2Elo} ELO`);
    console.log(`  Differenz: ${Math.abs(team1Elo - team2Elo)} ELO`);
    console.log('');

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('='.repeat(60));
    console.log('Alle Queue-Tests abgeschlossen!');
    console.log('='.repeat(60));

    // Test-DB löschen
    if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
        console.log('\nTest-DB gelöscht');
    }
}

runTests().catch(err => {
    console.error('Test-Fehler:', err);
    process.exit(1);
});
