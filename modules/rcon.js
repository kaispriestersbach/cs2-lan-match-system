/**
 * CS2 LAN Match System - RCON Module
 * 
 * Kommunikation mit CS2-Servern via Source RCON Protocol
 * 
 * Features:
 * - Server-Verbindung & Authentifizierung
 * - Match-Konfiguration senden
 * - Live-Status abfragen
 * - Server-Events verarbeiten
 */

const net = require('net');
const { queryOne, queryAll, run } = require('../db');
const { emitToMatchPlayers } = require('./draft');

// ============================================================================
// RCON PROTOCOL CONSTANTS
// ============================================================================

const SERVERDATA_AUTH = 3;
const SERVERDATA_AUTH_RESPONSE = 2;
const SERVERDATA_EXECCOMMAND = 2;
const SERVERDATA_RESPONSE_VALUE = 0;

// Aktive RCON-Verbindungen: Map<serverId, RconConnection>
const connections = new Map();

// ============================================================================
// RCON CONNECTION CLASS
// ============================================================================

class RconConnection {
    constructor(host, port, password) {
        this.host = host;
        this.port = port;
        this.password = password;
        this.socket = null;
        this.authenticated = false;
        this.requestId = 0;
        this.pendingRequests = new Map();
        this.buffer = Buffer.alloc(0);
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 5000;
    }

    /**
     * Verbindung herstellen
     */
    connect() {
        return new Promise((resolve, reject) => {
            if (this.socket && !this.socket.destroyed) {
                resolve(this.authenticated);
                return;
            }

            this.socket = new net.Socket();
            this.socket.setTimeout(10000);

            this.socket.on('connect', () => {
                console.log(`[RCON] Verbunden mit ${this.host}:${this.port}`);
                this.reconnectAttempts = 0;
                this.authenticate()
                    .then(() => resolve(true))
                    .catch(reject);
            });

            this.socket.on('data', (data) => {
                this.handleData(data);
            });

            this.socket.on('error', (err) => {
                console.error(`[RCON] Fehler: ${err.message}`);
                reject(err);
            });

            this.socket.on('close', () => {
                console.log(`[RCON] Verbindung geschlossen: ${this.host}:${this.port}`);
                this.authenticated = false;
                this.handleDisconnect();
            });

            this.socket.on('timeout', () => {
                console.error(`[RCON] Timeout: ${this.host}:${this.port}`);
                this.socket.destroy();
                reject(new Error('Connection timeout'));
            });

            this.socket.connect(this.port, this.host);
        });
    }

    /**
     * Authentifizierung
     */
    authenticate() {
        return new Promise((resolve, reject) => {
            const authId = this.getNextRequestId();
            
            this.pendingRequests.set(authId, {
                resolve: (response) => {
                    if (response.id === -1) {
                        this.authenticated = false;
                        reject(new Error('Authentication failed'));
                    } else {
                        this.authenticated = true;
                        console.log(`[RCON] Authentifiziert: ${this.host}:${this.port}`);
                        resolve(true);
                    }
                },
                reject: reject,
                type: 'auth'
            });

            this.sendPacket(authId, SERVERDATA_AUTH, this.password);
        });
    }

    /**
     * Befehl senden
     */
    send(command) {
        return new Promise((resolve, reject) => {
            if (!this.authenticated) {
                reject(new Error('Not authenticated'));
                return;
            }

            const requestId = this.getNextRequestId();
            
            this.pendingRequests.set(requestId, {
                resolve: resolve,
                reject: reject,
                type: 'command'
            });

            // Timeout für Anfrage
            setTimeout(() => {
                if (this.pendingRequests.has(requestId)) {
                    this.pendingRequests.delete(requestId);
                    reject(new Error('Command timeout'));
                }
            }, 10000);

            this.sendPacket(requestId, SERVERDATA_EXECCOMMAND, command);
        });
    }

    /**
     * Paket senden
     */
    sendPacket(id, type, body) {
        const bodyBuffer = Buffer.from(body + '\0', 'utf8');
        const size = 4 + 4 + bodyBuffer.length + 1;
        
        const packet = Buffer.alloc(4 + size);
        packet.writeInt32LE(size, 0);
        packet.writeInt32LE(id, 4);
        packet.writeInt32LE(type, 8);
        bodyBuffer.copy(packet, 12);
        packet.writeInt8(0, 12 + bodyBuffer.length);

        this.socket.write(packet);
    }

