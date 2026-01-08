/**
 * Test-Script für Veto-System
 * 
 * Ausführen mit: node tests/test-veto.js
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus
const testDbPath = path.join(__dirname, '..', 'test-veto.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - Veto-System Tests');
    console.log('='.repeat(60));

    // DB initialisieren
    const { initDatabase, queryOne, queryAll, run } = require('../db');
    await initDatabase();
    console.log('\n✓ Datenbank initialisiert\n');

    // Module laden
    const { offlineLogin, getPlayer } = require('../modules/auth');
    
    // Mock WebSocket Funktionen
    const wsModule = require('../modules/websocket');
    wsModule.emitToPlayer = () => {};
    wsModule.emitToLobby = () => {};
    wsModule.sendSystemMessage = () => {};
    wsModule.broadcastOnlinePlayersUpdate = () => {};
    wsModule.getIO = () => ({ to: () => ({ emit: () => {} }) });

    const { emitToMatchPlayers } = require('../modules/draft');

    const { 
        startVeto,
        executeBan,
        executeSidePick,
        finishVeto,
        getVetoState,
        getAllMaps,
        getAvailableMaps,
        getBannedMaps,
        getVetoHistory
    } = require('../modules/veto');

    // ========================================================================
    // Test 1: Test-Spieler und Match erstellen
    // ========================================================================
    console.log('[TEST 1] Test-Spieler und Match erstellen\n');

    const testPlayers = [
        { steamId: '76561198000000001', nickname: 'Captain1', elo: 1800 },
        { steamId: '76561198000000002', nickname: 'Captain2', elo: 1750 },
    ];

    testPlayers.forEach(p => {
        offlineLogin(p.steamId, p.nickname);
        run(`UPDATE players SET elo = ? WHERE steam_id = ?`, [p.elo, p.steamId]);
    });

    // Match erstellen (bereits in picking_map Status)
    run(`
        INSERT INTO matches (
            status, team1_captain_steam_id, team2_captain_steam_id,
            team1_name, team2_name, created_at
        ) VALUES ('picking_map', ?, ?, 'Team Captain1', 'Team Captain2', datetime('now'))
    `, [testPlayers[0].steamId, testPlayers[1].steamId]);

    const matchId = queryOne('SELECT MAX(id) as id FROM matches').id;
    console.log(`  Match #${matchId} erstellt (Status: picking_map)`);
    console.log('');

    // ========================================================================
    // Test 2: Map-Pool prüfen
    // ========================================================================
    console.log('[TEST 2] Map-Pool prüfen\n');

    const allMaps = getAllMaps();
    console.log(`  ${allMaps.length} Maps im Pool:`);
    allMaps.forEach(m => {
        console.log(`    - ${m.map_name} (${m.display_name})`);
    });
    console.log('');

    // ========================================================================
    // Test 3: Veto starten (simuliert)
    // ========================================================================
    console.log('[TEST 3] Veto starten\n');

    // Münzwurf simulieren (Team 1 beginnt)
    run(`UPDATE matches SET 
         veto_coin_winner = 1,
         current_pick_team = 1,
         current_pick_number = 1
         WHERE id = ?`, [matchId]);

    const matchAfterStart = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    console.log(`  Münzwurf-Gewinner: Team ${matchAfterStart.veto_coin_winner}`);
    console.log(`  Erstes Ban: Team ${matchAfterStart.current_pick_team}`);
    console.log('');

    // ========================================================================
    // Test 4: Veto-State prüfen
    // ========================================================================
    console.log('[TEST 4] Veto-State prüfen\n');

    let vetoState = getVetoState(matchId);
    
    console.log(`  Status: ${vetoState.status}`);
    console.log(`  Coin Winner: Team ${vetoState.coinWinner}`);
    console.log(`  Current Team: ${vetoState.currentTeam}`);
    console.log(`  Verfügbare Maps: ${vetoState.availableMaps.length}`);
    console.log(`  Gebannte Maps: ${vetoState.bannedMaps.length}`);
    console.log('');

    // ========================================================================
    // Test 5: Bans durchführen (6 Bans, abwechselnd)
    // ========================================================================
    console.log('[TEST 5] Bans durchführen\n');

    const banSequence = [
        { team: 1, mapIdx: 0, banNum: 1 },  // Team 1 bannt Map 1
        { team: 2, mapIdx: 1, banNum: 2 },  // Team 2 bannt Map 2
        { team: 1, mapIdx: 2, banNum: 3 },  // Team 1 bannt Map 3
        { team: 2, mapIdx: 3, banNum: 4 },  // Team 2 bannt Map 4
        { team: 1, mapIdx: 4, banNum: 5 },  // Team 1 bannt Map 5
        { team: 2, mapIdx: 5, banNum: 6 },  // Team 2 bannt Map 6
    ];

    for (const ban of banSequence) {
        const availableMaps = getAvailableMaps(matchId);
        
        if (availableMaps.length <= 1) {
            console.log('  Nur noch 1 Map übrig - Veto beendet');
            break;
        }

        const mapToBan = availableMaps[0]; // Immer die erste verfügbare Map bannen
        
        // Ban in DB speichern
        run(`INSERT INTO match_vetos (match_id, team, map_name, action, veto_order, created_at)
             VALUES (?, ?, ?, 'ban', ?, datetime('now'))`,
            [matchId, ban.team, mapToBan.map_name, ban.banNum]);

        // Nächstes Team setzen
        const nextTeam = ban.team === 1 ? 2 : 1;
        run(`UPDATE matches SET 
             current_pick_team = ?,
             current_pick_number = ?
             WHERE id = ?`, [nextTeam, ban.banNum + 1, matchId]);

        console.log(`  Ban ${ban.banNum}: Team ${ban.team} bannt ${mapToBan.display_name}`);
    }
    console.log('');

    // ========================================================================
    // Test 6: Verfügbare Maps nach Bans
    // ========================================================================
    console.log('[TEST 6] Verfügbare Maps nach Bans\n');

    const availableAfterBans = getAvailableMaps(matchId);
    const bannedMaps = getBannedMaps(matchId);

    console.log(`  Gebannte Maps: ${bannedMaps.length}`);
    bannedMaps.forEach(b => {
        console.log(`    - ${b.map_name} (Team ${b.team}, Ban #${b.veto_order})`);
    });

    console.log(`\n  Verfügbare Maps: ${availableAfterBans.length}`);
    availableAfterBans.forEach(m => {
        console.log(`    - ${m.map_name} (${m.display_name})`);
    });
    console.log('');

    // ========================================================================
    // Test 7: Finale Map setzen
    // ========================================================================
    console.log('[TEST 7] Finale Map setzen\n');

    if (availableAfterBans.length === 1) {
        const finalMap = availableAfterBans[0];
        
        // Map setzen und Status auf picking_side
        run(`UPDATE matches SET 
             map = ?,
             status = 'picking_side',
             current_pick_team = 2
             WHERE id = ?`, [finalMap.map_name, matchId]);

        // Als "pick" in History
        run(`INSERT INTO match_vetos (match_id, team, map_name, action, veto_order, created_at)
             VALUES (?, 0, ?, 'pick', 7, datetime('now'))`,
            [matchId, finalMap.map_name]);

        console.log(`  Finale Map: ${finalMap.display_name}`);
        console.log(`  Seitenwahl: Team 2 (letzter Banner)`);
    }
    console.log('');

    // ========================================================================
    // Test 8: Veto-State nach Map-Auswahl
    // ========================================================================
    console.log('[TEST 8] Veto-State nach Map-Auswahl\n');

    vetoState = getVetoState(matchId);
    
    console.log(`  Status: ${vetoState.status}`);
    console.log(`  Ausgewählte Map: ${vetoState.selectedMap}`);
    console.log(`  Seitenwahl-Team: ${vetoState.currentTeam}`);
    console.log('');

    // ========================================================================
    // Test 9: Seitenwahl
    // ========================================================================
    console.log('[TEST 9] Seitenwahl\n');

    const chosenSide = 'ct';
    const choosingTeam = 2;

    // Seitenwahl in History
    run(`INSERT INTO match_vetos (match_id, team, map_name, action, veto_order, created_at)
         VALUES (?, ?, '', 'side_${chosenSide}', 8, datetime('now'))`,
        [matchId, choosingTeam]);

    // Team 1 Startseite bestimmen
    // Team 2 wählt CT → Team 1 startet als T
    const team1StartSide = choosingTeam === 2 && chosenSide === 'ct' ? 't' : 'ct';

    run(`UPDATE matches SET 
         team1_start_side = ?,
         status = 'warmup',
         current_pick_team = NULL
         WHERE id = ?`, [team1StartSide, matchId]);

    const finalMatch = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    console.log(`  Team 2 wählt: ${chosenSide.toUpperCase()}`);
    console.log(`  Team 1 startet als: ${finalMatch.team1_start_side.toUpperCase()}`);
    console.log(`  Team 2 startet als: ${chosenSide.toUpperCase()}`);
    console.log('');

    // ========================================================================
    // Test 10: Veto-History
    // ========================================================================
    console.log('[TEST 10] Veto-History\n');

    const history = getVetoHistory(matchId);
    console.log(`  ${history.length} Einträge:`);
    history.forEach(h => {
        if (h.action === 'ban') {
            console.log(`    ${h.veto_order}. Team ${h.team} bannt ${h.display_name || h.map_name}`);
        } else if (h.action === 'pick') {
            console.log(`    ${h.veto_order}. ${h.display_name || h.map_name} ausgewählt`);
        } else if (h.action.startsWith('side_')) {
            console.log(`    ${h.veto_order}. Team ${h.team} wählt ${h.action.replace('side_', '').toUpperCase()}`);
        }
    });
    console.log('');

    // ========================================================================
    // Test 11: Finaler Match-Status
    // ========================================================================
    console.log('[TEST 11] Finaler Match-Status\n');

    const finalState = getVetoState(matchId);
    console.log(`  Status: ${finalState.status}`);
    console.log(`  Map: ${finalState.selectedMap}`);
    console.log(`  Team 1 Startseite: ${finalState.team1StartSide?.toUpperCase()}`);
    console.log('');

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('='.repeat(60));
    console.log('Alle Veto-Tests abgeschlossen!');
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
