/**
 * Test-Script für Draft-System
 * 
 * Ausführen mit: node tests/test-draft.js
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus
const testDbPath = path.join(__dirname, '..', 'test-draft.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - Draft-System Tests');
    console.log('='.repeat(60));

    // DB initialisieren
    const { initDatabase, queryOne, queryAll, run } = require('../db');
    await initDatabase();
    console.log('\n✓ Datenbank initialisiert\n');

    // Module laden
    const { offlineLogin, updatePlayerStatus, getPlayer } = require('../modules/auth');
    
    // Mock WebSocket Funktionen
    const wsModule = require('../modules/websocket');
    wsModule.emitToPlayer = () => {};
    wsModule.emitToLobby = () => {};
    wsModule.sendSystemMessage = () => {};
    wsModule.broadcastOnlinePlayersUpdate = () => {};
    wsModule.getIO = () => ({ to: () => ({ emit: () => {} }) });

    const { 
        startDraft,
        executePick,
        finishDraft,
        getDraftState,
        getMatch,
        getMatchPlayers,
        getAvailablePlayers,
        getTeamPlayers,
        isCaptain,
        getCaptainTeam,
        PICK_ORDER
    } = require('../modules/draft');

    // ========================================================================
    // Test 1: Test-Spieler und Match erstellen
    // ========================================================================
    console.log('[TEST 1] Test-Spieler und Match erstellen\n');

    const testPlayers = [
        { steamId: '76561198000000001', nickname: 'Captain1', elo: 1800 },
        { steamId: '76561198000000002', nickname: 'Captain2', elo: 1750 },
        { steamId: '76561198000000003', nickname: 'Player3', elo: 1600 },
        { steamId: '76561198000000004', nickname: 'Player4', elo: 1500 },
        { steamId: '76561198000000005', nickname: 'Player5', elo: 1400 },
        { steamId: '76561198000000006', nickname: 'Player6', elo: 1300 },
        { steamId: '76561198000000007', nickname: 'Player7', elo: 1200 },
        { steamId: '76561198000000008', nickname: 'Player8', elo: 1100 },
        { steamId: '76561198000000009', nickname: 'Player9', elo: 1050 },
        { steamId: '76561198000000010', nickname: 'Player10', elo: 1000 },
    ];

    // Spieler erstellen
    testPlayers.forEach(p => {
        offlineLogin(p.steamId, p.nickname);
        run(`UPDATE players SET elo = ? WHERE steam_id = ?`, [p.elo, p.steamId]);
    });

    // Match erstellen
    run(`
        INSERT INTO matches (
            status, team1_captain_steam_id, team2_captain_steam_id,
            team1_name, team2_name, created_at
        ) VALUES ('picking_teams', ?, ?, 'Team Captain1', 'Team Captain2', datetime('now'))
    `, [testPlayers[0].steamId, testPlayers[1].steamId]);

    const matchId = queryOne('SELECT MAX(id) as id FROM matches').id;

    // Spieler zum Match hinzufügen
    testPlayers.forEach((p, idx) => {
        let team = null;
        let pickOrder = null;
        
        if (idx === 0) { team = 1; pickOrder = 0; } // Captain 1
        if (idx === 1) { team = 2; pickOrder = 0; } // Captain 2

        run(`INSERT INTO match_players (match_id, steam_id, team, pick_order)
             VALUES (?, ?, ?, ?)`, [matchId, p.steamId, team, pickOrder]);
    });

    console.log(`  Match #${matchId} erstellt mit 10 Spielern`);
    console.log(`  Captain 1: ${testPlayers[0].nickname} (Team 1)`);
    console.log(`  Captain 2: ${testPlayers[1].nickname} (Team 2)`);
    console.log('');

    // ========================================================================
    // Test 2: Draft-State prüfen
    // ========================================================================
    console.log('[TEST 2] Draft-State prüfen\n');

    const draftState = getDraftState(matchId);
    
    console.log(`  Status: ${draftState.status}`);
    console.log(`  Verfügbare Spieler: ${draftState.availablePlayers.length}`);
    console.log(`  Team 1: ${draftState.teams.team1.length} Spieler`);
    console.log(`  Team 2: ${draftState.teams.team2.length} Spieler`);
    console.log(`  Pick-Order: ${PICK_ORDER.join('-')}`);
    console.log('');

    // ========================================================================
    // Test 3: Captain-Funktionen
    // ========================================================================
    console.log('[TEST 3] Captain-Funktionen\n');

    console.log(`  isCaptain(Captain1): ${isCaptain(matchId, testPlayers[0].steamId)}`);
    console.log(`  isCaptain(Captain2): ${isCaptain(matchId, testPlayers[1].steamId)}`);
    console.log(`  isCaptain(Player3): ${isCaptain(matchId, testPlayers[2].steamId)}`);
    console.log(`  getCaptainTeam(Captain1): ${getCaptainTeam(matchId, testPlayers[0].steamId)}`);
    console.log(`  getCaptainTeam(Captain2): ${getCaptainTeam(matchId, testPlayers[1].steamId)}`);
    console.log('');

    // ========================================================================
    // Test 4: Draft starten
    // ========================================================================
    console.log('[TEST 4] Draft starten\n');

    // Draft manuell starten (ohne Timer)
    run(`UPDATE matches SET current_pick_team = 1, current_pick_number = 1 WHERE id = ?`, [matchId]);

    const matchAfterStart = getMatch(matchId);
    console.log(`  Current Pick Team: ${matchAfterStart.current_pick_team}`);
    console.log(`  Current Pick Number: ${matchAfterStart.current_pick_number}`);
    console.log('');

    // ========================================================================
    // Test 5: Picks durchführen (1-2-2-2-2-1)
    // ========================================================================
    console.log('[TEST 5] Picks durchführen\n');

    const availableBefore = getAvailablePlayers(matchId);
    console.log(`  Verfügbare Spieler vor Picks: ${availableBefore.map(p => p.nickname).join(', ')}`);
    console.log('');

    // Pick-Reihenfolge: Team 1, Team 2, Team 2, Team 1, Team 1, Team 2, Team 2, Team 1
    const pickSequence = [
        { team: 1, playerIdx: 2, pickNum: 1 },  // Captain1 pickt Player3
        { team: 2, playerIdx: 3, pickNum: 2 },  // Captain2 pickt Player4
        { team: 2, playerIdx: 4, pickNum: 3 },  // Captain2 pickt Player5
        { team: 1, playerIdx: 5, pickNum: 4 },  // Captain1 pickt Player6
        { team: 1, playerIdx: 6, pickNum: 5 },  // Captain1 pickt Player7
        { team: 2, playerIdx: 7, pickNum: 6 },  // Captain2 pickt Player8
        { team: 2, playerIdx: 8, pickNum: 7 },  // Captain2 pickt Player9
        { team: 1, playerIdx: 9, pickNum: 8 },  // Captain1 pickt Player10
    ];

    pickSequence.forEach((pick, idx) => {
        const pickedPlayer = testPlayers[pick.playerIdx];
        
        // Pick ausführen
        run(`UPDATE match_players SET team = ?, pick_order = ? 
             WHERE match_id = ? AND steam_id = ?`,
            [pick.team, pick.pickNum, matchId, pickedPlayer.steamId]);

        console.log(`  Pick ${pick.pickNum}: Team ${pick.team} wählt ${pickedPlayer.nickname}`);
    });
    console.log('');

    // ========================================================================
    // Test 6: Finale Teams prüfen
    // ========================================================================
    console.log('[TEST 6] Finale Teams prüfen\n');

    const team1Final = getTeamPlayers(matchId, 1);
    const team2Final = getTeamPlayers(matchId, 2);

    console.log('  Team 1:');
    team1Final.forEach(p => {
        const role = p.pick_order === 0 ? 'Captain' : `Pick #${p.pick_order}`;
        console.log(`    - ${p.nickname} (${p.elo} ELO) [${role}]`);
    });

    console.log('\n  Team 2:');
    team2Final.forEach(p => {
        const role = p.pick_order === 0 ? 'Captain' : `Pick #${p.pick_order}`;
        console.log(`    - ${p.nickname} (${p.elo} ELO) [${role}]`);
    });
    console.log('');

    // ========================================================================
    // Test 7: Team-ELO Durchschnitt
    // ========================================================================
    console.log('[TEST 7] Team-ELO Durchschnitt\n');

    const team1Elo = team1Final.reduce((sum, p) => sum + p.elo, 0) / team1Final.length;
    const team2Elo = team2Final.reduce((sum, p) => sum + p.elo, 0) / team2Final.length;

    console.log(`  Team 1 Durchschnitt: ${Math.round(team1Elo)} ELO`);
    console.log(`  Team 2 Durchschnitt: ${Math.round(team2Elo)} ELO`);
    console.log(`  Differenz: ${Math.abs(Math.round(team1Elo - team2Elo))} ELO`);
    console.log('');

    // ========================================================================
    // Test 8: Verfügbare Spieler nach Draft
    // ========================================================================
    console.log('[TEST 8] Verfügbare Spieler nach Draft\n');

    const availableAfter = getAvailablePlayers(matchId);
    console.log(`  Verfügbare Spieler: ${availableAfter.length}`);
    
    if (availableAfter.length === 0) {
        console.log('  ✓ Alle Spieler wurden gepickt');
    } else {
        console.log('  ✗ Nicht alle Spieler wurden gepickt!');
    }
    console.log('');

    // ========================================================================
    // Test 9: Draft-State nach Abschluss
    // ========================================================================
    console.log('[TEST 9] Draft-State nach Abschluss\n');

    // Status auf picking_map setzen (wie nach finishDraft)
    run(`UPDATE matches SET status = 'picking_map' WHERE id = ?`, [matchId]);

    const finalState = getDraftState(matchId);
    console.log(`  Status: ${finalState.status}`);
    console.log(`  Team 1 Spieler: ${finalState.teams.team1.length}`);
    console.log(`  Team 2 Spieler: ${finalState.teams.team2.length}`);
    console.log('');

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('='.repeat(60));
    console.log('Alle Draft-Tests abgeschlossen!');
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
