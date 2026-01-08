/**
 * Test-Script für Match-History System
 * 
 * Ausführen mit: node tests/test-history.js
 */

const path = require('path');
const fs = require('fs');

// Datenbank im Test-Modus
const testDbPath = path.join(__dirname, '..', 'test-history.db');
process.env.DB_PATH = testDbPath;

// Bestehende Test-DB löschen
if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
}

async function runTests() {
    console.log('='.repeat(60));
    console.log('CS2 LAN Match System - History-System Tests');
    console.log('='.repeat(60));

    // DB initialisieren
    const { initDatabase, queryOne, queryAll, run } = require('../db');
    await initDatabase();
    console.log('\n✓ Datenbank initialisiert\n');

    // ========================================================================
    // Test 1: Test-Spieler erstellen
    // ========================================================================
    console.log('[TEST 1] Test-Spieler erstellen\n');

    const players = [
        { steam_id: 'STEAM_1', nickname: 'PlayerOne', elo: 1500 },
        { steam_id: 'STEAM_2', nickname: 'PlayerTwo', elo: 1450 },
        { steam_id: 'STEAM_3', nickname: 'PlayerThree', elo: 1400 },
        { steam_id: 'STEAM_4', nickname: 'PlayerFour', elo: 1350 },
        { steam_id: 'STEAM_5', nickname: 'PlayerFive', elo: 1300 },
        { steam_id: 'STEAM_6', nickname: 'PlayerSix', elo: 1250 },
        { steam_id: 'STEAM_7', nickname: 'PlayerSeven', elo: 1200 },
        { steam_id: 'STEAM_8', nickname: 'PlayerEight', elo: 1150 },
        { steam_id: 'STEAM_9', nickname: 'PlayerNine', elo: 1100 },
        { steam_id: 'STEAM_10', nickname: 'PlayerTen', elo: 1050 }
    ];

    players.forEach(p => {
        run(`INSERT INTO players (steam_id, nickname, elo) VALUES (?, ?, ?)`,
            [p.steam_id, p.nickname, p.elo]);
    });

    console.log(`  ${players.length} Spieler erstellt`);
    console.log('');

    // ========================================================================
    // Test 2: Vergangene Matches erstellen
    // ========================================================================
    console.log('[TEST 2] Vergangene Matches erstellen\n');

    const matches = [
        { map: 'de_dust2', team1_score: 13, team2_score: 10, date: '-5 days' },
        { map: 'de_mirage', team1_score: 9, team2_score: 13, date: '-4 days' },
        { map: 'de_inferno', team1_score: 16, team2_score: 14, date: '-3 days' },
        { map: 'de_ancient', team1_score: 11, team2_score: 13, date: '-2 days' },
        { map: 'de_nuke', team1_score: 13, team2_score: 8, date: '-1 day' }
    ];

    matches.forEach((m, index) => {
        // Match erstellen
        run(`
            INSERT INTO matches (
                status, map, 
                team1_name, team2_name,
                team1_score, team2_score,
                team1_captain_steam_id, team2_captain_steam_id,
                created_at, started_at, finished_at
            ) VALUES (
                'finished', ?,
                'Team Alpha', 'Team Beta',
                ?, ?,
                'STEAM_1', 'STEAM_6',
                datetime('now', ?), datetime('now', ?), datetime('now', ?)
            )
        `, [m.map, m.team1_score, m.team2_score, m.date, m.date, m.date]);

        const matchId = queryOne('SELECT MAX(id) as id FROM matches').id;

        // Spieler zu Teams zuweisen mit Stats
        // Team 1: STEAM_1 bis STEAM_5
        for (let i = 0; i < 5; i++) {
            const kills = Math.floor(Math.random() * 20) + 5;
            const deaths = Math.floor(Math.random() * 15) + 5;
            const assists = Math.floor(Math.random() * 8);
            const mvps = Math.floor(Math.random() * 3);
            
            run(`
                INSERT INTO match_players (match_id, steam_id, team, kills, deaths, assists, mvps, score)
                VALUES (?, ?, 1, ?, ?, ?, ?, ?)
            `, [matchId, `STEAM_${i + 1}`, kills, deaths, assists, mvps, kills * 2 + assists]);
        }

        // Team 2: STEAM_6 bis STEAM_10
        for (let i = 5; i < 10; i++) {
            const kills = Math.floor(Math.random() * 20) + 5;
            const deaths = Math.floor(Math.random() * 15) + 5;
            const assists = Math.floor(Math.random() * 8);
            const mvps = Math.floor(Math.random() * 3);
            
            run(`
                INSERT INTO match_players (match_id, steam_id, team, kills, deaths, assists, mvps, score)
                VALUES (?, ?, 2, ?, ?, ?, ?, ?)
            `, [matchId, `STEAM_${i + 1}`, kills, deaths, assists, mvps, kills * 2 + assists]);
        }
    });

    const matchCount = queryOne('SELECT COUNT(*) as count FROM matches WHERE status = "finished"').count;
    console.log(`  ${matchCount} Matches erstellt`);
    console.log('');

    // ========================================================================
    // Test 3: Match-History abrufen
    // ========================================================================
    console.log('[TEST 3] Match-History abrufen\n');

    const history = queryAll(`
        SELECT m.*, 
               p1.nickname as team1_captain,
               p2.nickname as team2_captain
        FROM matches m
        LEFT JOIN players p1 ON m.team1_captain_steam_id = p1.steam_id
        LEFT JOIN players p2 ON m.team2_captain_steam_id = p2.steam_id
        WHERE m.status = 'finished'
        ORDER BY m.finished_at DESC
    `);

    console.log('  Matches:');
    history.forEach(m => {
        const winner = m.team1_score > m.team2_score ? m.team1_name : m.team2_name;
        console.log(`    #${m.id}: ${m.map} - ${m.team1_score}:${m.team2_score} (${winner})`);
    });
    console.log('');

    // ========================================================================
    // Test 4: Spieler-Statistiken
    // ========================================================================
    console.log('[TEST 4] Spieler-Statistiken\n');

    const playerStats = queryOne(`
        SELECT 
            p.nickname,
            p.elo,
            COUNT(*) as matches,
            SUM(mp.kills) as totalKills,
            SUM(mp.deaths) as totalDeaths,
            SUM(CASE 
                WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR
                     (mp.team = 2 AND m.team2_score > m.team1_score)
                THEN 1 ELSE 0 
            END) as wins
        FROM players p
        JOIN match_players mp ON p.steam_id = mp.steam_id
        JOIN matches m ON mp.match_id = m.id
        WHERE p.steam_id = 'STEAM_1' AND m.status = 'finished'
    `);

    console.log(`  PlayerOne Statistiken:`);
    console.log(`    Matches: ${playerStats.matches}`);
    console.log(`    Wins: ${playerStats.wins}`);
    console.log(`    Kills: ${playerStats.totalKills}`);
    console.log(`    Deaths: ${playerStats.totalDeaths}`);
    console.log(`    K/D: ${(playerStats.totalKills / playerStats.totalDeaths).toFixed(2)}`);
    console.log('');

    // ========================================================================
    // Test 5: Map-Statistiken
    // ========================================================================
    console.log('[TEST 5] Map-Statistiken\n');

    const mapStats = queryAll(`
        SELECT 
            map,
            COUNT(*) as played,
            SUM(CASE WHEN team1_score > team2_score THEN 1 ELSE 0 END) as team1_wins,
            SUM(CASE WHEN team2_score > team1_score THEN 1 ELSE 0 END) as team2_wins,
            AVG(team1_score + team2_score) as avgRounds
        FROM matches
        WHERE status = 'finished'
        GROUP BY map
        ORDER BY played DESC
    `);

    console.log('  Map-Statistiken:');
    mapStats.forEach(m => {
        console.log(`    ${m.map}: ${m.played}x gespielt, Ø ${m.avgRounds.toFixed(1)} Runden`);
    });
    console.log('');

    // ========================================================================
    // Test 6: Gesamtstatistiken
    // ========================================================================
    console.log('[TEST 6] Gesamtstatistiken\n');

    const totalStats = queryOne(`
        SELECT 
            COUNT(*) as totalMatches,
            SUM(team1_score + team2_score) as totalRounds,
            AVG(team1_score + team2_score) as avgRounds
        FROM matches
        WHERE status = 'finished'
    `);

    console.log(`  Gesamt:`);
    console.log(`    Matches: ${totalStats.totalMatches}`);
    console.log(`    Runden: ${totalStats.totalRounds}`);
    console.log(`    Ø Runden/Match: ${totalStats.avgRounds.toFixed(1)}`);
    console.log('');

    // ========================================================================
    // Test 7: Filter nach Map
    // ========================================================================
    console.log('[TEST 7] Filter nach Map\n');

    const dust2Matches = queryAll(`
        SELECT * FROM matches 
        WHERE status = 'finished' AND map = 'de_dust2'
    `);

    console.log(`  de_dust2 Matches: ${dust2Matches.length}`);
    console.log('');

    // ========================================================================
    // Test 8: Filter nach Spieler
    // ========================================================================
    console.log('[TEST 8] Filter nach Spieler\n');

    const playerMatches = queryAll(`
        SELECT m.* FROM matches m
        JOIN match_players mp ON m.id = mp.match_id
        WHERE mp.steam_id = 'STEAM_1' AND m.status = 'finished'
    `);

    console.log(`  PlayerOne Matches: ${playerMatches.length}`);
    console.log('');

    // ========================================================================
    // Test 9: Leaderboard
    // ========================================================================
    console.log('[TEST 9] Leaderboard\n');

    const leaderboard = queryAll(`
        SELECT 
            p.nickname,
            p.elo,
            COUNT(DISTINCT mp.match_id) as matches,
            SUM(CASE 
                WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR
                     (mp.team = 2 AND m.team2_score > m.team1_score)
                THEN 1 ELSE 0 
            END) as wins
        FROM players p
        LEFT JOIN match_players mp ON p.steam_id = mp.steam_id
        LEFT JOIN matches m ON mp.match_id = m.id AND m.status = 'finished'
        GROUP BY p.steam_id
        ORDER BY p.elo DESC
        LIMIT 5
    `);

    console.log('  Top 5 Spieler:');
    leaderboard.forEach((p, i) => {
        const winrate = p.matches > 0 ? Math.round((p.wins / p.matches) * 100) : 0;
        console.log(`    ${i + 1}. ${p.nickname} - ${p.elo} ELO (${p.wins}W/${p.matches}M, ${winrate}%)`);
    });
    console.log('');

    // ========================================================================
    // Test 10: Match-Details
    // ========================================================================
    console.log('[TEST 10] Match-Details\n');

    const matchDetails = queryOne('SELECT * FROM matches WHERE id = 1');
    const matchPlayers = queryAll(`
        SELECT mp.*, p.nickname
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = 1
        ORDER BY mp.team, mp.score DESC
    `);

    console.log(`  Match #1 Details:`);
    console.log(`    Map: ${matchDetails.map}`);
    console.log(`    Score: ${matchDetails.team1_score} : ${matchDetails.team2_score}`);
    console.log(`    Spieler:`);
    matchPlayers.forEach(p => {
        console.log(`      Team ${p.team}: ${p.nickname} - ${p.kills}/${p.deaths}/${p.assists}`);
    });
    console.log('');

    // ========================================================================
    // Zusammenfassung
    // ========================================================================
    console.log('='.repeat(60));
    console.log('Alle History-Tests abgeschlossen!');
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