    /**
     * Daten verarbeiten
     */
    handleData(data) {
        this.buffer = Buffer.concat([this.buffer, data]);

        while (this.buffer.length >= 4) {
            const size = this.buffer.readInt32LE(0);
            
            if (this.buffer.length < 4 + size) {
                break;
            }

            const packet = this.buffer.slice(0, 4 + size);
            this.buffer = this.buffer.slice(4 + size);

            this.handlePacket(packet);
        }
    }

    /**
     * Paket verarbeiten
     */
    handlePacket(packet) {
        const id = packet.readInt32LE(4);
        const type = packet.readInt32LE(8);
        const body = packet.slice(12, packet.length - 2).toString('utf8');

        const pending = this.pendingRequests.get(id);
        
        if (pending) {
            this.pendingRequests.delete(id);
            pending.resolve({ id, type, body });
        } else if (type === SERVERDATA_AUTH_RESPONSE) {
            // Auth-Response ohne pending request
            const authPending = Array.from(this.pendingRequests.values())
                .find(p => p.type === 'auth');
            if (authPending) {
                authPending.resolve({ id, type, body });
            }
        }
    }

    /**
     * Disconnect behandeln
     */
    handleDisconnect() {
        // Pending Requests abbrechen
        this.pendingRequests.forEach((pending) => {
            pending.reject(new Error('Connection closed'));
        });
        this.pendingRequests.clear();
    }

    /**
     * Verbindung trennen
     */
    disconnect() {
        if (this.socket) {
            this.socket.destroy();
            this.socket = null;
        }
        this.authenticated = false;
    }

    /**
     * Nächste Request-ID
     */
    getNextRequestId() {
        this.requestId = (this.requestId + 1) % 2147483647;
        return this.requestId;
    }

    /**
     * Verbindungsstatus
     */
    isConnected() {
        return this.socket && !this.socket.destroyed && this.authenticated;
    }
}

// ============================================================================
// SERVER MANAGEMENT
// ============================================================================

/**
 * Holt einen Server aus der DB
 */
function getServer(serverId) {
    return queryOne('SELECT * FROM servers WHERE id = ?', [serverId]);
}

/**
 * Holt alle Server
 */
function getAllServers() {
    return queryAll('SELECT * FROM servers ORDER BY name');
}

/**
 * Holt verfügbare Server (online und nicht in Verwendung)
 */
function getAvailableServers() {
    return queryAll(`
        SELECT s.* FROM servers s
        WHERE s.enabled = 1 
        AND s.status = 'online'
        AND NOT EXISTS (
            SELECT 1 FROM matches m 
            WHERE m.server_id = s.id 
            AND m.status IN ('warmup', 'knife', 'live', 'paused')
        )
        ORDER BY s.name
    `);
}

/**
 * Server-Status aktualisieren
 */
function updateServerStatus(serverId, status, currentMap = null, playerCount = null) {
    const updates = ['status = ?', 'last_seen = datetime("now")'];
    const params = [status];

    if (currentMap !== null) {
        updates.push('current_map = ?');
        params.push(currentMap);
    }
    if (playerCount !== null) {
        updates.push('player_count = ?');
        params.push(playerCount);
    }

    params.push(serverId);
    run(`UPDATE servers SET ${updates.join(', ')} WHERE id = ?`, params);
}

/**
 * Server hinzufügen
 */
function addServer(name, host, port, rconPassword, gotv_port = null) {
    run(`
        INSERT INTO servers (name, host, port, rcon_password, gotv_port, enabled, status, created_at)
        VALUES (?, ?, ?, ?, ?, 1, 'offline', datetime('now'))
    `, [name, host, port, rconPassword, gotv_port]);

    return queryOne('SELECT MAX(id) as id FROM servers').id;
}

/**
 * Server entfernen
 */
function removeServer(serverId) {
    const conn = connections.get(serverId);
    if (conn) {
        conn.disconnect();
        connections.delete(serverId);
    }
    run('DELETE FROM servers WHERE id = ?', [serverId]);
}

// ============================================================================
// RCON CONNECTION MANAGEMENT
// ============================================================================

/**
 * RCON-Verbindung herstellen
 */
async function connectToServer(serverId) {
    const server = getServer(serverId);
    if (!server) {
        throw new Error(`Server #${serverId} nicht gefunden`);
    }

    // Bestehende Verbindung prüfen
    let conn = connections.get(serverId);
    if (conn && conn.isConnected()) {
        return conn;
    }

    // Neue Verbindung
    conn = new RconConnection(server.host, server.port, server.rcon_password);
    
    try {
        await conn.connect();
        connections.set(serverId, conn);
        updateServerStatus(serverId, 'online');
        return conn;
    } catch (err) {
        updateServerStatus(serverId, 'offline');
        throw err;
    }
}

