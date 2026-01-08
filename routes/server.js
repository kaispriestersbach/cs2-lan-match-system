/**
 * CS2 LAN Match System - Server Routes
 * 
 * API-Routen für Server-Verwaltung und RCON
 */

const express = require('express');
const router = express.Router();

const { queryOne } = require('../db');
const { isAuthenticated } = require('../modules/auth');
const {
    getServer,
    getAllServers,
    getAvailableServers,
    addServer,
    removeServer,
    updateServerStatus,
    connectToServer,
    disconnectFromServer,
    sendCommand,
    getServerStatus,
    configureMatch,
    startMatch,
    pauseMatch,
    unpauseMatch,
    kickPlayer,
    sayToServer,
    pingAllServers
} = require('../modules/rcon');

// ============================================================================
// MIDDLEWARE
// ============================================================================

/**
 * Prüft ob User Admin ist
 */
function isAdmin(req, res, next) {
    const user = req.session?.user;
    if (!user || !user.is_admin) {
        return res.status(403).json({ 
            success: false, 
            error: 'Admin-Berechtigung erforderlich' 
        });
    }
    next();
}

// ============================================================================
// SERVER LISTING
// ============================================================================

/**
 * GET /api/servers
 * Liste aller Server
 */
router.get('/api/servers', isAuthenticated, (req, res) => {
    try {
        const servers = getAllServers();
        
        // RCON-Passwort nicht zurückgeben
        const safeServers = servers.map(s => ({
            id: s.id,
            name: s.name,
            host: s.host,
            port: s.port,
            gotv_port: s.gotv_port,
            enabled: s.enabled,
            status: s.status,
            current_map: s.current_map,
            player_count: s.player_count,
            last_seen: s.last_seen
        }));

        res.json({ success: true, servers: safeServers });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/servers/available
 * Liste verfügbarer Server
 */
router.get('/api/servers/available', isAuthenticated, (req, res) => {
    try {
        const servers = getAvailableServers();
        res.json({ success: true, servers });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/servers/:id
 * Server-Details
 */
router.get('/api/servers/:id', isAuthenticated, (req, res) => {
    try {
        const server = getServer(parseInt(req.params.id));
        if (!server) {
            return res.status(404).json({ success: false, error: 'Server nicht gefunden' });
        }

        // RCON-Passwort nicht zurückgeben (außer für Admins)
        const isAdmin = req.session?.user?.is_admin;
        const safeServer = {
            ...server,
            rcon_password: isAdmin ? server.rcon_password : '***'
        };

        res.json({ success: true, server: safeServer });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================================================
// SERVER MANAGEMENT (Admin only)
// ============================================================================

/**
 * POST /api/servers
 * Server hinzufügen
 */
router.post('/api/servers', isAuthenticated, isAdmin, (req, res) => {
    try {
        const { name, host, port, rcon_password, gotv_port } = req.body;

        if (!name || !host || !port || !rcon_password) {
            return res.status(400).json({ 
                success: false, 
                error: 'Name, Host, Port und RCON-Passwort erforderlich' 
            });
        }

        const serverId = addServer(name, host, parseInt(port), rcon_password, gotv_port);

        res.json({ 
            success: true, 
            message: 'Server hinzugefügt',
            serverId: serverId
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * DELETE /api/servers/:id
 * Server entfernen
 */
router.delete('/api/servers/:id', isAuthenticated, isAdmin, (req, res) => {
    try {
        const serverId = parseInt(req.params.id);
        const server = getServer(serverId);
        
        if (!server) {
            return res.status(404).json({ success: false, error: 'Server nicht gefunden' });
        }

        removeServer(serverId);
        res.json({ success: true, message: 'Server entfernt' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/servers/:id/test
 * Server-Verbindung testen
 */
router.post('/api/servers/:id/test', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const serverId = parseInt(req.params.id);
        
        await connectToServer(serverId);
        const status = await getServerStatus(serverId);

        res.json({ 
            success: true, 
            message: 'Verbindung erfolgreich',
            status: status
        });
    } catch (err) {
        res.status(500).json({ 
            success: false, 
            error: `Verbindung fehlgeschlagen: ${err.message}` 
        });
    }
});

/**
 * POST /api/servers/ping
 * Alle Server pingen
 */
router.post('/api/servers/ping', isAuthenticated, isAdmin, async (req, res) => {
    try {
        await pingAllServers();
        const servers = getAllServers();
        
        res.json({ 
            success: true, 
            message: 'Alle Server gepingt',
            servers: servers.map(s => ({
                id: s.id,
                name: s.name,
                status: s.status
            }))
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================================================
// RCON COMMANDS
// ============================================================================

/**
 * POST /api/servers/:id/command
 * RCON-Befehl senden
 */
router.post('/api/servers/:id/command', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const serverId = parseInt(req.params.id);
        const { command } = req.body;

        if (!command) {
            return res.status(400).json({ success: false, error: 'Befehl erforderlich' });
        }

        const response = await sendCommand(serverId, command);
        res.json({ success: true, response: response });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/servers/:id/say
 * Nachricht an Server senden
 */
router.post('/api/servers/:id/say', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const serverId = parseInt(req.params.id);
        const { message } = req.body;

        if (!message) {
            return res.status(400).json({ success: false, error: 'Nachricht erforderlich' });
        }

        await sayToServer(serverId, message);
        res.json({ success: true, message: 'Nachricht gesendet' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/servers/:id/kick
 * Spieler kicken
 */
router.post('/api/servers/:id/kick', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const serverId = parseInt(req.params.id);
        const { steamId, reason } = req.body;

        if (!steamId) {
            return res.status(400).json({ success: false, error: 'SteamID erforderlich' });
        }

        await kickPlayer(serverId, steamId, reason || 'Kicked by admin');
        res.json({ success: true, message: 'Spieler gekickt' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ============================================================================
// MATCH CONTROL
// ============================================================================

/**
 * POST /api/match/:id/configure
 * Match auf Server konfigurieren
 */
router.post('/api/match/:matchId/configure', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const matchId = parseInt(req.params.matchId);
        
        await configureMatch(matchId);
        res.json({ success: true, message: 'Match konfiguriert' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/match/:id/start
 * Match starten (Warmup beenden)
 */
router.post('/api/match/:matchId/start', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const matchId = parseInt(req.params.matchId);
        
        await startMatch(matchId);
        res.json({ success: true, message: 'Match gestartet' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/match/:id/pause
 * Match pausieren
 */
router.post('/api/match/:matchId/pause', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const matchId = parseInt(req.params.matchId);
        
        await pauseMatch(matchId);
        res.json({ success: true, message: 'Match pausiert' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/match/:id/unpause
 * Match fortsetzen
 */
router.post('/api/match/:matchId/unpause', isAuthenticated, isAdmin, async (req, res) => {
    try {
        const matchId = parseInt(req.params.matchId);
        
        await unpauseMatch(matchId);
        res.json({ success: true, message: 'Match fortgesetzt' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/match/:id/assign-server
 * Server zu Match zuweisen
 */
router.post('/api/match/:matchId/assign-server', isAuthenticated, isAdmin, (req, res) => {
    try {
        const matchId = parseInt(req.params.matchId);
        const { serverId } = req.body;

        if (!serverId) {
            return res.status(400).json({ success: false, error: 'Server-ID erforderlich' });
        }

        const { run } = require('../db');
        run('UPDATE matches SET server_id = ? WHERE id = ?', [serverId, matchId]);

        res.json({ success: true, message: 'Server zugewiesen' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
