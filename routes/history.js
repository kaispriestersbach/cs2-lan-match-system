/**
 * CS2 LAN Match System - History Routes
 * 
 * Match-History und Statistiken
 */

const express = require('express');
const router = express.Router();

const { queryAll, queryOne } = require('../db');

// ============================================================================
// MATCH HISTORY
// ============================================================================

/**
 * GET /history
 * Match-History mit Filtern
 */
router.get('/history', (req, res) => {
    const player = req.session?.player || req.user;
    const user = req.session?.user;
    const isAdmin = user?.is_admin || false;

    // Filter-Parameter
    const filterMap = req.query.map || '';
    const filterPlayerId = req.query.player || '';
    const filterPeriod = req.query.period || '';
    const currentPage = parseInt(req.query.page) || 1;
    const perPage = 10;

    // Basis-Query
    let whereClause = "WHERE m.status = 'finished'";
    const params = [];

    // Map-Filter
    if (filterMap) {
        whereClause += ' AND m.map = ?';
        params.push(filterMap);
    }

    // Spieler-Filter
    if (filterPlayerId) {
        whereClause += ' AND EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.id AND mp.steam_id = ?)';
        params.push(filterPlayerId);
    }

    // Zeitraum-Filter
    if (filterPeriod === 'today') {
        whereClause += " AND date(m.finished_at) = date('now')";
    } else if (filterPeriod === 'week') {
        whereClause += " AND m.finished_at >= datetime('now', '-7 days')";
    } else if (filterPeriod === 'month') {
        whereClause += " AND m.finished_at >= datetime('now', '-30 days')";
    }

    // Gesamtanzahl für Pagination
    const countResult = queryOne(`
        SELECT COUNT(*) as total FROM matches m ${whereClause}
    `, params);
    const totalMatches = countResult?.total || 0;
    const totalPages = Math.ceil(totalMatches / perPage);
    const offset = (currentPage - 1) * perPage;

    // Matches abrufen
    const matches = queryAll(`
        SELECT 
            m.*,
            p1.nickname as team1_captain_nickname,
            p2.nickname as team2_captain_nickname,
            CASE 
                WHEN m.started_at IS NOT NULL AND m.finished_at IS NOT NULL 
                THEN CAST((julianday(m.finished_at) - julianday(m.started_at)) * 24 * 60 AS INTEGER) || ' min'
                ELSE NULL 
            END as duration
        FROM matches m
        LEFT JOIN players p1 ON m.team1_captain_steam_id = p1.steam_id
        LEFT JOIN players p2 ON m.team2_captain_steam_id = p2.steam_id
        ${whereClause}
        ORDER BY m.finished_at DESC
        LIMIT ? OFFSET ?
    `, [...params, perPage, offset]);

    // Statistiken
    const totalStats = getTotalStats(filterPlayerId);

    // Spieler-Statistiken (wenn gefiltert)
    let filterPlayer = null;
    let playerStats = { wins: 0, losses: 0, winrate: 0 };
    if (filterPlayerId) {
        filterPlayer = queryOne('SELECT * FROM players WHERE steam_id = ?', [filterPlayerId]);
        playerStats = getPlayerStats(filterPlayerId);
    }

    // Verfügbare Maps
    const maps = queryAll(`
        SELECT DISTINCT map FROM matches 
        WHERE status = 'finished' AND map IS NOT NULL
        ORDER BY map
    `);

    // Alle Spieler für Filter
    const allPlayers = queryAll(`
        SELECT DISTINCT p.steam_id, p.nickname
        FROM players p
        JOIN match_players mp ON p.steam_id = mp.steam_id
        ORDER BY p.nickname
    `);

    res.render('history', {
        title: 'Match History',
        player: player,
        isAdmin: isAdmin,
        matches: matches,
        totalStats: totalStats,
        filterMap: filterMap,
        filterPlayerId: filterPlayerId,
        filterPeriod: filterPeriod,
        filterPlayer: filterPlayer,
        playerStats: playerStats,
        maps: maps,
        allPlayers: allPlayers,
        currentPage: currentPage,
        totalPages: totalPages,
        totalMatches: totalMatches
    });
});

/**
 * GET /api/history
 * Match-History als JSON
 */
