/**
 * Test-Script für RCON-System
 * 
 * Ausführen mit: node tests/test-rcon.js
 * 
 * Hinweis: Für echte RCON-Tests wird ein laufender CS2-Server benötigt.
 * Dieser Test prüft primär die Datenbank-Operationen und Modul-Struktur.
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus
const testDbPath = path.join(__dirname, '..', 'test-rcon.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - RCON-System Tests');
    console.log('='.repeat(60));

    // DB initialisieren
    const { initDatabase, queryOne, queryAll, run } = require('../db');
    await initDatabase();
    console.log('\n✓ Datenbank initialisiert\n');

    // RCON-Modul laden
    const {
        getServer,
        getAllServers,
        getAvailableServers,
        addServer,
        removeServer,
        updateServerStatus,
        getMatchCommands,
        RconConnection
    } = require('../modules/rcon');

    // ========================================================================
    // Test 1: Server hinzufügen
    // ========================================================================
    console.log('[TEST 1] Server hinzufügen\n');

    const server1Id = addServer('CS2 Server 1', '192.168.1.100', 27015, 'rcon_password_123', 27020);
    const server2Id = addServer('CS2 Server 2', '192.168.1.101', 27015, 'rcon_password_456', 27020);
    const server3Id = addServer('CS2 Server 3', '192.168.1.102', 27015, 'rcon_password_789', null);

    console.log(`  Server 1 ID: ${server1Id}`);
    console.log(`  Server 2 ID: ${server2Id}`);
    console.log(`  Server 3 ID: ${server3Id}`);
    console.log('');

    // ========================================================================
    // Test 2: Server abrufen
    // ========================================================================
    console.log('[TEST 2] Server abrufen\n');

    const server1 = getServer(server1Id);
    console.log(`  Server 1:`);
    console.log(`    Name: ${server1.name}`);
    console.log(`    Host: ${server1.host}:${server1.port}`);
    console.log(`    GOTV: ${server1.gotv_port}`);
    console.log(`    Status: ${server1.status}`);
    console.log('');

    // ========================================================================
    // Test 3: Alle Server auflisten
    // ========================================================================
    console.log('[TEST 3] Alle Server auflisten\n');

    const allServers = getAllServers();
    console.log(`  ${allServers.length} Server gefunden:`);
    allServers.forEach(s => {
        console.log(`    - ${s.name} (${s.host}:${s.port}) - ${s.status}`);
    });
    console.log('');

    // ========================================================================
    // Test 4: Server-Status aktualisieren
    // ========================================================================
    console.log('[TEST 4] Server-Status aktualisieren\n');

    updateServerStatus(server1Id, 'online', 'de_dust2', 8);
    updateServerStatus(server2Id, 'online', 'de_mirage', 10);
    // Server 3 bleibt offline

    const updatedServer1 = getServer(server1Id);
    const updatedServer2 = getServer(server2Id);
    
    console.log(`  Server 1: ${updatedServer1.status}, Map: ${updatedServer1.current_map}, Players: ${updatedServer1.player_count}`);
    console.log(`  Server 2: ${updatedServer2.status}, Map: ${updatedServer2.current_map}, Players: ${updatedServer2.player_count}`);
    console.log('');

    // ========================================================================
    // Test 5: Verfügbare Server
    // ========================================================================
    console.log('[TEST 5] Verfügbare Server\n');

    const availableServers = getAvailableServers();
    console.log(`  ${availableServers.length} verfügbare Server (online, nicht in Verwendung):`);
    availableServers.forEach(s => {
        console.log(`    - ${s.name}`);
    });
    console.log('');

    // ========================================================================
    // Test 6: Match-Befehle generieren
    // ========================================================================
    console.log('[TEST 6] Match-Befehle generieren\n');

    const mockMatch = {
        id: 1,
        map: 'de_ancient',
        team1_name: 'Team Alpha',
        team2_name: 'Team Beta',
        team1_start_side: 'ct'
    };

    const commands = getMatchCommands(mockMatch);
    console.log(`  ${commands.length} Befehle generiert:`);
    commands.slice(0, 10).forEach(cmd => {
        console.log(`    - ${cmd}`);
    });
    console.log(`    ... (${commands.length - 10} weitere)`);
    console.log('');

    // ========================================================================
    // Test 7: Server entfernen
    // ========================================================================
    console.log('[TEST 7] Server entfernen\n');

    removeServer(server3Id);
    const remainingServers = getAllServers();
    console.log(`  Nach Entfernung: ${remainingServers.length} Server`);
    console.log('');

    // ========================================================================
    // Test 8: RconConnection Klasse prüfen
    // ========================================================================
    console.log('[TEST 8] RconConnection Klasse\n');

    const rcon = new RconConnection('127.0.0.1', 27015, 'test_password');
    console.log(`  Host: ${rcon.host}`);
    console.log(`  Port: ${rcon.port}`);
    console.log(`  Authenticated: ${rcon.authenticated}`);
    console.log(`  Connected: ${rcon.isConnected()}`);
    console.log('');

    // ========================================================================
    // Test 9: Match mit Server verknüpfen
    // ========================================================================
    console.log('[TEST 9] Match mit Server verknüpfen\n');

    // Mock-Match erstellen
    run(`
        INSERT INTO matches (status, team1_name, team2_name, map, server_id, created_at)
        VALUES ('warmup', 'Team A', 'Team B', 'de_inferno', ?, datetime('now'))
    `, [server1Id]);

    const matchId = queryOne('SELECT MAX(id) as id FROM matches').id;
    const match = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);

    console.log(`  Match #${matchId} erstellt`);
    console.log(`  Server: ${match.server_id}`);
    console.log(`  Map: ${match.map}`);
    console.log('');

    // Server als "in Verwendung" markieren - sollte nicht mehr verfügbar sein
    run(`UPDATE matches SET status = 'live' WHERE id = ?`, [matchId]);
    
    const availableAfterMatch = getAvailableServers();
    console.log(`  Verfügbare Server nach Match-Start: ${availableAfterMatch.length}`);
    
    // Server 1 sollte nicht mehr verfügbar sein
    const server1Available = availableAfterMatch.some(s => s.id === server1Id);
    console.log(`  Server 1 verfügbar: ${server1Available}`);
    console.log('');

    // ========================================================================
    // Test 10: Server-Schema prüfen
    // ========================================================================
    console.log('[TEST 10] Server-Schema prüfen\n');

    const serverSchema = queryOne(`
        SELECT sql FROM sqlite_master 
        WHERE type='table' AND name='servers'
    `);

    console.log('  Spalten in servers-Tabelle:');
    const columns = ['id', 'name', 'host', 'port', 'rcon_password', 'gotv_port', 
                     'enabled', 'status', 'current_map', 'player_count', 'last_seen'];
    columns.forEach(col => {
        const hasColumn = serverSchema.sql.toLowerCase().includes(col.toLowerCase());
        console.log(`    - ${col}: ${hasColumn ? '✓' : '✗'}`);
    });
    console.log('');

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('='.repeat(60));
    console.log('Alle RCON-Tests abgeschlossen!');
    console.log('='.repeat(60));
    console.log('\nHinweis: Für echte RCON-Verbindungstests wird ein');
    console.log('laufender CS2-Server benötigt.');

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
