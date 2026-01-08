/**
 * CS2 LAN Match System - Admin Routes
 * 
 * Vollständiges Admin-Panel
 */

const express = require('express');
const router = express.Router();

const { queryAll, queryOne, run } = require('../db');

// ============================================================================
// MIDDLEWARE
// ============================================================================

function requireAdmin(req, res, next) {
    if (!req.session?.adminUser) {
        return res.redirect('/admin/login');
    }
    next();
}

// ============================================================================
// DASHBOARD
// ============================================================================

router.get('/admin', requireAdmin, (req, res) => {
    const stats = {
        totalPlayers: queryOne('SELECT COUNT(*) as c FROM players')?.c || 0,
        onlinePlayers: queryOne("SELECT COUNT(*) as c FROM players WHERE status != 'offline'")?.c || 0,
        totalMatches: queryOne("SELECT COUNT(*) as c FROM matches WHERE status = 'finished'")?.c || 0,
        totalServers: queryOne('SELECT COUNT(*) as c FROM servers WHERE enabled = 1')?.c || 0,
        onlineServers: queryOne("SELECT COUNT(*) as c FROM servers WHERE enabled = 1 AND status = 'online'")?.c || 0
    };

    const activeMatches = queryAll(`
        SELECT m.*, s.name as server_name
        FROM matches m LEFT JOIN servers s ON m.server_id = s.id
        WHERE m.status IN ('picking_teams', 'picking_map', 'picking_side', 'warmup', 'knife', 'live', 'paused')
        ORDER BY m.created_at DESC
    `);

    const servers = queryAll('SELECT * FROM servers WHERE enabled = 1 ORDER BY name LIMIT 5');
    const recentMatches = queryAll(`SELECT * FROM matches WHERE status = 'finished' ORDER BY finished_at DESC LIMIT 5`);

    res.render('admin/dashboard', {
        title: 'Admin Dashboard', activeTab: 'dashboard', user: req.session.adminUser,
        stats, activeMatches, servers, recentMatches
    });
});

// ============================================================================
// SERVER MANAGEMENT
// ============================================================================

router.get('/admin/servers', requireAdmin, (req, res) => {
    const servers = queryAll('SELECT * FROM servers ORDER BY name');
    res.render('admin/servers', {
        title: 'Server-Verwaltung', activeTab: 'servers', user: req.session.adminUser,
        servers, message: req.query.message, messageType: req.query.type
    });
});