router.get('/api/history', (req, res) => {
    const limit = parseInt(req.query.limit) || 20;
    const offset = parseInt(req.query.offset) || 0;
    const playerId = req.query.player || '';

    let whereClause = "WHERE m.status = 'finished'";
    const params = [];

    if (playerId) {
        whereClause += ' AND EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.id AND mp.steam_id = ?)';
        params.push(playerId);
    }

    const matches = queryAll(`
        SELECT 
            m.id, m.map, m.team1_name, m.team2_name,
            m.team1_score, m.team2_score, m.finished_at
        FROM matches m
        ${whereClause}
        ORDER BY m.finished_at DESC
        LIMIT ? OFFSET ?
    `, [...params, limit, offset]);

    res.json({ success: true, matches: matches });
});

/**
 * GET /api/match/:id/details
 * Detaillierte Match-Informationen
 */
router.get('/api/match/:id/details', (req, res) => {
    const matchId = parseInt(req.params.id);

    const match = queryOne(`
        SELECT m.*,
               p1.nickname as team1_captain_nickname,
               p2.nickname as team2_captain_nickname,
               s.name as server_name
        FROM matches m
        LEFT JOIN players p1 ON m.team1_captain_steam_id = p1.steam_id
        LEFT JOIN players p2 ON m.team2_captain_steam_id = p2.steam_id
        LEFT JOIN servers s ON m.server_id = s.id
        WHERE m.id = ?
    `, [matchId]);

    if (!match) {
        return res.status(404).json({ success: false, error: 'Match nicht gefunden' });
    }

    // Spieler
    const players = queryAll(`
        SELECT 
            mp.*,
            p.nickname,
            p.elo
        FROM match_players mp
        JOIN players p ON mp.steam_id = p.steam_id
        WHERE mp.match_id = ?
        ORDER BY mp.team, mp.score DESC
    `, [matchId]);

    // Veto-History
    const vetoHistory = queryAll(`
        SELECT * FROM match_vetos
        WHERE match_id = ?
        ORDER BY veto_order
    `, [matchId]);

    res.json({
        success: true,
        match: match,
        players: players,
        vetoHistory: vetoHistory
    });
});

// ============================================================================
// PLAYER STATS
// ============================================================================

/**
 * GET /player/:steamId
 * Spieler-Profil mit Statistiken
 */
router.get('/player/:steamId', (req, res) => {
    const steamId = req.params.steamId;
    const currentPlayer = req.session?.player || req.user;
    const user = req.session?.user;
    const isAdmin = user?.is_admin || false;

    const player = queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);
    if (!player) {
        return res.status(404).render('error', {
            title: 'Spieler nicht gefunden',
            message: 'Der Spieler existiert nicht.'
        });
    }

    // Statistiken
    const stats = getPlayerStats(steamId);

    // Letzte Matches
    const recentMatches = queryAll(`
        SELECT 
            m.*,
            mp.team,
            mp.kills, mp.deaths, mp.assists, mp.score,
            CASE 
                WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR
                     (mp.team = 2 AND m.team2_score > m.team1_score)
                THEN 'win' ELSE 'loss'
            END as result
        FROM matches m
        JOIN match_players mp ON m.id = mp.match_id
        WHERE mp.steam_id = ? AND m.status = 'finished'
        ORDER BY m.finished_at DESC
        LIMIT 10
    `, [steamId]);

    // Map-Statistiken
    const mapStats = queryAll(`
        SELECT 
            m.map,
            COUNT(*) as played,
            SUM(CASE 
                WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR
                     (mp.team = 2 AND m.team2_score > m.team1_score)
                THEN 1 ELSE 0 
            END) as wins
        FROM matches m
        JOIN match_players mp ON m.id = mp.match_id
        WHERE mp.steam_id = ? AND m.status = 'finished' AND m.map IS NOT NULL
        GROUP BY m.map
        ORDER BY played DESC
    `, [steamId]);

    // ELO-Verlauf (letzten 20 Matches)
    const eloHistory = queryAll(`
        SELECT 
            m.id,
            m.finished_at,
            mp.kills, mp.deaths,
            CASE 
                WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR
                     (mp.team = 2 AND m.team2_score > m.team1_score)
                THEN 'win' ELSE 'loss'
            END as result
        FROM matches m
        JOIN match_players mp ON m.id = mp.match_id
        WHERE mp.steam_id = ? AND m.status = 'finished'
        ORDER BY m.finished_at DESC
        LIMIT 20
    `, [steamId]);

    res.render('player-profile', {
        title: `${player.nickname} - Profil`,
        currentPlayer: currentPlayer,
        isAdmin: isAdmin,
        player: player,
        stats: stats,
        recentMatches: recentMatches,
        mapStats: mapStats,
        eloHistory: eloHistory.reverse()
    });
});

