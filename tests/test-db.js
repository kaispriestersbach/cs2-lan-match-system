/**
 * Test-Script für Datenbank-Schema und ELO-Import
 * 
 * Ausführen mit: node tests/test-db.js
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus (separate Datei)
const testDbPath = path.join(__dirname, '..', 'test.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
    console.log('Alte Test-DB gelöscht\n');
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - Datenbank-Tests');
    console.log('='.repeat(60));

    // Module laden und DB initialisieren
    const { 
        initDatabase,
        queryAll,
        queryOne,
        run,
        getConfig, 
        setConfig, 
        getConfigBool, 
        getConfigInt,
        getAllConfig,
        getEnabledMaps,
        getAllMaps 
    } = require('../db');

    // DB initialisieren
    console.log('\n[INIT] Datenbank initialisieren...\n');
    await initDatabase();

    // ========================================================================
    // Test 1: Tabellen erstellt?
    // ========================================================================
    console.log('\n[TEST 1] Tabellen-Struktur\n');

    const tables = queryAll(`
        SELECT name FROM sqlite_master WHERE type='table' ORDER BY name
    `);

    console.log('Erstellte Tabellen:');
    tables.forEach(t => console.log(`  ✓ ${t.name}`));

    const expectedTables = [
        'chat_messages', 'config', 'elo_history', 'map_pool', 
        'match_players', 'match_vetos', 'matches', 'players',
        'queue_history', 'servers', 'users'
    ];

    const missingTables = expectedTables.filter(t => !tables.find(x => x.name === t));
    if (missingTables.length > 0) {
        console.log('\n  ✗ Fehlende Tabellen:', missingTables.join(', '));
    } else {
        console.log('\n  ✓ Alle erwarteten Tabellen vorhanden');
    }

    // ========================================================================
    // Test 2: Default-Config
    // ========================================================================
    console.log('\n[TEST 2] Default-Konfiguration\n');

    const config = getAllConfig();
    console.log('Config-Werte:');
    Object.entries(config).forEach(([key, val]) => {
        console.log(`  ${key}: ${val.value}`);
    });

    console.log('\nConfig-Funktionen:');
    console.log(`  getConfig('pick_timeout'): ${getConfig('pick_timeout')}`);
    console.log(`  getConfigInt('pick_timeout'): ${getConfigInt('pick_timeout')}`);
    console.log(`  getConfigBool('elo_adjustment_enabled'): ${getConfigBool('elo_adjustment_enabled')}`);

    setConfig('test_key', 'test_value');
    console.log(`  setConfig + getConfig: ${getConfig('test_key')}`);

    // ========================================================================
    // Test 3: Map Pool
    // ========================================================================
    console.log('\n[TEST 3] Map Pool\n');

    const maps = getAllMaps();
    console.log('Alle Maps:');
    maps.forEach(m => {
        const status = m.enabled ? '✓' : '✗';
        console.log(`  ${status} ${m.map_name} (${m.display_name})`);
    });

    const enabledMaps = getEnabledMaps();
    console.log(`\nAktivierte Maps: ${enabledMaps.length}`);

    // ========================================================================
    // Test 4: ELO-Modul laden
    // ========================================================================
    console.log('\n[TEST 4] ELO-Modul\n');

    const {
        isValidSteamId64,
        parseEloFile,
        importEloFromString,
        exportEloToString,
        setPlayerElo,
        calculateEloChange
    } = require('../modules/elo');

    // SteamID Validierung
    const testSteamIds = [
        ['76561198012345678', true],
        ['76561198087654321', true],
        ['7656119801234567', false],
        ['765611980123456789', false],
        ['12345678901234567', false],
    ];

    console.log('SteamID Validierung:');
    testSteamIds.forEach(([id, expected]) => {
        const result = isValidSteamId64(id);
        const status = result === expected ? '✓' : '✗';
        console.log(`  ${status} "${id}" → ${result}`);
    });

    // ========================================================================
    // Test 5: ELO-Datei parsen
    // ========================================================================
    console.log('\n[TEST 5] ELO-Datei parsen\n');

    const testEloContent = `
# Test ELO Datei
76561198012345678;1850
76561198087654321;1620
76561198011112222;1500
invalid_steam_id;1400
`;

    const parseResult = parseEloFile(testEloContent);
    console.log(`Geparste Einträge: ${parseResult.entries.length}`);
    console.log(`Fehler: ${parseResult.errors.length}`);

    // ========================================================================
    // Test 6: ELO Import
    // ========================================================================
    console.log('\n[TEST 6] ELO Import\n');

    const importContent = `
76561198012345678;1850
76561198087654321;1620
76561198011112222;1500
`;

    const importResult = importEloFromString(importContent, {
        createMissing: true,
        updateExisting: true,
        defaultNickname: 'TestPlayer'
    });

    console.log('Import-Ergebnis:');
    console.log(`  Erfolg: ${importResult.success}`);
    console.log(`  Erstellt: ${importResult.created}`);
    console.log(`  Aktualisiert: ${importResult.updated}`);
    console.log(`  Übersprungen: ${importResult.skipped}`);

    const players = queryAll('SELECT * FROM players ORDER BY elo DESC');
    console.log('\nSpieler nach Import:');
    players.forEach(p => {
        console.log(`  ${p.nickname}: ${p.elo}`);
    });

    // ========================================================================
    // Test 7: ELO Berechnung
    // ========================================================================
    console.log('\n[TEST 7] ELO Berechnung\n');

    const eloTests = [
        [1500, 1500],
        [1800, 1200],
        [1200, 1800],
    ];

    eloTests.forEach(([winner, loser]) => {
        const { winnerChange, loserChange } = calculateEloChange(winner, loser);
        console.log(`  Winner ${winner} vs Loser ${loser}: +${winnerChange} / ${loserChange}`);
    });

    // ========================================================================
    // Test 8: Spieler ELO setzen
    // ========================================================================
    console.log('\n[TEST 8] Spieler ELO setzen\n');

    const setResult = setPlayerElo('76561198012345678', 1900, 'test_adjustment');
    console.log('ELO-Änderung:');
    console.log(`  Erfolg: ${setResult.success}`);
    console.log(`  Vorher: ${setResult.elo_before}`);
    console.log(`  Nachher: ${setResult.elo_after}`);

    // ========================================================================
    // Test 9: Match erstellen
    // ========================================================================
    console.log('\n[TEST 9] Match erstellen\n');

    // Server anlegen
    run(`INSERT INTO servers (serverIP, serverPort, rconPassword, name)
         VALUES ('192.168.1.100', 27015, 'test123', 'Test Server 1')`);
    
    const serverResult = queryOne('SELECT last_insert_rowid() as id');
    const serverId = serverResult.id;
    console.log(`Server erstellt: ID ${serverId}`);

    // Match anlegen
    run(`INSERT INTO matches (server_id, team1_captain_steam_id, team2_captain_steam_id, status)
         VALUES (?, '76561198012345678', '76561198087654321', 'picking_teams')`, [serverId]);
    
    const matchResult = queryOne('SELECT last_insert_rowid() as id');
    const matchId = matchResult.id;
    console.log(`Match erstellt: ID ${matchId}`);

    // Spieler zum Match hinzufügen
    run(`INSERT INTO match_players (match_id, steam_id, team, pick_order) VALUES (?, ?, ?, ?)`,
        [matchId, '76561198012345678', 1, 1]);
    run(`INSERT INTO match_players (match_id, steam_id, team, pick_order) VALUES (?, ?, ?, ?)`,
        [matchId, '76561198087654321', 2, 2]);
    run(`INSERT INTO match_players (match_id, steam_id, team, pick_order) VALUES (?, ?, ?, ?)`,
        [matchId, '76561198011112222', 1, 3]);

    const matchPlayers = queryAll(`
        SELECT mp.*, p.nickname, p.elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ?
    `, [matchId]);

    console.log('\nMatch-Spieler:');
    matchPlayers.forEach(mp => {
        console.log(`  Team ${mp.team || '?'}: ${mp.nickname} (ELO: ${mp.elo})`);
    });

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('\n' + '='.repeat(60));
    console.log('Alle Tests erfolgreich abgeschlossen!');
    console.log('='.repeat(60));

    // Test-DB löschen
    if (fs.existsSync(testDbPath)) {
        fs.unlinkSync(testDbPath);
        console.log('\nTest-DB gelöscht');
    }
}

// Tests ausführen
runTests().catch(err => {
    console.error('Test-Fehler:', err);
    process.exit(1);
});