router.post('/admin/servers/add', requireAdmin, (req, res) => {
    const { name, host, port, rcon_password, gotv_port } = req.body;
    try {
        run(`INSERT INTO servers (name, host, port, rcon_password, gotv_port, enabled, status, created_at)
             VALUES (?, ?, ?, ?, ?, 1, 'offline', datetime('now'))`,
            [name, host, parseInt(port), rcon_password, gotv_port || null]);
        res.redirect('/admin/servers?message=Server hinzugefügt&type=success');
    } catch (err) {
        res.redirect(`/admin/servers?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

// ============================================================================
// PLAYER MANAGEMENT
// ============================================================================

router.get('/admin/players', requireAdmin, (req, res) => {
    const search = req.query.search || '';
    const filterStatus = req.query.status || '';
    const sort = req.query.sort || 'elo_desc';

    let whereClause = '1=1';
    const params = [];

    if (search) {
        whereClause += ' AND (p.nickname LIKE ? OR p.steam_id LIKE ?)';
        params.push(`%${search}%`, `%${search}%`);
    }
    if (filterStatus) {
        whereClause += ' AND p.status = ?';
        params.push(filterStatus);
    }

    let orderBy = 'p.elo DESC';
    if (sort === 'elo_asc') orderBy = 'p.elo ASC';
    else if (sort === 'name') orderBy = 'p.nickname ASC';
    else if (sort === 'recent') orderBy = 'p.last_seen DESC';

    const players = queryAll(`
        SELECT p.*,
            COUNT(DISTINCT mp.match_id) as matches_played,
            SUM(CASE WHEN (mp.team = 1 AND m.team1_score > m.team2_score) OR 
                         (mp.team = 2 AND m.team2_score > m.team1_score) THEN 1 ELSE 0 END) as wins,
            SUM(CASE WHEN (mp.team = 1 AND m.team1_score < m.team2_score) OR 
                         (mp.team = 2 AND m.team2_score < m.team1_score) THEN 1 ELSE 0 END) as losses
        FROM players p
        LEFT JOIN match_players mp ON p.steam_id = mp.steam_id
        LEFT JOIN matches m ON mp.match_id = m.id AND m.status = 'finished'
        WHERE ${whereClause}
        GROUP BY p.steam_id ORDER BY ${orderBy}
    `, params);

    res.render('admin/players', {
        title: 'Spieler-Verwaltung', activeTab: 'players', user: req.session.adminUser,
        players, search, filterStatus, sort, message: req.query.message, messageType: req.query.type
    });
});

router.post('/admin/players/add', requireAdmin, (req, res) => {
    const { steam_id, nickname, elo } = req.body;
    try {
        run(`INSERT INTO players (steam_id, nickname, elo, status, created_at)
             VALUES (?, ?, ?, 'offline', datetime('now'))`, [steam_id, nickname, parseInt(elo) || 1000]);
        res.redirect('/admin/players?message=Spieler hinzugefügt&type=success');
    } catch (err) {
        res.redirect(`/admin/players?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

router.post('/admin/players/edit', requireAdmin, (req, res) => {
    const { steam_id, nickname, elo } = req.body;
    try {
        run('UPDATE players SET nickname = ?, elo = ? WHERE steam_id = ?', [nickname, parseInt(elo), steam_id]);
        res.redirect('/admin/players?message=Spieler aktualisiert&type=success');
    } catch (err) {
        res.redirect(`/admin/players?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

router.post('/admin/players/reset-elo', requireAdmin, (req, res) => {
    try {
        run('UPDATE players SET elo = 1000 WHERE steam_id = ?', [req.body.steam_id]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

router.delete('/admin/players/:steamId', requireAdmin, (req, res) => {
    try {
        run('DELETE FROM players WHERE steam_id = ?', [req.params.steamId]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

router.get('/admin/players/export', requireAdmin, (req, res) => {
    const players = queryAll('SELECT steam_id, nickname, elo FROM players ORDER BY elo DESC');
    let csv = 'steam_id;nickname;elo\n';
    players.forEach(p => { csv += `${p.steam_id};${p.nickname};${p.elo}\n`; });
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=players.csv');
    res.send(csv);
});

router.post('/admin/players/import', requireAdmin, (req, res) => {
    const { data } = req.body;
    let imported = 0;
    try {
        data.split('\n').filter(l => l.trim()).forEach(line => {
            const parts = line.split(';');
            if (parts.length >= 2) {
                run(`INSERT OR REPLACE INTO players (steam_id, nickname, elo, status, created_at)
                     VALUES (?, ?, ?, 'offline', datetime('now'))`,
                    [parts[0].trim(), parts[1].trim(), parseInt(parts[2]) || 1000]);
                imported++;
            }
        });
        res.redirect(`/admin/players?message=${imported} Spieler importiert&type=success`);
    } catch (err) {
        res.redirect(`/admin/players?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

// ============================================================================
// MATCH MANAGEMENT
// ============================================================================

router.get('/admin/matches', requireAdmin, (req, res) => {
    const activeMatches = queryAll(`
        SELECT m.*, s.name as server_name FROM matches m
        LEFT JOIN servers s ON m.server_id = s.id
        WHERE m.status IN ('picking_teams', 'picking_map', 'picking_side', 'warmup', 'knife', 'live', 'paused')
        ORDER BY m.created_at DESC
    `);

    const recentMatches = queryAll(`
        SELECT m.*, CASE WHEN m.started_at AND m.finished_at 
            THEN CAST((julianday(m.finished_at) - julianday(m.started_at)) * 24 * 60 AS INTEGER) || ' min' END as duration
        FROM matches m WHERE m.status = 'finished' ORDER BY m.finished_at DESC LIMIT 20
    `);

    res.render('admin/matches', {
        title: 'Match-Verwaltung', activeTab: 'matches', user: req.session.adminUser,
        activeMatches, recentMatches
    });
});

router.post('/api/match/:id/cancel', requireAdmin, (req, res) => {
    try {
        const matchId = parseInt(req.params.id);
        run(`UPDATE players SET status = 'idle', current_match_id = NULL WHERE current_match_id = ?`, [matchId]);
        run(`UPDATE matches SET status = 'cancelled' WHERE id = ?`, [matchId]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

router.post('/api/match/:id/edit-result', requireAdmin, (req, res) => {
    try {
        const { team1_score, team2_score } = req.body;
        run(`UPDATE matches SET team1_score = ?, team2_score = ? WHERE id = ?`,
            [team1_score, team2_score, parseInt(req.params.id)]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ============================================================================
// CONFIG MANAGEMENT
// ============================================================================

router.get('/admin/config', requireAdmin, (req, res) => {
    const configRows = queryAll('SELECT key, value FROM config');
    const config = {};
    configRows.forEach(row => { config[row.key] = row.value; });

    res.render('admin/config', {
        title: 'Konfiguration', activeTab: 'config', user: req.session.adminUser,
        config, message: req.query.message, messageType: req.query.type
    });
});

router.post('/admin/config/save', requireAdmin, (req, res) => {
    try {
        const keys = ['queue_size', 'auto_queue', 'pick_timeout', 'auto_pick_enabled',
            'veto_timeout', 'auto_ban_enabled', 'default_elo', 'elo_k_factor',
            'min_elo', 'warmup_time', 'max_rounds', 'overtime_enabled', 'overtime_max_rounds', 'steam_api_key'];
        
        keys.forEach(key => {
            if (req.body[key] !== undefined) {
                run(`INSERT OR REPLACE INTO config (key, value, updated_at) VALUES (?, ?, datetime('now'))`,
                    [key, req.body[key]]);
            }
        });
        res.redirect('/admin/config?message=Konfiguration gespeichert&type=success');
    } catch (err) {
        res.redirect(`/admin/config?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

router.get('/admin/config/reset', requireAdmin, (req, res) => {
    try {
        run('DELETE FROM config');
        const defaults = { queue_size: '10', auto_queue: '1', pick_timeout: '30', auto_pick_enabled: '1',
            veto_timeout: '30', auto_ban_enabled: '1', default_elo: '1000', elo_k_factor: '32',
            min_elo: '100', warmup_time: '300', max_rounds: '24', overtime_enabled: '1', overtime_max_rounds: '6' };
        Object.entries(defaults).forEach(([k, v]) => { run(`INSERT INTO config (key, value) VALUES (?, ?)`, [k, v]); });
        res.redirect('/admin/config?message=Konfiguration zurückgesetzt&type=success');
    } catch (err) {
        res.redirect(`/admin/config?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

// ============================================================================
// MAP POOL MANAGEMENT
// ============================================================================

router.get('/admin/maps', requireAdmin, (req, res) => {
    const maps = queryAll(`
        SELECT mp.*, (SELECT COUNT(*) FROM matches m WHERE m.map = mp.map_name AND m.status = 'finished') as times_played
        FROM map_pool mp ORDER BY mp.sort_order, mp.map_name
    `);
    res.render('admin/maps', {
        title: 'Map Pool', activeTab: 'maps', user: req.session.adminUser,
        maps, message: req.query.message, messageType: req.query.type
    });
});

router.post('/admin/maps/add', requireAdmin, (req, res) => {
    const { map_name, display_name, image_url } = req.body;
    try {
        const maxOrder = queryOne('SELECT MAX(sort_order) as m FROM map_pool')?.m || 0;
        run(`INSERT INTO map_pool (map_name, display_name, image_url, enabled, sort_order)
             VALUES (?, ?, ?, 1, ?)`, [map_name, display_name, image_url || null, maxOrder + 1]);
        res.redirect('/admin/maps?message=Map hinzugefügt&type=success');
    } catch (err) {
        res.redirect(`/admin/maps?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

router.post('/admin/maps/edit', requireAdmin, (req, res) => {
    try {
        run('UPDATE map_pool SET display_name = ? WHERE map_name = ?', [req.body.display_name, req.body.map_name]);
        res.redirect('/admin/maps?message=Map aktualisiert&type=success');
    } catch (err) {
        res.redirect(`/admin/maps?message=${encodeURIComponent(err.message)}&type=danger`);
    }
});

router.post('/admin/maps/toggle', requireAdmin, (req, res) => {
    try {
        run('UPDATE map_pool SET enabled = ? WHERE map_name = ?', [req.body.enabled ? 1 : 0, req.body.map_name]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

router.delete('/admin/maps/:mapName', requireAdmin, (req, res) => {
    try {
        run('DELETE FROM map_pool WHERE map_name = ?', [req.params.mapName]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

router.post('/admin/maps/reorder', requireAdmin, (req, res) => {
    try {
        const { map_name, direction } = req.body;
        const current = queryOne('SELECT sort_order FROM map_pool WHERE map_name = ?', [map_name]);
        if (!current) throw new Error('Map nicht gefunden');
        const newOrder = current.sort_order + direction;
        run('UPDATE map_pool SET sort_order = ? WHERE sort_order = ?', [current.sort_order, newOrder]);
        run('UPDATE map_pool SET sort_order = ? WHERE map_name = ?', [newOrder, map_name]);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

router.post('/admin/maps/add-defaults', requireAdmin, (req, res) => {
    try {
        const defaults = [
            { name: 'de_mirage', display: 'Mirage' }, { name: 'de_inferno', display: 'Inferno' },
            { name: 'de_dust2', display: 'Dust 2' }, { name: 'de_ancient', display: 'Ancient' },
            { name: 'de_anubis', display: 'Anubis' }, { name: 'de_nuke', display: 'Nuke' },
            { name: 'de_vertigo', display: 'Vertigo' }
        ];
        defaults.forEach((m, i) => {
            run(`INSERT OR IGNORE INTO map_pool (map_name, display_name, enabled, sort_order)
                 VALUES (?, ?, 1, ?)`, [m.name, m.display, i + 1]);
        });
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ============================================================================
// LOGS
// ============================================================================

router.get('/admin/logs', requireAdmin, (req, res) => {
    const chatLogs = queryAll(`SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 100`);
    res.render('admin/logs', {
        title: 'System-Logs', activeTab: 'logs', user: req.session.adminUser, chatLogs
    });
});

module.exports = router;