/**
 * GET /api/player/:steamId/stats
 * Spieler-Statistiken als JSON
 */
router.get('/api/player/:steamId/stats', (req, res) => {
    const steamId = req.params.steamId;

    const player = queryOne('SELECT * FROM players WHERE steam_id = ?', [steamId]);
    if (!player) {
        return res.status(404).json({ success: false, error: 'Spieler nicht gefunden' });
    }

    const stats = getPlayerStats(steamId);

    res.json({
        success: true,
        player: {
            steam_id: player.steam_id,
            nickname: player.nickname,
            elo: player.elo
        },
        stats: stats
    });
});

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Gesamtstatistiken
 */
function getTotalStats(playerId = null) {
    let whereClause = "WHERE m.status = 'finished'";
    const params = [];

    if (playerId) {
        whereClause += ' AND EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.id AND mp.steam_id = ?)';
        params.push(playerId);
    }

    const result = queryOne(`
        SELECT 
            COUNT(*) as totalMatches,
            SUM(COALESCE(m.team1_score, 0) + COALESCE(m.team2_score, 0)) as totalRounds,
            ROUND(AVG(COALESCE(m.team1_score, 0) + COALESCE(m.team2_score, 0)), 1) as avgRoundsPerMatch
        FROM matches m
        ${whereClause}
    `, params);

    // Beliebteste Map
    const mapResult = queryOne(`
        SELECT map, COUNT(*) as count
        FROM matches m
        ${whereClause} AND map IS NOT NULL
        GROUP BY map
        ORDER BY count DESC
        LIMIT 1
    `, params);

    return {
        totalMatches: result?.totalMatches || 0,
        totalRounds: result?.totalRounds || 0,
        avgRoundsPerMatch: result?.avgRoundsPerMatch || 0,
        mostPlayedMap: mapResult?.map || null
    };
}

/**
 * Spieler-Statistiken
 */
function getPlayerStats(steamId) {
    const result = queryOne(`
        SELECT 
            COUNT(*) as totalMatches,
            SUM(mp.kills) as totalKills,
            SUM(mp.deaths) as totalDeaths,
            SUM(mp.assists) as totalAssists,
            SUM(mp.mvps) as totalMvps,
            SUM(CASE 
                WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR
                     (mp.team = 2 AND m.team2_score > m.team1_score)
                THEN 1 ELSE 0 
            END) as wins,
            SUM(CASE 
                WHEN (mp.team = 1 AND m.team1_score < m.team2_score) OR
                     (mp.team = 2 AND m.team2_score < m.team1_score)
                THEN 1 ELSE 0 
            END) as losses
        FROM match_players mp
        JOIN matches m ON mp.match_id = m.id
        WHERE mp.steam_id = ? AND m.status = 'finished'
    `, [steamId]);

    const totalMatches = result?.totalMatches || 0;
    const wins = result?.wins || 0;
    const losses = result?.losses || 0;
    const totalKills = result?.totalKills || 0;
    const totalDeaths = result?.totalDeaths || 0;

    return {
        totalMatches: totalMatches,
        wins: wins,
        losses: losses,
        winrate: totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0,
        totalKills: totalKills,
        totalDeaths: totalDeaths,
        totalAssists: result?.totalAssists || 0,
        totalMvps: result?.totalMvps || 0,
        kd: totalDeaths > 0 ? (totalKills / totalDeaths).toFixed(2) : totalKills.toFixed(2),
        avgKills: totalMatches > 0 ? (totalKills / totalMatches).toFixed(1) : 0,
        avgDeaths: totalMatches > 0 ? (totalDeaths / totalMatches).toFixed(1) : 0
    };
}

module.exports = router;
