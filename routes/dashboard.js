/**
 * CS2 LAN Match System - Dashboard Routes
 * 
 * Öffentliches Dashboard mit Live-Übersicht
 */

const express = require('express');
const router = express.Router();

const { queryAll, queryOne } = require('../db');

// ============================================================================
// DASHBOARD
// ============================================================================

/**
 * GET /dashboard
 * Öffentliches Dashboard (kein Login erforderlich)
 */
router.get('/dashboard', (req, res) => {
    const player = req.session?.player || req.user;
    const user = req.session?.user;
    const isAdmin = user?.is_admin || false;

    // Statistiken sammeln
    const stats = getDashboardStats();

    // Aktive Matches
    const activeMatches = getActiveMatches();

    // Online-Spieler
    const onlinePlayers = getOnlinePlayers();

    // Queue-Spieler
    const queuePlayers = getQueuePlayers();

    // Server
    const servers = getServers();

    res.render('dashboard', {
        title: 'Dashboard',
        player: player,
        isAdmin: isAdmin,
        stats: stats,
        activeMatches: activeMatches,
        onlinePlayers: onlinePlayers,
        queuePlayers: queuePlayers,
        servers: servers
    });
});

/**
 * GET /api/dashboard/stats
 * Dashboard-Statistiken als JSON
 */
router.get('/api/dashboard/stats', (req, res) => {
    const stats = getDashboardStats();
    const activeMatches = getActiveMatches();
    const onlinePlayers = getOnlinePlayers();
    const queuePlayers = getQueuePlayers();

    res.json({
        success: true,
        stats: stats,
        activeMatches: activeMatches.length,
        onlinePlayers: onlinePlayers.length,
        queuePlayers: queuePlayers.length
    });
});

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Dashboard-Statistiken
 */
function getDashboardStats() {
    // Online-Spieler
    const onlinePlayers = queryOne(`
        SELECT COUNT(*) as count FROM players 
        WHERE status != 'offline'
    `)?.count || 0;

    // Queue-Spieler
    const queuePlayers = queryOne(`
        SELECT COUNT(*) as count FROM players 
        WHERE status = 'ready'
    `)?.count || 0;

    // Aktive Matches
    const activeMatches = queryOne(`
        SELECT COUNT(*) as count FROM matches 
        WHERE status IN ('picking_teams', 'picking_map', 'picking_side', 'warmup', 'knife', 'live', 'paused')
    `)?.count || 0;

    // Server
    const totalServers = queryOne(`
        SELECT COUNT(*) as count FROM servers WHERE enabled = 1
    `)?.count || 0;

    const onlineServers = queryOne(`
        SELECT COUNT(*) as count FROM servers 
        WHERE enabled = 1 AND status = 'online'
    `)?.count || 0;

    // Gesamtstatistiken
    const totalMatches = queryOne(`
        SELECT COUNT(*) as count FROM matches WHERE status = 'finished'
    `)?.count || 0;

    const totalPlayers = queryOne(`
        SELECT COUNT(*) as count FROM players
    `)?.count || 0;

    return {
        onlinePlayers,
        queuePlayers,
        activeMatches,
        totalServers,
        onlineServers,
        totalMatches,
        totalPlayers
    };
}

/**
 * Aktive Matches mit Details
 */
function getActiveMatches() {
    return queryAll(`
        SELECT 
            m.*,
            p1.nickname as team1_captain_nickname,
            p2.nickname as team2_captain_nickname,
            s.name as server_name,
            s.host as server_host,
            s.port as server_port
        FROM matches m
        LEFT JOIN players p1 ON m.team1_captain_steam_id = p1.steam_id
        LEFT JOIN players p2 ON m.team2_captain_steam_id = p2.steam_id
        LEFT JOIN servers s ON m.server_id = s.id
        WHERE m.status IN ('picking_teams', 'picking_map', 'picking_side', 'warmup', 'knife', 'live', 'paused')
        ORDER BY m.created_at DESC
    `);
}

/**
 * Online-Spieler
 */
function getOnlinePlayers() {
    return queryAll(`
        SELECT steam_id, nickname, elo, status, current_match_id
        FROM players 
        WHERE status != 'offline'
        ORDER BY elo DESC
    `);
}

/**
 * Queue-Spieler
 */
function getQueuePlayers() {
    return queryAll(`
        SELECT steam_id, nickname, elo
        FROM players 
        WHERE status = 'ready'
        ORDER BY last_seen ASC
    `);
}

/**
 * Server-Liste
 */
function getServers() {
    return queryAll(`
        SELECT id, name, host, port, status, current_map, player_count
        FROM servers 
        WHERE enabled = 1
        ORDER BY name
    `);
}

// ============================================================================
// LEADERBOARD
// ============================================================================

/**
 * GET /leaderboard
 * ELO-Rangliste
 */
router.get('/leaderboard', (req, res) => {
    const player = req.session?.player || req.user;
    const user = req.session?.user;
    const isAdmin = user?.is_admin || false;

    const players = queryAll(`
        SELECT 
            p.steam_id,
            p.nickname,
            p.elo,
            p.status,
            COUNT(DISTINCT mp.match_id) as matches_played,
            (SELECT COUNT(*) FROM match_players mp2 
             JOIN matches m ON mp2.match_id = m.id 
             WHERE mp2.steam_id = p.steam_id 
             AND m.status = 'finished'
             AND ((mp2.team = 1 AND m.team1_score > m.team2_score) 
                  OR (mp2.team = 2 AND m.team2_score > m.team1_score))
            ) as wins
        FROM players p
        LEFT JOIN match_players mp ON p.steam_id = mp.steam_id
        GROUP BY p.steam_id
        ORDER BY p.elo DESC
        LIMIT 100
    `);

    res.render('leaderboard', {
        title: 'Leaderboard',
        player: player,
        isAdmin: isAdmin,
        players: players
    });
});

/**
 * GET /api/leaderboard
 * Leaderboard als JSON
 */
router.get('/api/leaderboard', (req, res) => {
    const limit = parseInt(req.query.limit) || 50;
    
    const players = queryAll(`
        SELECT 
            p.steam_id,
            p.nickname,
            p.elo,
            COUNT(DISTINCT mp.match_id) as matches_played
        FROM players p
        LEFT JOIN match_players mp ON p.steam_id = mp.steam_id
        GROUP BY p.steam_id
        ORDER BY p.elo DESC
        LIMIT ?
    `, [limit]);

    res.json({
        success: true,
        players: players
    });
});

module.exports = router;