/**
 * RCON-Befehl senden
 */
async function sendCommand(serverId, command) {
    const conn = await connectToServer(serverId);
    console.log(`[RCON] Server #${serverId}: ${command}`);
    
    const response = await conn.send(command);
    return response.body;
}

/**
 * Verbindung zu Server trennen
 */
function disconnectFromServer(serverId) {
    const conn = connections.get(serverId);
    if (conn) {
        conn.disconnect();
        connections.delete(serverId);
    }
    updateServerStatus(serverId, 'offline');
}

// ============================================================================
// MATCH CONFIGURATION
// ============================================================================

/**
 * Match auf Server konfigurieren
 */
async function configureMatch(matchId) {
    const match = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    if (!match) {
        throw new Error(`Match #${matchId} nicht gefunden`);
    }

    if (!match.server_id) {
        throw new Error(`Match #${matchId} hat keinen Server zugewiesen`);
    }

    const server = getServer(match.server_id);
    if (!server) {
        throw new Error(`Server #${match.server_id} nicht gefunden`);
    }

    console.log(`[RCON] Konfiguriere Match #${matchId} auf ${server.name}`);

    try {
        // Verbindung herstellen
        await connectToServer(match.server_id);

        // Map wechseln
        if (match.map) {
            await sendCommand(match.server_id, `changelevel ${match.map}`);
            // Warten bis Map geladen
            await sleep(5000);
        }

        // Match-Einstellungen
        const commands = getMatchCommands(match);
        for (const cmd of commands) {
            await sendCommand(match.server_id, cmd);
            await sleep(100);
        }

        // Team-Namen setzen
        await sendCommand(match.server_id, `mp_teamname_1 "${match.team1_name}"`);
        await sendCommand(match.server_id, `mp_teamname_2 "${match.team2_name}"`);

        // Seiten setzen
        if (match.team1_start_side) {
            const team1IsCT = match.team1_start_side === 'ct';
            // In CS2: Team 1 = CT by default
            if (!team1IsCT) {
                await sendCommand(match.server_id, 'mp_swapteams');
            }
        }

        console.log(`[RCON] Match #${matchId} konfiguriert`);
        return true;

    } catch (err) {
        console.error(`[RCON] Fehler bei Match-Konfiguration: ${err.message}`);
        throw err;
    }
}

/**
 * Match-Befehle generieren
 */
function getMatchCommands(match) {
    return [
        // Kompetitiv-Einstellungen
        'game_type 0',
        'game_mode 1',
        'sv_cheats 0',
        
        // Match-Einstellungen
        'mp_maxrounds 24',
        'mp_overtime_enable 1',
        'mp_overtime_maxrounds 6',
        
        // Warmup
        'mp_warmup_enable 1',
        'mp_warmup_pausetimer 1',
        'mp_warmuptime 300',
        
        // Pause
        'mp_pause_match 0',
        'mp_team_timeout_time 30',
        'mp_team_timeout_max 4',
        
        // Anti-Cheat / Fair Play
        'sv_pure 1',
        'sv_allow_votes 0',
        
        // Friendly Fire (Competition)
        'mp_friendlyfire 1',
        'ff_damage_reduction_bullets 0.33',
        'ff_damage_reduction_grenade 0.85',
        
        // Buy Settings
        'mp_buy_anywhere 0',
        'mp_buytime 20',
        
        // Round Settings
        'mp_roundtime 1.92',
        'mp_roundtime_defuse 1.92',
        'mp_freezetime 15',
        'mp_halftime 1',
        'mp_halftime_pausetimer 0',
        
        // Restart
        'mp_restartgame 1'
    ];
}

/**
 * Match starten (Warmup beenden)
 */
async function startMatch(matchId) {
    const match = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    if (!match || !match.server_id) {
        throw new Error('Match oder Server nicht gefunden');
    }

    console.log(`[RCON] Starte Match #${matchId}`);

    try {
        // Warmup beenden
        await sendCommand(match.server_id, 'mp_warmup_end');
        
        // Status aktualisieren
        run(`UPDATE matches SET 
             status = 'knife',
             started_at = datetime('now')
             WHERE id = ?`, [matchId]);

        // Knife-Runde aktivieren (optional)
        // await sendCommand(match.server_id, 'mp_knife_round 1');

        emitToMatchPlayers(matchId, 'match:started', {
            matchId: matchId,
            status: 'knife'
        });

        return true;
    } catch (err) {
        console.error(`[RCON] Fehler beim Match-Start: ${err.message}`);
        throw err;
    }
}

/**
 * Match pausieren
 */
