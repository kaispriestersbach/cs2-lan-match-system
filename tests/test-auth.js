/**
 * Test-Script für Auth-Modul
 * 
 * Ausführen mit: node tests/test-auth.js
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus
const testDbPath = path.join(__dirname, '..', 'test-auth.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - Auth-Modul Tests');
    console.log('='.repeat(60));

    // DB initialisieren
    const { initDatabase, queryOne, queryAll } = require('../db');
    await initDatabase();
    console.log('\n✓ Datenbank initialisiert\n');

    // Auth-Modul laden
    const {
        isValidSteamId64,
        isValidNickname,
        offlineLogin,
        logout,
        isSteamAuthAvailable,
        isOfflineMode,
        updatePlayerStatus,
        getPlayer,
        getOnlinePlayers
    } = require('../modules/auth');

    // ========================================================================
    // Test 1: SteamID Validierung
    // ========================================================================
    console.log('[TEST 1] SteamID Validierung\n');

    const steamIdTests = [
        ['76561198012345678', true],
        ['76561198087654321', true],
        ['7656119801234567', false],    // Zu kurz
        ['765611980123456789', false],  // Zu lang
        ['12345678901234567', false],   // Falsches Präfix
        ['', false],
        [null, false],
        ['abc', false],
    ];

    let passed = 0;
    steamIdTests.forEach(([id, expected]) => {
        const result = isValidSteamId64(id);
        const ok = result === expected;
        if (ok) passed++;
        console.log(`  ${ok ? '✓' : '✗'} isValidSteamId64("${id}"): ${result}`);
    });
    console.log(`\n  Ergebnis: ${passed}/${steamIdTests.length} bestanden\n`);

    // ========================================================================
    // Test 2: Nickname Validierung
    // ========================================================================
    console.log('[TEST 2] Nickname Validierung\n');

    const nicknameTests = [
        ['Player1', true],
        ['Test_User-123', true],
        ['John Doe', true],
        ['P', false],                           // Zu kurz
        ['A'.repeat(33), false],                // Zu lang
        ['Test<script>', false],                // Ungültige Zeichen
        ['', false],
        [null, false],
    ];

    passed = 0;
    nicknameTests.forEach(([nick, expected]) => {
        const result = isValidNickname(nick);
        const ok = result === expected;
        if (ok) passed++;
        console.log(`  ${ok ? '✓' : '✗'} isValidNickname("${nick}"): ${result}`);
    });
    console.log(`\n  Ergebnis: ${passed}/${nicknameTests.length} bestanden\n`);

    // ========================================================================
    // Test 3: Offline Login - Neuer Spieler
    // ========================================================================
    console.log('[TEST 3] Offline Login - Neuer Spieler\n');

    const login1 = offlineLogin('76561198012345678', 'TestPlayer1');
    console.log(`  Erfolg: ${login1.success}`);
    console.log(`  Spieler erstellt: ${login1.player?.nickname}`);
    console.log(`  ELO: ${login1.player?.elo}`);
    console.log(`  Status: ${login1.player?.status}`);

    const player1Db = getPlayer('76561198012345678');
    console.log(`  In DB gefunden: ${!!player1Db}`);
    console.log('');

    // ========================================================================
    // Test 4: Offline Login - Bestehender Spieler
    // ========================================================================
    console.log('[TEST 4] Offline Login - Bestehender Spieler\n');

    const login2 = offlineLogin('76561198012345678', 'NewNickname');
    console.log(`  Erfolg: ${login2.success}`);
    console.log(`  Nickname aktualisiert: ${login2.player?.nickname}`);
    console.log(`  ELO unverändert: ${login2.player?.elo}`);
    console.log('');

    // ========================================================================
    // Test 5: Offline Login - Ungültige Daten
    // ========================================================================
    console.log('[TEST 5] Offline Login - Ungültige Daten\n');

    const loginInvalid1 = offlineLogin('invalid', 'TestPlayer');
    console.log(`  Ungültige SteamID: ${!loginInvalid1.success} (${loginInvalid1.error})`);

    const loginInvalid2 = offlineLogin('76561198012345678', 'X');
    console.log(`  Ungültiger Nickname: ${!loginInvalid2.success} (${loginInvalid2.error})`);
    console.log('');

    // ========================================================================
    // Test 6: Status Updates
    // ========================================================================
    console.log('[TEST 6] Status Updates\n');

    updatePlayerStatus('76561198012345678', 'ready');
    let player = getPlayer('76561198012345678');
    console.log(`  Status auf 'ready': ${player.status === 'ready' ? '✓' : '✗'}`);

    updatePlayerStatus('76561198012345678', 'in_match');
    player = getPlayer('76561198012345678');
    console.log(`  Status auf 'in_match': ${player.status === 'in_match' ? '✓' : '✗'}`);

    logout('76561198012345678');
    player = getPlayer('76561198012345678');
    console.log(`  Nach Logout 'offline': ${player.status === 'offline' ? '✓' : '✗'}`);
    console.log('');

    // ========================================================================
    // Test 7: Mehrere Spieler
    // ========================================================================
    console.log('[TEST 7] Mehrere Spieler\n');

    offlineLogin('76561198087654321', 'Player2');
    offlineLogin('76561198011112222', 'Player3');

    updatePlayerStatus('76561198087654321', 'idle');
    updatePlayerStatus('76561198011112222', 'ready');

    const onlinePlayers = getOnlinePlayers();
    console.log(`  Online Spieler: ${onlinePlayers.length}`);
    onlinePlayers.forEach(p => {
        console.log(`    - ${p.nickname}: ${p.status}`);
    });
    console.log('');

    // ========================================================================
    // Test 8: Auth-Modus Prüfung
    // ========================================================================
    console.log('[TEST 8] Auth-Modus Prüfung\n');

    console.log(`  Steam Auth verfügbar: ${isSteamAuthAvailable()}`);
    console.log(`  Offline-Modus aktiv: ${isOfflineMode()}`);
    console.log('');

    // ========================================================================
    // Test 9: ELO-History bei Registrierung
    // ========================================================================
    console.log('[TEST 9] ELO-History bei Registrierung\n');

    const history = queryAll(`
        SELECT * FROM elo_history 
        WHERE steam_id = '76561198012345678' 
        ORDER BY id DESC LIMIT 1
    `);
    
    if (history.length > 0) {
        console.log(`  ELO-History Eintrag vorhanden: ✓`);
        console.log(`  Grund: ${history[0].reason}`);
        console.log(`  ELO: ${history[0].elo_before} → ${history[0].elo_after}`);
    } else {
        console.log(`  ELO-History Eintrag: ✗ (nicht gefunden)`);
    }
    console.log('');

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('='.repeat(60));
    console.log('Alle Auth-Tests abgeschlossen!');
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