async function pauseMatch(matchId) {
    const match = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    if (!match || !match.server_id) {
        throw new Error('Match oder Server nicht gefunden');
    }

    await sendCommand(match.server_id, 'mp_pause_match 1');
    run(`UPDATE matches SET status = 'paused' WHERE id = ?`, [matchId]);

    emitToMatchPlayers(matchId, 'match:paused', { matchId });
}

/**
 * Match fortsetzen
 */
async function unpauseMatch(matchId) {
    const match = queryOne('SELECT * FROM matches WHERE id = ?', [matchId]);
    if (!match || !match.server_id) {
        throw new Error('Match oder Server nicht gefunden');
    }

    await sendCommand(match.server_id, 'mp_unpause_match');
    run(`UPDATE matches SET status = 'live' WHERE id = ?`, [matchId]);

    emitToMatchPlayers(matchId, 'match:unpaused', { matchId });
}

// ============================================================================
// SERVER STATUS & MONITORING
// ============================================================================

/**
 * Server-Status abfragen
 */
async function getServerStatus(serverId) {
    try {
        const statusResponse = await sendCommand(serverId, 'status');
        return parseStatusResponse(statusResponse);
    } catch (err) {
        return { online: false, error: err.message };
    }
}

/**
 * Status-Response parsen
 */
function parseStatusResponse(response) {
    const status = {
        online: true,
        hostname: '',
        map: '',
        players: [],
        playerCount: 0,
        maxPlayers: 0
    };

    const lines = response.split('\n');
    
    for (const line of lines) {
        // Hostname
        if (line.startsWith('hostname:')) {
            status.hostname = line.replace('hostname:', '').trim();
        }
        // Map
        if (line.startsWith('map')) {
            const match = line.match(/map\s*:\s*(\S+)/);
            if (match) status.map = match[1];
        }
        // Players
        if (line.startsWith('players')) {
            const match = line.match(/players\s*:\s*(\d+)\s+humans,.*max\s+(\d+)/i);
            if (match) {
                status.playerCount = parseInt(match[1]);
                status.maxPlayers = parseInt(match[2]);
            }
        }
        // Player list (# userid name uniqueid ...)
        if (line.match(/^#\s+\d+/)) {
            const parts = line.split(/\s+/);
            if (parts.length >= 4) {
                status.players.push({
                    id: parts[1],
                    name: parts[2].replace(/"/g, ''),
                    steamId: parts[3]
                });
            }
        }
    }

    return status;
}

/**
 * Match-Score abfragen
 */
async function getMatchScore(serverId) {
    try {
        const response = await sendCommand(serverId, 'mp_teamname_1; mp_teamname_2');
        // Score muss über Game State Integration oder Logs abgefragt werden
        // RCON gibt keinen direkten Score zurück
        return { team1: 0, team2: 0 };
    } catch (err) {
        return null;
    }
}

/**
 * Alle Server pingen
 */
async function pingAllServers() {
    const servers = getAllServers();
    
    for (const server of servers) {
        try {
            await connectToServer(server.id);
            const status = await getServerStatus(server.id);
            updateServerStatus(
                server.id, 
                'online', 
                status.map, 
                status.playerCount
            );
        } catch (err) {
            updateServerStatus(server.id, 'offline');
        }
    }
}

// ============================================================================
// PLAYER MANAGEMENT
// ============================================================================

/**
 * Spieler kicken
 */
async function kickPlayer(serverId, steamId, reason = 'Kicked by admin') {
    await sendCommand(serverId, `kickid ${steamId} "${reason}"`);
}

/**
 * Nachricht an Server senden
 */
async function sayToServer(serverId, message) {
    await sendCommand(serverId, `say ${message}`);
}

/**
 * Nachricht an alle Match-Server
 */
async function sayToMatch(matchId, message) {
    const match = queryOne('SELECT server_id FROM matches WHERE id = ?', [matchId]);
    if (match && match.server_id) {
        await sayToServer(match.server_id, message);
    }
}

// ============================================================================
// UTILITY
// ============================================================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================================
// EXPORTS
// ============================================================================

module.exports = {
    // Connection
    RconConnection,
    connectToServer,
    disconnectFromServer,
    sendCommand,
    
    // Server Management
    getServer,
    getAllServers,
    getAvailableServers,
    addServer,
    removeServer,
    updateServerStatus,
    
    // Match Control
    configureMatch,
    startMatch,
    pauseMatch,
    unpauseMatch,
    
    // Status
    getServerStatus,
    getMatchScore,
    pingAllServers,
    
    // Player Management
    kickPlayer,
    sayToServer,
    sayToMatch,
    
    // Match Commands
    getMatchCommands
};
